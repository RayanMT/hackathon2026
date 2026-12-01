# Electrical & Hydraulic Engineering Handoff Guide (for EE Team & AI Agents)

This guide explains **exactly where to plug in electrical power, pump capacity, and water-tank drain calculations** so they automatically drive the Digital Twin graph, timeline, recovery plan, and Be'er Sheva HD Satellite Map — **without breaking the Frontend or SQLite schema**.

---

## 1. Where to Put Your Data (`backend/seed.json`)

Every node in `backend/seed.json` supports an arbitrary JSON dictionary called **`ee_params`**.
`backend/db.py` stores `ee_params` as JSON and automatically loads it as a Python `dict` (`node["ee_params"]`) into `simulation.py`. You do **NOT** need to change `db.py` or the frontend!

### The 4 Sites Upgraded with On-Site Water Reservoirs (`has_tank: true`)
| Node ID (`DO NOT RENAME`) | Be'er Sheva Zone | Served Population | Target Service ID |
|---|---|---|---|
| `plc_pump_ramot` | Ramot + Hi-Tech Park | 27,502 | `water_ramot` |
| `plc_pump_nw` | Kalaniyot, Nahal Ashan, Yud-Alef | 32,417 | `water_nw` |
| `plc_pump_sw` | Neve Ze'ev, Sigaliyot, Tet, Neot Lon, Old City | 49,648 | `water_sw` |
| `plc_treatment` | City-Wide Treatment & Chlorination | 201,176 | `water_quality` |

### Direct-Boost Sites (No On-Site Tank) & Power Sites
- `plc_pump_dv` (Dalet & Vav — 42,413 residents -> `water_dv` + primary feed to `water_tank`)
- `plc_pump_center` (Alef, Bet/SCE, Gimel, Hey, Civic Center — 41,409 residents -> `water_center` + backup feed to `water_tank`)
- `plc_pump_se` (Neve Noy, Nahal Beka, Emek Sara Industrial — 7,769 residents -> `water_se`)
- `water_tank` (Soroka dedicated 2h redundant reservoir -> `hospital_water`)
- `power_substation` (Main 22kV Be'er Sheva substation feeding all PLCs + `hospital_power`)
- `backup_generator` (Soroka backup generator -> `hospital_power`)

### Expected `ee_params` Keys in `backend/seed.json`
Update the placeholder numbers inside each node's `ee_params` object:
```json
"ee_params": {
  "power_kw": 110,
  "voltage_v": 400,
  "flow_m3h": 350,
  "capacity_m3": 750,
  "level_pct": 80,
  "demand_m3h": 320,
  "ups_minutes": 0,
  "startup_minutes": 5
}
```
You may add any extra keys you need inside `ee_params` (e.g., `head_m`, `efficiency`, `pump_count`, `pressure_bar`).

---

## 2. Where to Plug In Your Formulas (`backend/simulation.py`)

Look for the two marked hooks in `backend/simulation.py`:

1. **`# === EE_TEAM_HOOK_1 ===` -> `tank_buffer_minutes(source_node, target_node, default_minutes)`**
   - Currently computes:
     - If `source_node["type"] == "power"` and `target_node["ee_params"]["ups_minutes"] > 0`: uses UPS autonomy minutes.
     - If `source_node["has_tank"]` and `capacity_m3`, `level_pct`, `demand_m3h` are set in `ee_params`: computes `round((capacity_m3 * (level_pct / 100) / demand_m3h) * 60)`.
   - Replace or expand this function with your exact electrical/hydraulic equations (e.g., power-factor / load-shedding / pressure-head drop / pump redundancy).

2. **`# === EE_TEAM_HOOK_2 ===` -> `repair_duration_minutes(node, state)`**
   - Adds `ee_params["startup_minutes"]` (physical pump restart & line re-pressurization time) onto the cyber repair time in `restore()`.

---

## 3. Rules (Do NOT Break Integration)
- **DO NOT** rename any existing node `id` in `backend/seed.json` (both `frontend/src/data/beer_sheva_water_map.json` and `backend/feeds/mei_sheva_live_feed.jsonl` reference these exact IDs).
- **DO NOT** change the JSON output keys of `simulate()` (`status`, `events`, `impact_score`, `services_lost`, `warnings`, `restoration`).
- **Optional:** If you change `tank_minutes` drastically and want the tooltip text on the Be'er Sheva Map to match, also update `buffer_minutes` in `frontend/src/data/beer_sheva_water_map.json` (note: the live orange `TANK DRAINING (Xm)` countdown on the map ALREADY reads `down_at` dynamically from `simulation.py`!).

---

## 4. How to Apply & Verify After Editing `seed.json` or `simulation.py`
SQLite caches `seed.json` in `backend/twin.db`. Always reset the DB after editing `seed.json`:
```bash
curl -X POST http://127.0.0.1:8000/api/reset
```
Then verify the computed timelines directly:
```bash
curl -s -X POST http://127.0.0.1:8000/api/simulate \
  -H "Content-Type: application/json" \
  -d '{"attacked":["office_pc"]}' | python3 -m json.tool | grep -A 3 '"water_ramot"\|"water_nw"\|"water_sw"\|"water_quality"'
```
