"""SQLite storage. The database is a single file (twin.db) - no server needed.
On first run it is filled from seed.json.

EE_TEAM_NOTE:
You do NOT need to modify this file when adding electrical/hydraulic fields!
Put any extra per-site physics parameters inside `"ee_params": {...}` in `backend/seed.json`
(e.g., power_kw, capacity_m3, level_pct, demand_m3h, ups_minutes, startup_minutes).
`load_graph()` automatically exposes `node["ee_params"]` as a Python dict in `simulation.py`.
After editing `seed.json`, reset the DB via: `curl -X POST http://127.0.0.1:8000/api/reset`
"""
import json
import sqlite3
from pathlib import Path

HERE = Path(__file__).parent
DB_PATH = HERE / "twin.db"
SEED_PATH = HERE / "seed.json"

SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
    id           TEXT PRIMARY KEY,
    label        TEXT NOT NULL,
    type         TEXT NOT NULL,          -- it / ot / iot / network / power / physical / service
    x            REAL DEFAULT 0,
    y            REAL DEFAULT 0,
    criticality  INTEGER DEFAULT 0,      -- services only: 1 (low) .. 5 (critical)
    redundant    INTEGER DEFAULT 0,      -- 1 = stays up while at least one dependency is up
    has_tank     INTEGER DEFAULT 0,      -- 1 = site includes an on-site water reservoir/tank
    tank_minutes INTEGER DEFAULT 0,      -- default autonomy buffer (minutes); overridden by EE calc if ee_params used
    ee_params    TEXT DEFAULT '{}'       -- JSON dict for Electrical/Hydraulic Engineering parameters
);
-- Attack can spread both ways along a network link (lateral movement)
CREATE TABLE IF NOT EXISTS network_links (
    a TEXT NOT NULL, b TEXT NOT NULL, minutes INTEGER NOT NULL
);
-- "node" needs "depends_on" to work. If depends_on goes down, node goes down after `minutes`
CREATE TABLE IF NOT EXISTS dependencies (
    node TEXT NOT NULL, depends_on TEXT NOT NULL, minutes INTEGER NOT NULL
);
"""


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(reset: bool = False):
    if reset and DB_PATH.exists():
        DB_PATH.unlink()
    conn = connect()
    conn.executescript(SCHEMA)
    empty = conn.execute("SELECT COUNT(*) FROM nodes").fetchone()[0] == 0
    if empty:
        seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
        for n in seed["nodes"]:
            conn.execute(
                "INSERT INTO nodes VALUES (?,?,?,?,?,?,?,?,?,?)",
                (
                    n["id"],
                    n["label"],
                    n["type"],
                    n.get("x", 0),
                    n.get("y", 0),
                    n.get("criticality", 0),
                    int(n.get("redundant", False)),
                    int(n.get("has_tank", False)),
                    int(n.get("tank_minutes", 0)),
                    json.dumps(n.get("ee_params", {}), ensure_ascii=False),
                ),
            )
        conn.executemany("INSERT INTO network_links VALUES (?,?,?)", seed["network_links"])
        conn.executemany("INSERT INTO dependencies VALUES (?,?,?)", seed["dependencies"])
        conn.commit()
    conn.close()


def load_graph():
    conn = connect()
    nodes = [dict(r) for r in conn.execute("SELECT * FROM nodes")]
    links = [dict(r) for r in conn.execute("SELECT * FROM network_links")]
    deps = [dict(r) for r in conn.execute("SELECT * FROM dependencies")]
    conn.close()
    for n in nodes:
        n["redundant"] = bool(n["redundant"])
        n["has_tank"] = bool(n.get("has_tank", 0))
        raw_ee = n.get("ee_params")
        n["ee_params"] = json.loads(raw_ee) if isinstance(raw_ee, str) else (raw_ee or {})
    return {"nodes": nodes, "network_links": links, "dependencies": deps}
