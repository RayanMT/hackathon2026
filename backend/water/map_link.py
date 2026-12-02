# Link to the team's map: take the stop time of every pump from simulate()
from simulation import RECONNECT_MINUTES
from water.step4_decisions import (
    CHART_MINUTES, CHLORINE, GENERATORS, GRID_REPAIR_MINUTES, HOSPITAL, MANUAL_NAMES, NO_POWER, QUALITY, SOROKA_TANK, TECHNICIAN_MINUTES, TREATMENT, make_plan,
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


def power_back(graph, status):
    """The grid is repaired GRID_REPAIR_MINUTES after the substation fell (example value).
    Then the substation and everything that was down ONLY for lack of power works again.
    A hacked or isolated controller stays as it is: power alone does not clean it."""
    power = status[SUBSTATION]
    if power["state"] == "ok":
        return []
    grid_at = power["down_at"] + GRID_REPAIR_MINUTES
    back = [{"node": SUBSTATION, "at": grid_at, "by": "power company repaired the grid", "kind": "power"}]
    for d in graph["dependencies"]:
        node = d["node"]
        if d["depends_on"] == SUBSTATION and status[node]["state"] == "down" and node != HOSPITAL_POWER:
            back.append({"node": node, "at": grid_at + d["minutes"], "by": "power is back", "kind": "power"})
    if status[HOSPITAL_POWER]["state"] == "down":    # both the grid and the hospital generator were down
        back.append({"node": HOSPITAL_POWER, "at": grid_at + 1, "by": "power is back", "kind": "power"})
    return [b for b in back if b["at"] <= CHART_MINUTES]


def report_from_map(graph, status, crews=2, bypass_effects=None, can_save=None, generators=GENERATORS,
                    pressed=None):
    """bypass_effects = what simulate() says the open manual pipes / chlorination did.
    can_save(valve, service) = would simulate() save this place if the valve is opened too."""
    report = empty_report("Scenario from the map")
    labels = {n["id"]: n["label"] for n in graph["nodes"]}
    pumps = [n["id"] for n in graph["nodes"]
             if n["id"].startswith("plc_pump_") or n["id"] == TREATMENT]
    stops = {p: s for p in pumps if (s := pump_stop(graph, status, p))}
    manual = [p for p in pumps if status[p]["state"] in ("compromised", "isolated")]
    healthy = {p for p in pumps if status[p]["state"] == "ok"}
    chlorine_at = status[CHLORINE]["down_at"] if status[CHLORINE]["state"] != "ok" else None
    effects = bypass_effects or {}
    saved = {svc: e for svc, e in effects.items() if e.get("role") != "donor_50pct"}
    report.update(make_plan(graph, stops, crews, manual, find_marked(graph, status),
                            healthy, chlorine_at, saved, can_save, generators, pressed))
    report["restored"] += power_back(graph, status)
    report["restored"].sort(key=lambda b: b["at"])

    for svc, e in effects.items():    # the neighbor that gives water also goes to half demand
        if e.get("role") == "donor_50pct":
            report["notes"].append(f"{labels[svc]}: half demand from T+{e['ready_at']}. It shares its water "
                                   f"through {MANUAL_NAMES[e['bypass']]} ({e['used_m3h']} of {e['capacity_m3h']} m3/h)")
            report["actions"].append({"place": labels[svc], "text": f"Half demand in {labels[svc]} (gives water)",
                                      "by": e["ready_at"], "priority": 90})
    report["actions"].sort(key=lambda a: (a["priority"], a["by"]))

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
