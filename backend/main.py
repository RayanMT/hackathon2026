"""API server. Run:  uvicorn main:app --reload --port 8000
Docs (try the API in the browser): http://localhost:8000/docs"""
from fastapi import FastAPI
from fastapi import HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import httpx

import db
from llm_service import (
    LLMConfigurationError,
    LLMResponseError,
    ask_llm,
)
from simulation import recommend_whatif, simulate
from pathlib import Path
import ingest
from water.feed_link import check_feed
from water.map_link import report_from_map
from water.step3_scenarios import list_scenarios
from water.step6_report import build_report

app = FastAPI(title="Cyber Resilience Digital Twin")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

db.init_db()


class SimRequest(BaseModel):
    attacked: list[str] = []
    isolated: list[str] = []
    manual_bypasses: list[str] = []
    attack_times: dict[str, int] = {}
    horizon: int = 300  # minutes
    crews: int = 2      # repair teams available


@app.get("/api/graph")
def get_graph():
    return db.load_graph()


@app.post("/api/simulate")
def run_simulation(req: SimRequest):
    return simulate(
        db.load_graph(), req.attacked, req.isolated, req.horizon, req.crews,
        req.attack_times, req.manual_bypasses,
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

class AskRequest(SimRequest):
    question: str
    history: list[dict] = Field(default_factory=list)
    anonymize_labels: bool = False


@app.post("/api/ask")
async def ask(req: AskRequest):
    graph = db.load_graph()
    sim_params = {
        "attacked": req.attacked,
        "isolated": req.isolated,
        "attack_times": req.attack_times,
        "horizon": req.horizon,
        "crews": req.crews,
    }
    r = simulate(graph, req.attacked, req.isolated, req.horizon, req.crews, req.attack_times) if req.attacked else None

    try:
        answer = await ask_llm(
            question=req.question,
            graph=graph,
            sim_params=sim_params,
            sim_result=r,
            history=req.history,
            anonymize_labels=req.anonymize_labels,
        )
    except LLMConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except LLMResponseError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"LLM provider rejected the request (HTTP {exc.response.status_code}); check the API key and model.",
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not reach the LLM provider; check the URL and network connection.",
        ) from exc
    return {"answer": answer, "source": "llm"}


class IngestTextRequest(BaseModel):
    raw_text: str
    isolated: list[str] = []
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


@app.post("/api/water/map")
def water_map(req: WaterMapRequest):
    graph = db.load_graph()
    crews = max(1, req.crews)
    status, effects = req.status, req.bypass_effects
    if status is None:
        sim = simulate(graph, req.attacked, req.isolated, req.horizon, crews,
                       req.attack_times, req.manual_bypasses)
        status, effects = sim["status"], sim["bypass_effects"]
    missing = [n["id"] for n in graph["nodes"] if n["id"] not in status]
    if missing:
        raise HTTPException(400, f"Status is missing nodes: {missing[:3]}")

    def can_save(valve, service):
        """Ask the team's simulate(): does opening this valve too save the place?"""
        with_valve = sorted(set(req.manual_bypasses) | {valve})
        return service in simulate(graph, req.attacked, req.isolated, req.horizon, crews,
                                   req.attack_times, with_valve)["bypass_effects"]
    known = bool(req.attacked or req.isolated)    # we know the scenario, not only its result
    return report_from_map(graph, status, crews, effects, can_save if known else None)


class WaterFeedRequest(BaseModel):
    lines: list[dict] = []


@app.post("/api/water/feed")
def water_feed(req: WaterFeedRequest):
    return check_feed(db.load_graph(), req.lines)


@app.post("/api/reset")
def reset():
    db.init_db(reset=True)
    return {"ok": True}