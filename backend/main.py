"""API server. Run:  uvicorn main:app --reload --port 8000
Docs (try the API in the browser): http://localhost:8000/docs"""
import os
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import db
from rag_service import (
    GroqConfigurationError,
    GroqRequestError,
    OllamaConfigurationError,
    OllamaResponseError,
    OllamaUnavailableError,
    generate_answer,
    refresh_knowledge_index,
)
from simulation import simulate

load_dotenv(Path(__file__).with_name(".env"), override=False)

app = FastAPI(title="Cyber Resilience Digital Twin")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

db.init_db()
refresh_knowledge_index()


class SimRequest(BaseModel):
    attacked: list[str] = Field(default_factory=list)
    isolated: list[str] = Field(default_factory=list)
    horizon: int = 240  # minutes
    crews: int = 2      # repair teams available


@app.get("/api/graph")
def get_graph():
    return db.load_graph()


@app.post("/api/simulate")
def run_simulation(req: SimRequest):
    return simulate(db.load_graph(), req.attacked, req.isolated, req.horizon, req.crews)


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
        simulate(graph, req.attacked, req.isolated, req.horizon, req.crews)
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


@app.post("/api/reset")
def reset():
    db.init_db(reset=True)
    return {"ok": True}
