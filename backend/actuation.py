"""Bi-Directional Closed-Loop Actuation Adapter for AquaTwin (Digital -> Physical -> ACK).

Architecture (Symmetric Adapter Pattern matching `ingest.py`):
- `DataSourceAdapter` (ingest.py)  : Physical -> Digital  (SCADA/SOC telemetry & CISA KEV IN)
- `ActuatorAdapter`   (actuation.py): Digital  -> Physical (Containment, valve & dosing commands OUT + Field ACK IN)

Human-in-the-Loop principle:
- In critical water infrastructure, the Digital Twin simulates and verifies mitigations first,
  and dispatches outbound field commands ONLY after explicit operator approval (`Approve & Deploy`).
- Today: `SimulatedFieldActuator` executes commands against the local physical twin simulator,
  returns protocol-level ACKs, and emits updated field telemetry patches back into the live stream.
- Production: swap in `NetconfFirewallActuator` / `OpcUaScadaActuator` / `FieldDispatchActuator`
  implementing `ActuatorAdapter.execute()` without changing simulation.py or the UI.
"""
from abc import ABC, abstractmethod
from datetime import datetime, timezone

BYPASS_FIELD_SPECS = {
    "valve_south_to_north": {
        "protocol": "FIELD_DISPATCH",
        "command": "OPEN_TIE_VALVE_50PCT (Central->Ramot, SW->NW)",
        "delay_min": 15,
        "targets": [
            {
                "asset": "plc_pump_ramot",
                "pressure_bar": 2.4,
                "flow_m3h": 160.0,
                "status": "EMERGENCY_50PCT_ACK",
                "msg": "[FIELD ACK Physical->Digital] Manual tie valve open (Central->Ramot): pressure recovered 0.3 -> 2.4 bar (160 m3/h, 50% regime)",
            },
            {
                "asset": "plc_pump_nw",
                "pressure_bar": 2.5,
                "flow_m3h": 190.0,
                "status": "EMERGENCY_50PCT_ACK",
                "msg": "[FIELD ACK Physical->Digital] Manual tie valve open (SW->NW): backup flow 190 m3/h confirmed (50% regime)",
            },
        ],
    },
    "valve_north_to_south": {
        "protocol": "FIELD_DISPATCH",
        "command": "OPEN_TIE_VALVE_50PCT (Dalet-Vav->Central, NW->SE)",
        "delay_min": 15,
        "targets": [
            {
                "asset": "plc_pump_center",
                "pressure_bar": 2.4,
                "flow_m3h": 230.0,
                "status": "EMERGENCY_50PCT_ACK",
                "msg": "[FIELD ACK Physical->Digital] Manual tie valve open (Dalet-Vav->Central): pressure stabilized at 2.4 bar (230 m3/h, 50% regime)",
            },
            {
                "asset": "plc_pump_se",
                "pressure_bar": 2.2,
                "flow_m3h": 45.0,
                "status": "EMERGENCY_50PCT_ACK",
                "msg": "[FIELD ACK Physical->Digital] Manual tie valve open (NW->SE): emergency flow 45 m3/h confirmed",
            },
        ],
    },
    "manual_chlorination": {
        "protocol": "FIELD_DISPATCH / ANALOG",
        "command": "ENGAGE_MANUAL_CHLORINATION_MEKOROT_BYPASS",
        "delay_min": 45,
        "targets": [
            {
                "asset": "plc_treatment",
                "pressure_bar": 3.4,
                "flow_m3h": 950.0,
                "status": "MANUAL_DOSING_ACK",
                "msg": "[FIELD ACK Physical->Digital] Analog chlorination active — residual verified 0.85 ppm (Mekorot/manual dosing)",
            },
            {
                "asset": "chlorine_sensor",
                "chlorine_ppm": 0.85,
                "status": "MANUAL_SAMPLE_OK",
                "msg": "[FIELD ACK Physical->Digital] Manual chlorine field test confirmed 0.85 ppm (safe drinking water)",
            },
        ],
    },
}


