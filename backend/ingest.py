"""Telemetry, SOC & Official CISA KEV / ICS Advisory Ingestion Adapter for AquaTwin.

Architecture (Adapter Pattern):
- Supports 4 real-world input formats automatically:
  1. SCADA / SOC live telemetry streams (JSONL, JSON array, or CSV)
  2. Official CISA KEV JSON (`known_exploited_vulnerabilities.json` straight from cisa.gov)
  3. Official CISA KEV CSV (`known_exploited_vulnerabilities.csv` straight from cisa.gov)
  4. CISA ICS-CERT Advisories CSV (ICS-Advisory-Project water/OT format)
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

# Asset inventory matcher: maps real CISA KEV / ICS vendor+product vulnerabilities
# to the deployed equipment inside Be'er Sheva's municipal water & IT/OT twin.
CISA_ASSET_RULES = [
    # Water booster PLC (Unitronics Vision series — famous real municipal water target)
    ("plc_pump_ramot", "Unitronics Vision PLC", ("unitronics",), ("vision", "plc", "hmi")),
    # Water treatment PLC (Siemens SIMATIC S7 / CP 1543-1)
    ("plc_treatment", "Siemens SIMATIC S7 PLC", ("siemens",), ("simatic", "s7", "wincc", "scalance")),
    # Regional pump PLC (Rockwell / Allen-Bradley Logix)
    ("plc_pump_sw", "Rockwell Logix PLC", ("rockwell", "allen-bradley"), ()),
    # Central SCADA server (OpenPLC ScadaBR / Schneider / VTScada)
    ("scada_server", "SCADA Control Server", ("openplc", "schneider", "trihedral", "inductive automation"), ()),
    # Municipal perimeter / core IT switch & firewall (Check Point / Fortinet / Cisco ASA/FTD)
    ("core_switch", "Municipal Firewall / Core Switch", ("check point", "fortinet"), ()),
    ("core_switch", "Municipal Firewall / Core Switch", ("cisco",), ("asa", "ftd", "firewall", "ios")),
    # Municipal IT workstation (Microsoft Office / Outlook)
    ("office_pc", "Municipal Office PC", ("microsoft",), ("office", "outlook")),
]


def _match_cisa_asset(vendor: str, product: str, name: str) -> tuple[str | None, str]:
    """Match an official CISA KEV / ICS record against our Be'er Sheva asset inventory."""
    v = (vendor or "").lower()
    p = (product or "").lower()
    full = f"{v} {p} {(name or '').lower()}"
    for node_id, role_name, vendor_kws, prod_kws in CISA_ASSET_RULES:
        if any(vk in v or vk in full for vk in vendor_kws):
            if not prod_kws or any(pk in p or pk in full for pk in prod_kws):
                return node_id, role_name
    return None, ""


def _normalize_cisa_record(rec: dict) -> dict:
    """Convert an official CISA KEV JSON/CSV or CISA ICS CSV record into a standard AquaTwin event."""
    cve = (rec.get("cveID") or rec.get("CVE_Number") or rec.get("cve") or "").strip()
    vendor = (rec.get("vendorProject") or rec.get("Vendor") or "").strip()
    product = (rec.get("product") or rec.get("Product") or "").strip()
    vuln_name = (rec.get("vulnerabilityName") or rec.get("Advisory_Title") or rec.get("shortDescription") or "").strip()
    date_added = (rec.get("dateAdded") or rec.get("Original_Release_Date") or "").strip()
    due_date = (rec.get("dueDate") or "").strip()
    advisory_id = (rec.get("ICS-CERT_Number") or "").strip()

    node_id, role_name = _match_cisa_asset(vendor, product, vuln_name)
    tag = f"[{cve}]" if cve else (f"[{advisory_id}]" if advisory_id else "[CISA]")

    if node_id:
        due_txt = f" | Due {due_date}" if due_date else ""
        return {
            "ts": date_added or "CISA-KEV",
            "source": "CISA_ICS" if advisory_id else "CISA_KEV",
            "protocol": "CVE/KEV",
            "event_type": "cyber_alert",
            "severity": "CRITICAL",
            "status": "COMPROMISED",
            "asset": node_id,
            "cve_id": cve,
            "vendor": vendor,
            "product": product,
            "msg": f"{tag} {vendor} {product} -> matched {role_name}: {vuln_name}{due_txt}",
        }

    return {
        "ts": date_added or "CISA-KEV",
        "source": "CISA_ICS" if advisory_id else "CISA_KEV",
        "protocol": "CVE/KEV",
        "event_type": "intel_filtered",
        "severity": "INFO",
        "status": "FILTERED",
        "asset": vendor or "external",
        "cve_id": cve,
        "vendor": vendor,
        "product": product,
        "msg": f"{tag} {vendor} {product} — Not in Be'er Sheva Water inventory (filtered out)",
    }


