# Cyber Resilience Digital Twin – Water System

Hackathon challenge 2. A digital copy of a city water system: mark components as attacked or isolated, then see what breaks, when, and what to fix first.

## Stack
- **Frontend:** React + React Flow (JavaScript), Vite
- **Backend:** Python + FastAPI
- **Graph logic:** NetworkX
- **Database:** SQLite (one file, `backend/twin.db`, created automatically from `seed.json`)

## Run it (two terminals)

**Windows one-click start:** from the project root, run:
```
.\start.ps1
```
It reuses Ollama if it is already running, starts it if needed, then opens the backend and frontend in separate PowerShell windows. If the model is missing, it prints the `ollama pull` command to run once. Stop any backend/frontend terminals you already started manually before using this launcher.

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

## AI assistant (local RAG or Groq Cloud)

The assistant defaults to local Ollama. Install Ollama, then download the small Qwen model once:

```
ollama pull qwen2.5:1.5b
```

In the assistant, choose **Local (Ollama)** or **Groq Cloud**. Local mode uses `OLLAMA_BASE_URL` and `OLLAMA_MODEL`. Cloud mode uses `GROQ_API_KEY` (or the legacy `LLM_API_KEY`), `LLM_BASE_URL`, and `LLM_MODEL`, with `LLM_IS_LOCAL=false`. The API key stays in the backend and is never sent to the frontend.

Copy settings from `backend/.env.example` into `backend/.env`. If `.env` already exists, preserve its contents and add only the settings you need; do not replace it. The example defaults to `AI_PROVIDER=local`. Before using Groq, check that your account can access the model you choose and verify its current price and limits in [Groq's model catalog](https://console.groq.com/docs/models) and [rate-limit documentation](https://console.groq.com/docs/rate-limits). No Groq model is preselected because access and pricing depend on the account; leaving `LLM_MODEL` blank keeps Cloud mode disabled with a clear setup error.

Groq Cloud sends the question, recent chat history, retrieved documents, graph context, and simulation results to Groq. The UI warns about this when Cloud mode is selected. Provider failures do not silently switch to the other provider.

The retrieval step uses SQLite FTS5 to search this README and Markdown files under `backend/knowledge/`. Add approved, non-secret reference documents there and restart the backend to re-index them. The current component graph is retrieved directly from `twin.db`, and scenario outcomes come from the deterministic simulator. No embedding model or separate vector database is needed for this small project.

The chat does not append source names to answers; the API keeps retrieved-source metadata separately. Questions unrelated to the water-system digital twin are refused before either provider is called. If the selected provider is unavailable or misconfigured, the API reports an error instead of silently switching providers. On an 8 GB computer, keep other memory-heavy apps closed during the first local model load; generation speed depends on the CPU/GPU.

## How to use
1. Go to **Digital Twin** → choose **🎯 Attack** → click a component (e.g. Office PC) → **▶ Run**
2. Watch it spread (▶ Play / drag the slider)
3. Choose **⛔ Isolate** → click e.g. SCADA Server → **▶ Run** again → compare the impact
4. **What-If** → **⭐ Find the best component to isolate**
5. **Recovery** → see the repair plan for the crews

Demo story: an attack on the Office PC → 83% of services lost; the hospital keeps water for ~78 more minutes thanks to the tank. Isolating the Core Switch cuts the damage to 13%.

## Reading the map: what the lines mean

There are **two kinds of connections** between components. They mean different things.

### 1. Network links – dashed gray lines `- - - -`
- **Meaning:** these two components are connected on the **computer network** (cables / switches).
- **Why it matters:** this is the path a **hacker** can use to move from one computer to the next ("lateral movement").
- **Direction:** both ways, so no arrow. The hacker can go either way.
- **During an attack:** when both ends are hacked, the line turns **solid red and animated**, showing the path the attacker took.
- **Isolating** a component cuts all its network links, so the hacker can't pass through it.
- In `seed.json`: `network_links: [a, b, minutes]`, where `minutes` = how long the attacker needs to jump from a to b.

### 2. Dependencies – solid arrows with a number `──15m──▶`
- **Meaning:** the component at the **arrow's end needs** the component at the **arrow's start** to work.
  Example: `PLC Pump North ──15m──▶ Water - North` means the north neighborhood gets water only while the pump works.
- **The number** (e.g. `15m`) = how many **minutes** after the source breaks until the target stops working too (pipes and tanks still hold some water, etc.).
- **Colors:**
  - **Green** = the source is working, everything OK.
  - **Orange** = the source is broken, so the failure is flowing down this arrow.
- **Redundant components** (tagged "redundant" on the Assets page, e.g. Water Tank, Hospital Power) have **several incoming arrows** and keep working as long as **at least one** source works.
- In `seed.json`: `dependencies: [node, depends_on, minutes]`.

### The short version
| Line | Looks like | Answers the question |
|---|---|---|
| Network link | dashed gray (red + moving when hacked) | **"Where can the hacker go next?"** |
| Dependency | solid arrow + minutes (green / orange) | **"What stops working if this breaks, and how fast?"** |

So a hack **travels along the dashed lines**, and the **damage spreads along the arrows**.

### Box colors
- Colored left edge = component type (IT, OT, Sensor, Network, Power, Physical, Service)
- 🔴 **HACKED** = the attacker controls it
- 🟠 **DOWN** = not hacked, but stopped working because something it needs broke
- ⚪ **ISOLATED** = disconnected on purpose
- 🎯 = chosen as the attack starting point, ⛔ = chosen to isolate

## Pages
Overview · Digital Twin (map) · What-If (compare / find best isolation) · Recovery (crew plan) · Event Log · Assets · AI Assistant

## Files – who works where
| File | What |
|---|---|
| `backend/seed.json` | The water system: components, network links, dependencies, delays |
| `backend/simulation.py` | Attack spread, impact, repair/restore plan |
| `backend/main.py` | API: `/api/graph`, `/api/simulate`, `/api/ask` |
| `backend/db.py` | SQLite storage |
| `backend/rag_service.py` | Local document retrieval and Ollama calls for `/api/ask` |
| `frontend/src/App.jsx` | Sidebar + shared scenario state |
| `frontend/src/pages/*.jsx` | One file per page |
| `frontend/src/components/` | Map (`TwinMap.jsx`) and charts (`Charts.jsx`) |
| `frontend/src/lib.js` | Colors, icons, API calls |

To change the infrastructure: edit `seed.json`, delete `backend/twin.db`, restart the backend.

## Data model
- **nodes:** `type` = it / ot / iot / network / power / physical / service. Services have `criticality` 1–5. `redundant: true` = stays up while at least one dependency is up.
- **network_links** `[a, b, minutes]`: the attacker can move between a and b (both ways).
- **dependencies** `[node, depends_on, minutes]`: if `depends_on` goes down, `node` goes down after `minutes`.

## Next ideas
- "React at minute X": isolate after a detection delay instead of at minute 0
- Show people affected (e.g. residents without water) instead of only %
- One-click demo scenarios