class ActuatorAdapter(ABC):
    """Generic interface for sending verified commands from Digital Twin -> Physical Grid."""

    @abstractmethod
    def execute(self, graph: dict, isolated: list[str], manual_bypasses: list[str], at_minute: int) -> dict:
        """Dispatch commands to physical/network systems and return ACKs + telemetry feedback patches."""


class SimulatedFieldActuator(ActuatorAdapter):
    """Closed-loop field simulator: executes isolation & manual field commands and returns sensor feedback."""

    def __init__(self):
        self._log: list[dict] = []
        self._seq: int = 0

    def clear(self):
        self._log.clear()
        self._seq = 0

    def get_log(self) -> list[dict]:
        return list(self._log)

    def execute(self, graph: dict, isolated: list[str], manual_bypasses: list[str], at_minute: int) -> dict:
        nodes = {n["id"]: n for n in graph["nodes"]}
        now_iso = datetime.now(timezone.utc).strftime("%H:%M:%S")
        dispatched = []
        feed_patches = []

        # 1) Network / OT isolation commands (Digital -> Physical)
        for nid in isolated:
            node = nodes.get(nid)
            if not node:
                continue
            self._seq += 1
            ntype = node.get("type", "ot")
            if ntype in ("network", "it"):
                proto = "NETCONF / FIREWALL_API"
                cmd = f"SHUTDOWN_UPLINK_PORTS({nid}) && DROP_LATERAL_VLAN"
            elif ntype == "power":
                proto = "EMS / BREAKER_RELAY"
                cmd = f"OPEN_BREAKER({nid})"
            else:
                proto = "SCADA_OPC_UA / RTU"
                cmd = f"DISCONNECT_COMMS_LOCAL_AUTONOMY({nid})"

            entry = {
                "id": f"CMD-{self._seq:03d}",
                "wall_time": now_iso,
                "at_minute": at_minute,
                "ready_at": at_minute,
                "direction": "DIGITAL -> PHYSICAL",
                "target": nid,
                "target_label": node["label"],
                "protocol": proto,
                "command": cmd,
                "ack": "ACK_CONFIRMED",
                "feedback": f"[FIELD ACK T+{at_minute}m] {node['label']} isolated — lateral traffic 0 pkt/s",
            }
            self._log.append(entry)
            dispatched.append(entry)
            feed_patches.append({
                "from_line": max(1, at_minute),
                "asset": nid,
                "status": "ISOLATED_ACK",
                "source": "FIELD_ACK",
                "msg": entry["feedback"],
                "telemetry": {},
            })

        # 2) Air-gapped physical valve / manual chlorination dispatch commands (Digital -> Physical)
        for bid in manual_bypasses:
            spec = BYPASS_FIELD_SPECS.get(bid)
            if not spec:
                continue
            self._seq += 1
            ready_at = at_minute + spec["delay_min"]
            entry = {
                "id": f"CMD-{self._seq:03d}",
                "wall_time": now_iso,
                "at_minute": at_minute,
                "ready_at": ready_at,
                "direction": "DIGITAL -> PHYSICAL",
                "target": bid,
                "target_label": bid.replace("_", " ").title(),
                "protocol": spec["protocol"],
                "command": spec["command"],
                "ack": f"CREW_DISPATCHED (ETA T+{ready_at}m)",
                "feedback": spec["targets"][0]["msg"],
            }
            self._log.append(entry)
            dispatched.append(entry)
            for tgt in spec["targets"]:
                tel = {k: tgt[k] for k in ("pressure_bar", "flow_m3h", "chlorine_ppm") if k in tgt}
                feed_patches.append({
                    "from_line": max(1, ready_at),
                    "asset": tgt["asset"],
                    "status": tgt["status"],
                    "source": "FIELD_ACK",
                    "msg": tgt["msg"],
                    "telemetry": tel,
                })

        return {
            "ok": True,
            "mode": "HUMAN_IN_THE_LOOP_CLOSED_LOOP",
            "dispatched_count": len(dispatched),
            "commands": dispatched,
            "feed_patches": feed_patches,
            "log": self.get_log(),
        }


# Singleton actuator instance (swappable in production with real NETCONF/SCADA adapter)
actuator = SimulatedFieldActuator()
