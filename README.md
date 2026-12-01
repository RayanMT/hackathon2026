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
| `backend/main.py` | API: `/api/graph`, `/api/simulate`, `/api/ask` (AI chat – replace the simple answer with an LLM) |
| `backend/db.py` | SQLite storage |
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
- Connect a real LLM to `/api/ask`
- "React at minute X": isolate after a detection delay instead of at minute 0
- Show people affected (e.g. residents without water) instead of only %
- One-click demo scenarios
