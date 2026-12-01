"""Provider-agnostic LLM client for the Cyber Resilience Digital Twin.
Works with local Ollama (dev/mock) or cloud OpenAI-compatible APIs via .env."""
import json
import os
from pathlib import Path

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

LLM_BASE_URL = os.getenv(
    "LLM_BASE_URL",
    "https://api.groq.com/openai/v1/chat/completions",
)
LLM_API_KEY = os.getenv("GROQ_API_KEY") or os.getenv("LLM_API_KEY")
LLM_MODEL = os.getenv("LLM_MODEL")
LLM_IS_LOCAL = os.getenv("LLM_IS_LOCAL", "false").lower() == "true"


class LLMConfigurationError(RuntimeError):
    pass


class LLMResponseError(RuntimeError):
    pass

SYSTEM_PROMPT = """You are an OT/IT cyber-resilience analyst for a water-system digital twin.
Talk like a helpful, natural conversational assistant. Reply in the same language as the user.

Use only the provided graph and simulation context for claims about this digital twin. Do not imply you have live telemetry or know a component's real-world state unless the context says so.

Style and accuracy:
- For broad questions like "What's happening?", give a direct, friendly summary in 3-5 short sentences. Lead with the main takeaway; do not add headings, tables, or a full event-by-event report unless the user asks.
- Use everyday language. Avoid raw field names such as `impact_score` or `services_lost`, unnecessary acronyms, and unexplained technical terms. Prefer readable component names over IDs.
- Mention only the most important effects and, when useful, one or two key times or metrics. Do not list every affected node, link, dependency, or repair step unless asked.
- Distinguish a compromised component (attacker access) from a down component (unavailable service). Do not say a component is down just because it is compromised.
- `restoration.plan` is a model-generated suggested schedule, not proof that crews have performed the work. Describe it as a proposed plan; never claim repairs are underway or complete unless the context explicitly confirms that.
- If no attack is selected and there is no simulation result, describe this as the no-attack baseline. Do not claim every device is confirmed operational unless the context explicitly provides that status.
- When a simulation result exists, summarize the main impact and distinguish the selected simulation time from its overall horizon when relevant.
- Prioritize recommendations by service criticality (5 = highest, 1 = lowest).
- Never invent nodes, links, events, status, or metrics that are not present in the context."""


def serialize_context(
    graph: dict,
    sim_params: dict,
    sim_result: dict | None = None,
    anonymize_labels: bool = False,
) -> str:
    nodes_lines = [
        f"{n['id']} | {'[REDACTED]' if anonymize_labels else n['label']} | "
        f"type={n['type']} | crit={n['criticality']} | redundant={int(n['redundant'])}"
        for n in graph.get("nodes", [])
    ]
    links_lines = [
        f"{l['a']} <-> {l['b']} ({l['minutes']}m)"
        for l in graph.get("network_links", [])
    ]
    deps_lines = [
        f"{d['node']} depends_on {d['depends_on']} ({d['minutes']}m)"
        for d in graph.get("dependencies", [])
    ]

    sections = [
        "NODES (id | label | type | criticality | redundant):\n" + "\n".join(nodes_lines),
        "NETWORK_LINKS (bidirectional lateral movement):\n" + "\n".join(links_lines),
        "DEPENDENCIES (downstream fails after delay):\n" + "\n".join(deps_lines),
        f"SCENARIO_PARAMETERS:\n{json.dumps(sim_params)}",
    ]

    if sim_result:
        # Compact simulation summary so 4B CPU inference stays fast (< 1,300 input tokens total)
        compact_sim = {
            "impact_score": sim_result.get("impact_score"),
            "services_lost": sim_result.get("services_lost", []),
            "status": sim_result.get("status", {}),
            "events": sim_result.get("events", [])[:25],
            "restoration": sim_result.get("restoration", {}),
        }
        sections.append(f"SIMULATION_RESULT:\n{json.dumps(compact_sim)}")
    else:
        sections.append("SIMULATION_RESULT:\nNo active attack nodes selected yet (static topology analysis mode).")

    return "\n\n".join(sections)


async def ask_llm(
    question: str,
    graph: dict,
    sim_params: dict,
    sim_result: dict | None = None,
    history: list[dict] | None = None,
    anonymize_labels: bool = False,
) -> str:
    if not LLM_API_KEY:
        raise LLMConfigurationError(
            "Missing GROQ_API_KEY (or legacy LLM_API_KEY) in backend/.env"
        )
    if not LLM_MODEL:
        raise LLMConfigurationError(
            "Missing LLM_MODEL in backend/.env; set a model ID available to your GroqCloud account."
        )

    context = serialize_context(graph, sim_params, sim_result, anonymize_labels)
    messages = [{"role": "system", "content": f"{SYSTEM_PROMPT}\n\n{context}"}]

    if history:
        messages.extend(history[-4:])
    messages.append({"role": "user", "content": question})

    payload = {
        "model": LLM_MODEL,
        "temperature": 0.2,
        "max_tokens": 900,
        "messages": messages,
    }

    # Skip hidden reasoning tokens on local 8 GB CPU so responses return in ~3-6s
    if LLM_IS_LOCAL:
        payload["reasoning_effort"] = "none"

    headers = {
        "Authorization": f"Bearer {LLM_API_KEY}",
        "Content-Type": "application/json",
    }

    timeout = 90.0 if LLM_IS_LOCAL else 25.0
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(LLM_BASE_URL, headers=headers, json=payload)
        resp.raise_for_status()
        try:
            answer = resp.json()["choices"][0]["message"]["content"]
        except (IndexError, KeyError, TypeError, ValueError) as exc:
            raise LLMResponseError(
                "The LLM provider returned an unexpected response."
            ) from exc

        if not isinstance(answer, str) or not answer.strip():
            raise LLMResponseError("The LLM provider returned an empty answer.")
        return answer