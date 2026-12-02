"""API server. Run:  uvicorn main:app --reload --port 8000
Docs (try the API in the browser): http://localhost:8000/docs"""
import os
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import actuation
import db
import ingest
from rag_service import (
    GroqConfigurationError,
    GroqRequestError,
    OllamaConfigurationError,
    OllamaResponseError,
    OllamaUnavailableError,
    generate_answer,
    refresh_knowledge_index,
)
from simulation import recommend_whatif, simulate
from water.feed_link import check_feed
from water.map_link import report_from_map
from water.step3_scenarios import list_scenarios
from water.step6_report import build_report

load_dotenv(Path(__file__).with_name(".env"), override=False)

app = FastAPI(title="Cyber Resilience Digital Twin")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

db.init_db()
refresh_knowledge_index()


class SimRequest(BaseModel):
    attacked: list[str] = Field(default_factory=list)
    isolated: list[str] = Field(default_factory=list)
    manual_bypasses: list[str] = Field(default_factory=list)
    bypass_times: dict[str, int] = Field(default_factory=dict)  # minute operator pressed each bypass (EE team)
    attack_times: dict[str, int] = Field(default_factory=dict)
    horizon: int = 300  # minutes
    crews: int = 2      # repair teams available


@app.get("/api/graph")
def get_graph():
    return db.load_graph()


@app.post("/api/simulate")
def run_simulation(req: SimRequest):
    return simulate(
        db.load_graph(), req.attacked, req.isolated, req.horizon, req.crews,
        req.attack_times, req.manual_bypasses, req.bypass_times,
    )

class WhatIfRequest(SimRequest):
    max_isolations: int = 2
    include_bypasses: bool = True
    top_k: int = 5


@app.post("/api/whatif/recommend")
def whatif_recommend(req: WhatIfRequest):
    if not req.attacked:
        raise HTTPException(status_code=400, detail="Select at least one attacked node first.")
    return recommend_whatif(
        db.load_graph(),
        attacked=req.attacked,
        current_isolated=req.isolated,
        current_bypasses=req.manual_bypasses,
        horizon=req.horizon,
        crews=req.crews,
        attack_times=req.attack_times,
        max_isolations=req.max_isolations,
        include_bypasses=req.include_bypasses,
        top_k=req.top_k,
    )


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskRequest(SimRequest):
    question: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list)
    anonymize_labels: bool = False
    provider: Literal["local", "groq"] | None = None


@app.post("/api/ask")
def ask(req: AskRequest):
    if not req.question.strip():
        raise HTTPException(status_code=422, detail="Question must not be blank.")

    graph = db.load_graph()
    simulation_result = (
        simulate(
            graph,
            req.attacked,
            req.isolated,
            req.horizon,
            req.crews,
            req.attack_times,
            req.manual_bypasses,
        )
        if req.attacked
        else None
    )
    history = [
        {"role": message.role, "content": message.content}
        for message in req.history[-6:]
    ]
    provider = req.provider or os.getenv("AI_PROVIDER", "local").strip().lower()
    if provider not in {"local", "groq"}:
        raise HTTPException(
            status_code=500,
            detail="AI_PROVIDER must be set to 'local' or 'groq'.",
        )
    try:
        result = generate_answer(
            req.question.strip(),
            graph,
            simulation_result=simulation_result,
            history=history,
            anonymize_labels=req.anonymize_labels,
            provider=provider,
        )
    except GroqConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GroqRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except OllamaConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except OllamaUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except OllamaResponseError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {
        "answer": result["answer"],
        "source": "llm",
        "sources": result["sources"],
        "provider": result["provider"],
    }


class IngestTextRequest(BaseModel):
    raw_text: str
    isolated: list[str] = Field(default_factory=list)
    horizon: int = 240
    crews: int = 2


@app.get("/api/feeds")
def get_feeds():
    return ingest.list_preset_feeds()


