"""Telemetry & SOC Data Ingestion Adapter for AquaTwin.

Architecture (Adapter Pattern):
- Today: FileFeedAdapter / TextFeedAdapter reads JSONL, JSON or CSV streams
  simulating Mei Sheva SCADA/Modbus telemetry + GSOC/Firewall alerts.
- Production: swap in a GsocApiAdapter or OpcUaScadaAdapter implementing
  DataSourceAdapter.read_events() without changing simulation.py or the UI.
"""
from abc import ABC, abstractmethod
import csv
import io
import json
from pathlib import Path

FEEDS_DIR = Path(__file__).parent / "feeds"

# Physical & cyber anomaly thresholds (tunable by OT / Electrical team)
MIN_PRESSURE_BAR = 1.5
MIN_CHLORINE_PPM = 0.2
MAX_CHLORINE_PPM = 3.0
MIN_VOLTAGE_KV = 18.0
BAD_STATUSES = {"COMPROMISED", "FORCED_STOP", "SIGNAL_LOST", "TAMPERED", "ANOMALY", "OFFLINE", "ATTACKED"}
HIGH_SEVERITIES = {"HIGH", "CRITICAL"}
TELEMETRY_KEYS = ("command", "voltage_v", "motor_amp", "flow_m3h", "pressure_bar", "tank_level_pct")


class DataSourceAdapter(ABC):
    """Generic interface for any external cyber/OT data source."""

    @abstractmethod
    def read_events(self) -> list[tuple[int, dict]]:
        """Return list of (line_no, event_dict) pairs."""


class TextFeedAdapter(DataSourceAdapter):
    """Parses raw text in JSONL (1 JSON object per line), JSON array, or CSV."""

    def __init__(self, raw_text: str):
        self.raw_text = raw_text.strip()

    def read_events(self) -> list[tuple[int, dict]]:
        if not self.raw_text:
            return []

        # 1) Full JSON array
        if self.raw_text.startswith("["):
            arr = json.loads(self.raw_text)
            return [(i + 1, item) for i, item in enumerate(arr) if isinstance(item, dict)]

        lines = self.raw_text.splitlines()
        first = lines[0].lstrip()

        # 2) JSONL (1 JSON object per line)
        if first.startswith("{"):
            events = []
            for idx, line in enumerate(lines, start=1):
                s = line.strip()
                if not s:
                    continue
                events.append((idx, json.loads(s)))
            return events

        # 3) Fallback: CSV with header row
        reader = csv.DictReader(io.StringIO(self.raw_text))
        return [(idx, dict(row)) for idx, row in enumerate(reader, start=2)]


class FileFeedAdapter(TextFeedAdapter):
    """Reads a feed file from disk."""

    def __init__(self, path: Path):
        super().__init__(path.read_text(encoding="utf-8"))


def _to_float(val):
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def evaluate_event(ev: dict) -> tuple[bool, str, str]:
    """Check one telemetry/alert record. Returns (is_attack, category, reason)."""
    reasons = []
    category = "normal"

    severity = str(ev.get("severity", "")).upper()
    ev_type = str(ev.get("event_type", "")).lower()
    status = str(ev.get("status", "")).upper()

    if ev_type == "cyber_alert" or severity in HIGH_SEVERITIES:
        category = "cyber_alert"
        reasons.append(f"severity={severity or 'ALERT'} ({ev.get('source', 'SOC')})")

    if status in BAD_STATUSES:
        if category == "normal":
            category = "ot_anomaly"
        reasons.append(f"status={status}")

    if str(ev.get("checksum_mismatch", "")).lower() == "true" or ev.get("checksum_mismatch") is True:
        category = "ot_tampering"
        reasons.append("PLC logic checksum mismatch")

    pressure = _to_float(ev.get("pressure_bar"))
    if pressure is not None and pressure < MIN_PRESSURE_BAR:
        if category == "normal":
            category = "ot_anomaly"
        reasons.append(f"pressure_bar={pressure} (< {MIN_PRESSURE_BAR})")

    chlorine = _to_float(ev.get("chlorine_ppm"))
    if chlorine is not None and (chlorine < MIN_CHLORINE_PPM or chlorine > MAX_CHLORINE_PPM):
        if category == "normal":
            category = "iot_anomaly"
        reasons.append(f"chlorine_ppm={chlorine} (out of {MIN_CHLORINE_PPM}-{MAX_CHLORINE_PPM})")

    voltage = _to_float(ev.get("voltage_kv"))
    if voltage is not None and voltage < MIN_VOLTAGE_KV:
        if category == "normal":
            category = "power_anomaly"
        reasons.append(f"voltage_kv={voltage} (< {MIN_VOLTAGE_KV})")

    if reasons:
        return True, category, "; ".join(reasons)
    return False, "normal", "nominal"


def ingest_adapter(adapter: DataSourceAdapter, graph: dict) -> dict:
    """Run ingestion & anomaly detection against the live infrastructure graph."""
    valid_nodes = {n["id"]: n for n in graph["nodes"]}
    events = adapter.read_events()

    detections = []
    attacked_ordered = []
    seen_attacked = set()
    unmapped = []
    preview_lines = []

    for line_no, ev in events:
        asset = (ev.get("asset") or ev.get("node_id") or ev.get("node") or "").strip()
        is_hit, category, reason = evaluate_event(ev)

        preview_lines.append({
            "line_no": line_no,
            "ts": ev.get("ts", ""),
            "source": ev.get("source", ""),
            "asset": asset,
            "status": ev.get("status", "OK"),
            "msg": ev.get("msg", ""),
            "is_attack": is_hit,
            # measurements for the electrical/water engine (water/feed_link.py)
            "telemetry": {k: ev[k] for k in TELEMETRY_KEYS if k in ev},
        })

        if not is_hit:
            continue

        if asset not in valid_nodes:
            unmapped.append({"line_no": line_no, "asset": asset, "reason": reason})
            continue

        detections.append({
            "line_no": line_no,
            "ts": ev.get("ts", ""),
            "source": ev.get("source", "UNKNOWN"),
            "protocol": ev.get("protocol", ""),
            "node_id": asset,
            "node_label": valid_nodes[asset]["label"],
            "category": category,
            "severity": ev.get("severity", "HIGH"),
            "reason": reason,
            "msg": ev.get("msg", ""),
        })

        if asset not in seen_attacked:
            seen_attacked.add(asset)
            attacked_ordered.append(asset)

    return {
        "total_lines": len(events),
        "normal_lines": len(events) - len(detections) - len(unmapped),
        "detected_count": len(detections),
        "attacked_nodes": attacked_ordered,
        "detections": detections,
        "unmapped_assets": unmapped,
        "lines": preview_lines,
    }


def list_preset_feeds() -> list[dict]:
    if not FEEDS_DIR.exists():
        return []
    out = []
    for p in sorted(FEEDS_DIR.iterdir()):
        if p.suffix.lower() in (".jsonl", ".json", ".csv", ".txt"):
            line_count = len(p.read_text(encoding="utf-8").splitlines())
            out.append({"name": p.name, "lines": line_count, "bytes": p.stat().st_size})
    return out
