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
from simulation import simulate

app = FastAPI(title="Cyber Resilience Digital Twin")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

db.init_db()


class SimRequest(BaseModel):
    attacked: list[str] = []
    isolated: list[str] = []
    horizon: int = 240  # minutes
    crews: int = 2      # repair teams available


@app.get("/api/graph")
def get_graph():
    return db.load_graph()


@app.post("/api/simulate")
def run_simulation(req: SimRequest):
    return simulate(db.load_graph(), req.attacked, req.isolated, req.horizon, req.crews)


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
        "horizon": req.horizon,
        "crews": req.crews,
    }
    r = simulate(graph, req.attacked, req.isolated, req.horizon, req.crews) if req.attacked else None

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


@app.post("/api/reset")
def reset():
    db.init_db(reset=True)
    return {"ok": True}