"""API server. Run:  uvicorn main:app --reload --port 8000
Docs (try the API in the browser): http://localhost:8000/docs"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import db
from simulation import simulate
from fastapi import HTTPException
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
    bypass_times: dict[str, int] = {}    # minute the operator pressed each bypass (EE team)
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
        req.attack_times, req.manual_bypasses, req.bypass_times,
    )

class AskRequest(SimRequest):
    question: str


@app.post("/api/ask")
def ask(req: AskRequest):
    """Simple rule-based answer so the chat works without an AI key.
    AI teammate: replace this with an LLM call. Send it the question
    plus `result` (status, events, restoration) as context."""
    graph = db.load_graph()
    labels = {n["id"]: n["label"] for n in graph["nodes"]}
    if not req.attacked:
        return {"answer": "There is no active attack scenario. Choose a component to attack on the Digital Twin page first."}
    r = simulate(graph, req.attacked, req.isolated, req.horizon, req.crews)
    lost = ", ".join(labels[s] for s in r["services_lost"]) or "none"
    first = r["restoration"]["plan"][:3]
    steps = "; ".join(f"{labels[p['node']]} (crew {p['crew']}, {p['start']}-{p['end']} min)" for p in first)
    answer = (
        f"If nothing is done, {r['impact_score']}% of services are affected. Lost: {lost}. "
        f"With {req.crews} crews, 80% of services are back in {r['restoration']['time_to_80']} min "
        f"and everything in {r['restoration']['time_to_100']} min. First steps: {steps}. "
        f"Tip: use the What-If page to find the best component to isolate."
    )
    return {"answer": answer}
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
    lines: list[dict] = []


@app.post("/api/water/feed")
def water_feed(req: WaterFeedRequest):
    return check_feed(db.load_graph(), req.lines)


@app.post("/api/reset")
def reset():
    db.init_db(reset=True)
    return {"ok": True}
