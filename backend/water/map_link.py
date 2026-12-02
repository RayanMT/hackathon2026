# Link to the team's map: take the stop time of every pump from simulate()
from simulation import RECONNECT_MINUTES
from water.step4_decisions import (
    CHLORINE, HOSPITAL, NO_POWER, QUALITY, SOROKA_TANK, TECHNICIAN_MINUTES, TREATMENT, make_plan,
)
from water.step6_report import empty_report

SUBSTATION = "power_substation"
HOSPITAL_POWER = "hospital_power"


def pump_stop(graph, status, pump):
    """(minute the pump stops, why, minute we can call for help), or None if it keeps working.
    Assumption: a hacked or isolated controller means the pump is OFF.
    Without electricity a technician cannot start the pump, so a power problem comes first."""
    state = status[pump]
    if state["state"] == "ok":
        return None
    substation = status[SUBSTATION]
    if substation["state"] != "ok":
        delay = next((d["minutes"] for d in graph["dependencies"]
                      if d["node"] == pump and d["depends_on"] == SUBSTATION), None)
        # a later power failure does not change what we do now: plan again when it happens
        if delay is not None and substation["down_at"] + delay <= state["down_at"] + TECHNICIAN_MINUTES:
            cause = "power_isolated" if substation["state"] == "isolated" else "power_outage"
            return state["down_at"], cause, max(state["down_at"], substation["down_at"] + delay)
    cause = {"isolated": "isolated", "compromised": "stopped_by_command"}.get(state["state"], "unknown")
    return state["down_at"], cause, state["down_at"]


def find_marked(graph, status):
    """Things the map counts as down although no pump stopped: a person must check them."""
    services = [d["node"] for d in graph["dependencies"] if d["depends_on"].startswith("plc_pump_")]
    marked = {n: status[n]["compromised_at"] or 0
              for n in dict.fromkeys(services + [QUALITY, HOSPITAL, SOROKA_TANK])
              if status[n]["state"] in ("compromised", "isolated")}
    if status[CHLORINE]["state"] != "ok":
        marked[CHLORINE] = status[CHLORINE]["down_at"]
    return marked


def report_from_map(graph, status, crews=2):
    report = empty_report("Scenario from the map")
    pumps = [n["id"] for n in graph["nodes"]
             if n["id"].startswith("plc_pump_") or n["id"] == TREATMENT]
    stops = {p: s for p in pumps if (s := pump_stop(graph, status, p))}
    manual = [p for p in pumps if status[p]["state"] in ("compromised", "isolated")]
    report.update(make_plan(graph, stops, crews, manual, find_marked(graph, status)))

    if status[SUBSTATION]["state"] == "isolated":
        report["notes"].append(f"The substation was isolated on purpose. First, if it is safe, reconnect it "
                               f"({RECONNECT_MINUTES} min). The plan is for the case that it is not safe")

    if status[HOSPITAL_POWER]["state"] != "ok":
        report["notes"].append(f"Hospital power is down from T+{status[HOSPITAL_POWER]['down_at']}: "
                               "the grid and the backup generator both failed. Check the hospital generator first")
    power = status[SUBSTATION]
    if power["state"] != "ok" and any(cause not in NO_POWER for _, cause, _ in stops.values()):
        report["notes"].append(f"The power also fails at T+{power['down_at']}. Plan again when it happens")
    return report
