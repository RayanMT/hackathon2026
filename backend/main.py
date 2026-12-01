"""API server. Run:  uvicorn main:app --reload --port 8000
Docs (try the API in the browser): http://localhost:8000/docs"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import db
from simulation import simulate

app = FastAPI(title="Cyber Resilience Digital Twin")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

db.init_db()


class SimRequest(BaseModel):
    attacked: list[str] = []
    isolated: list[str] = []
    horizon: int = 120  # minutes


@app.get("/api/graph")
def get_graph():
    return db.load_graph()


@app.post("/api/simulate")
def run_simulation(req: SimRequest):
    return simulate(db.load_graph(), req.attacked, req.isolated, req.horizon)


@app.post("/api/reset")
def reset():
    db.init_db(reset=True)
    return {"ok": True}
