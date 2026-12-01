# Cyber Resilience Digital Twin – Water System

Hackathon challenge 2. A digital copy of a city water system: mark components as attacked or isolated, then see what breaks, when, and what to fix first.

## Stack
- **Frontend:** React + React Flow (JavaScript), Vite
- **Backend:** Python + FastAPI
- **Graph logic:** NetworkX
- **Database:** SQLite (one file, `backend/twin.db`, created automatically from `seed.json`)

## Run it (two terminals)

**1. Backend**
```
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
API docs to test in the browser: http://localhost:8000/docs

**2. Frontend**
```
cd frontend
npm install
npm run dev
```
Open the link it prints (usually http://localhost:5173).

## How to use
1. "Attack mode" → click a node (e.g. Office PC) → "Run simulation"
2. Drag the time slider to watch the attack spread
3. "Isolate mode" → click e.g. SCADA Server → run again → compare the impact score

Demo story: an attack on the Office PC → 100% impact. Isolate the SCADA Server → impact drops to 28% (water keeps running, only monitoring/billing lost).

## Files – who works where
| File | What | Team |
|---|---|---|
| `backend/seed.json` | The infrastructure: components, network links, dependencies, delays | EE |
| `backend/simulation.py` | Spread + impact + recovery algorithms | CS |
| `backend/main.py`, `db.py` | API + SQLite | SE |
| `frontend/src/App.jsx` | Map + side panel | SE |

To change the infrastructure: edit `seed.json`, delete `backend/twin.db`, restart the backend.

## Data model
- **nodes:** `type` = it / ot / iot / network / service. Services have `criticality` 1–5. `redundant: true` = stays up while at least one dependency is up.
- **network_links** `[a, b, minutes]`: the attacker can move between a and b (both ways).
- **dependencies** `[node, depends_on, minutes]`: if `depends_on` goes down, `node` goes down after `minutes`.

## Next ideas
- AI chat endpoint (`/api/ask`) that sends the graph + last result to an LLM
- "What-if" comparison side by side (with vs. without isolation)
- Restore simulation: % of services back over time