@app.post("/api/ingest/text")
def ingest_text_endpoint(req: IngestTextRequest):
    graph = db.load_graph()
    try:
        report = ingest.ingest_adapter(ingest.TextFeedAdapter(req.raw_text), graph)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid feed format: {exc}")
    sim = simulate(graph, report["attacked_nodes"], req.isolated, req.horizon, req.crews) if report["attacked_nodes"] else None
    return {**report, "simulation": sim}


@app.post("/api/ingest/preset/{name}")
def ingest_preset_endpoint(name: str, req: SimRequest):
    safe = Path(name).name
    path = ingest.FEEDS_DIR / safe
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Feed preset not found")
    graph = db.load_graph()
    report = ingest.ingest_adapter(ingest.FileFeedAdapter(path), graph)
    sim = simulate(graph, report["attacked_nodes"], req.isolated, req.horizon, req.crews) if report["attacked_nodes"] else None
    return {**report, "simulation": sim}


@app.get("/api/water/scenarios")
def water_scenarios():
    return list_scenarios()


@app.get("/api/water/scenario/{name}")
def water_scenario(name: str):
    if name not in [s["name"] for s in list_scenarios()]:
        raise HTTPException(404, "Unknown scenario")
    return build_report(db.load_graph(), name)


class WaterMapRequest(SimRequest):
    status: dict | None = None    # the result already shown on the map, so both pages agree
    bypass_effects: dict | None = None    # what the open manual pipes did in that result
    generators: int = 2           # what-if: mobile generators for the water engine
    teams: int | None = None      # what-if: technician teams (default = repair crews)


@app.post("/api/water/map")
def water_map(req: WaterMapRequest):
    graph = db.load_graph()
    crews = max(1, req.crews)
    teams = max(1, min(6, req.teams or crews))
    generators = max(0, min(6, req.generators))
    status, effects = req.status, req.bypass_effects
    if status is None:
        sim = simulate(graph, req.attacked, req.isolated, req.horizon, crews,
                       req.attack_times, req.manual_bypasses, req.bypass_times)
        status, effects = sim["status"], sim["bypass_effects"]
    missing = [n["id"] for n in graph["nodes"] if n["id"] not in status]
    if missing:
        raise HTTPException(400, f"Status is missing nodes: {missing[:3]}")

    def can_save(valve, service):
        """Ask the team's simulate(): does opening this valve too save the place?"""
        with_valve = sorted(set(req.manual_bypasses) | {valve})
        in_time = {k: v for k, v in req.bypass_times.items() if k != valve}    # pressed at the fault
        return service in simulate(graph, req.attacked, req.isolated, req.horizon, crews,
                                   req.attack_times, with_valve, in_time)["bypass_effects"]
    known = bool(req.attacked or req.isolated)    # we know the scenario, not only its result
    pressed = {v: req.bypass_times.get(v) for v in req.manual_bypasses}    # None = pressed in time
    return report_from_map(graph, status, teams, effects, can_save if known else None, generators, pressed)


class WaterFeedRequest(BaseModel):
    lines: list[dict] = Field(default_factory=list)


@app.post("/api/water/feed")
def water_feed(req: WaterFeedRequest):
    return check_feed(db.load_graph(), req.lines)


class ActuateRequest(BaseModel):
    isolated: list[str] = Field(default_factory=list)
    manual_bypasses: list[str] = Field(default_factory=list)
    at_minute: int = 0


@app.post("/api/actuate")
def deploy_actuation(req: ActuateRequest):
    """Bi-directional Closed-Loop endpoint: dispatch verified commands Digital -> Physical -> Field ACK."""
    if not req.isolated and not req.manual_bypasses:
        raise HTTPException(status_code=400, detail="Select at least one isolation or manual bypass before deploying.")
    return actuation.actuator.execute(db.load_graph(), req.isolated, req.manual_bypasses, req.at_minute)


@app.get("/api/actuate/log")
def get_actuation_log():
    return {"log": actuation.actuator.get_log()}


@app.post("/api/actuate/clear")
def clear_actuation_log():
    actuation.actuator.clear()
    return {"ok": True}


@app.post("/api/reset")
def reset():
    actuation.actuator.clear()
    db.init_db(reset=True)
    return {"ok": True}