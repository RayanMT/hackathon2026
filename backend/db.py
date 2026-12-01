"""SQLite storage. The database is a single file (twin.db) - no server needed.
On first run it is filled from seed.json."""
import json
import sqlite3
from pathlib import Path

HERE = Path(__file__).parent
DB_PATH = HERE / "twin.db"
SEED_PATH = HERE / "seed.json"

SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
    id          TEXT PRIMARY KEY,
    label       TEXT NOT NULL,
    type        TEXT NOT NULL,          -- it / ot / iot / network / service
    x           REAL DEFAULT 0,
    y           REAL DEFAULT 0,
    criticality INTEGER DEFAULT 0,      -- services only: 1 (low) .. 5 (critical)
    redundant   INTEGER DEFAULT 0       -- 1 = stays up while at least one dependency is up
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
                "INSERT INTO nodes VALUES (?,?,?,?,?,?,?)",
                (n["id"], n["label"], n["type"], n.get("x", 0), n.get("y", 0),
                 n.get("criticality", 0), int(n.get("redundant", False))),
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
    return {"nodes": nodes, "network_links": links, "dependencies": deps}