def _is_cisa_record(rec: dict) -> bool:
    return isinstance(rec, dict) and (
        ("cveID" in rec and "vendorProject" in rec)
        or ("CVE_Number" in rec and "Vendor" in rec)
    )


class DataSourceAdapter(ABC):
    """Generic interface for any external cyber/OT data source."""

    @abstractmethod
    def read_events(self) -> list[tuple[int, dict]]:
        """Return list of (line_no, event_dict) pairs."""


class TextFeedAdapter(DataSourceAdapter):
    """Parses SCADA/SOC JSONL, JSON array, CSV, and official CISA KEV / ICS JSON & CSV feeds."""

    def __init__(self, raw_text: str):
        self.raw_text = raw_text.strip()

    def read_events(self) -> list[tuple[int, dict]]:
        if not self.raw_text:
            return []

        # 1) Full JSON object (e.g. official CISA KEV `known_exploited_vulnerabilities.json`)
        if self.raw_text.startswith("{"):
            try:
                obj = json.loads(self.raw_text)
                if isinstance(obj, dict) and isinstance(obj.get("vulnerabilities"), list):
                    return [
                        (i + 1, _normalize_cisa_record(item))
                        for i, item in enumerate(obj["vulnerabilities"])
                        if isinstance(item, dict)
                    ]
                if isinstance(obj, dict):
                    return [(1, _normalize_cisa_record(obj) if _is_cisa_record(obj) else obj)]
            except json.JSONDecodeError:
                pass  # JSONL (multiple JSON objects separated by newlines) -> handled below

        # 2) Full JSON array
        if self.raw_text.startswith("["):
            arr = json.loads(self.raw_text)
            return [
                (i + 1, _normalize_cisa_record(item) if _is_cisa_record(item) else item)
                for i, item in enumerate(arr)
                if isinstance(item, dict)
            ]

        lines = self.raw_text.splitlines()
        first = lines[0].lstrip()

        # 3) JSONL (1 JSON object per line)
        if first.startswith("{"):
            events = []
            for idx, line in enumerate(lines, start=1):
                s = line.strip()
                if not s:
                    continue
                item = json.loads(s)
                events.append((idx, _normalize_cisa_record(item) if _is_cisa_record(item) else item))
            return events

        # 4) CSV with header row (supports both SCADA CSV and official CISA KEV / ICS CSV!)
        reader = csv.DictReader(io.StringIO(self.raw_text))
        out = []
        for idx, row in enumerate(reader, start=1):
            d = dict(row)
            out.append((idx, _normalize_cisa_record(d) if _is_cisa_record(d) else d))
        return out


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
    """Check one telemetry/alert/CISA record. Returns (is_attack, category, reason)."""
    reasons = []
    category = "normal"

    severity = str(ev.get("severity", "")).upper()
    ev_type = str(ev.get("event_type", "")).lower()
    status = str(ev.get("status", "")).upper()

    if ev_type == "intel_filtered" or status == "FILTERED":
        return False, "filtered", "not in inventory"

    if ev_type == "cyber_alert" or severity in HIGH_SEVERITIES:
        category = "cyber_alert"
        cve = ev.get("cve_id")
        cve_part = f" {cve}" if cve else ""
        reasons.append(f"severity={severity or 'ALERT'} ({ev.get('source', 'SOC')}{cve_part})")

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
            "cve_id": ev.get("cve_id", ""),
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
            "cve_id": ev.get("cve_id", ""),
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


def _count_records(path: Path) -> int:
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        return 0
    if path.suffix.lower() == ".json" and text.startswith("{"):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict) and isinstance(obj.get("vulnerabilities"), list):
                return len(obj["vulnerabilities"])
        except Exception:
            pass
    return len(text.splitlines())


def list_preset_feeds() -> list[dict]:
    if not FEEDS_DIR.exists():
        return []
    files = [p for p in sorted(FEEDS_DIR.iterdir()) if p.suffix.lower() in (".jsonl", ".json", ".csv", ".txt")]
    # Keep the 300-min Be'er Sheva SCADA live demo first so Map Dock starts it by default
    files.sort(key=lambda p: (0 if p.name == "mei_sheva_live_feed.jsonl" else 1, p.name))
    return [{"name": p.name, "lines": _count_records(p), "bytes": p.stat().st_size} for p in files]
