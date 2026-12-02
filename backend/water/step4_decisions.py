# Step 4: who do we help first, with what, and until when?
# All numbers here are example values agreed by the team.
# All times are on the scenario clock (T+minutes).
import math

from simulation import RECONNECT_MINUTES, build_graphs
from water.step1_water_balance import get_usable_volume, update_volume

GENERATORS = 2           # mobile generators
GENERATOR_POWER = 200    # kW each
START_MARGIN = 1.3       # extra for motor start (assumes a soft starter)
GENERATOR_MINUTES = 90   # travel + connection
TECHNICIAN_MINUTES = 45  # travel + switching the pump to manual
VALVE_MINUTES = 15       # time to close valves
SAFETY = 10              # the fix must be ready at least this long before the tank is empty
HALF = 0.5               # local reduction of demand
LITERS_PER_PERSON = 15   # drinking water per day, from tankers
TANKER_M3 = 15
TANKER_HOURS = 4         # we plan tankers for 4 hours
CHART_MINUTES = 300

SOROKA_TANK = "water_tank"
HOSPITAL = "hospital_water"
TREATMENT = "plc_treatment"
CHLORINE = "chlorine_sensor"
QUALITY = "water_quality"

# cause -> what a technician team does, and how long it takes
TECHNICIAN_JOBS = {
    "stopped_by_command": ("Technician switches to manual", TECHNICIAN_MINUTES),
    "isolated": ("Technician switches to manual", TECHNICIAN_MINUTES),
    "motor_fault": ("Technician connects a backup pump", 150),
    "mechanical_fault": ("Technician checks the valve and the pump", 60),
}

NO_POWER = ("power_outage", "power_isolated")    # only a generator can help


# ------------------------------------------------------------ what is broken
def find_sites(graph, stops):
    """One row for every place that will lose water. stops = {pump: (minute, cause, call)}."""
    nodes = {n["id"]: n for n in graph["nodes"]}
    _, dep = build_graphs(graph)    # same delays as the map, so the times agree
    sites = []
    for pump, (fault, cause, _) in stops.items():
        params = nodes[pump]["ee_params"]
        for service in dep.successors(pump):
            if nodes[service]["type"] != "service":
                continue
            kind = ("treatment" if pump == TREATMENT else
                    "tank" if nodes[pump]["has_tank"] else "direct")
            sites.append({
                "id": service, "name": nodes[service]["label"], "kind": kind, "pumps": [pump],
                "cause": cause, "fault": fault, "empty": fault + dep.edges[pump, service]["minutes"],
                "criticality": nodes[service]["criticality"], "params": params,
                "population": params.get("population"),
            })

    feeding = list(dep.predecessors(SOROKA_TANK))
    if feeding and all(p in stops for p in feeding):    # both pumps of Soroka stopped
        fault = max(stops[p][0] for p in feeding)
        sites.append({
            "id": SOROKA_TANK, "name": nodes[SOROKA_TANK]["label"], "kind": "soroka", "pumps": feeding,
            "cause": stops[feeding[0]][1], "fault": fault,
            "empty": max(stops[p][0] + dep.edges[p, SOROKA_TANK]["minutes"] for p in feeding),
            "criticality": nodes[HOSPITAL]["criticality"],
            "params": nodes[SOROKA_TANK]["ee_params"], "population": None,
        })
        sites[-1]["hospital_at"] = sites[-1]["empty"] + dep.edges[SOROKA_TANK, HOSPITAL]["minutes"]
    return sites


def find_checks(graph, marked):
    """Places a person must check: the map counts them as down, but the water may still be fine.
    marked = {node: minute} for the chlorine sensor, Soroka's tank and services hit directly."""
    nodes = {n["id"]: n for n in graph["nodes"]}
    _, dep = build_graphs(graph)
    checks = []
    for node, minute in marked.items():
        row = {"id": f"{node}_check", "name": f"{nodes[node]['label']} (check)", "kind": "check", "node": node,
               "pumps": [], "fault": minute, "empty": minute, "hospital_at": None, "cause": "marked",
               "criticality": nodes[node]["criticality"], "population": None, "tankers": None}
        if node == CHLORINE:
            row.update(cause="sensor_lost", empty=minute + dep.edges[CHLORINE, QUALITY]["minutes"],
                       advice="Send a person to take a water sample. If the sample is good, the water is fine",
                       why="The sensor is not reliable. This does not prove that the water is bad")
        elif node == SOROKA_TANK:
            tankers = count_tankers(nodes[node]["ee_params"]["demand_m3h"] * TANKER_HOURS)
            row.update(hospital_at=minute + dep.edges[SOROKA_TANK, HOSPITAL]["minutes"],
                       advice="Send a person to check the valve and read the real level. "
                              f"Prepare water tankers for the hospital: {tankers['m3']} m3 for {TANKER_HOURS} hours",
                       tankers={**tankers, "from": minute},
                       why="The map counts the tank as empty at once. The real level is not known")
        else:
            row.update(advice="Send a person to check the site",
                       hospital_at=minute if node == HOSPITAL else None,
                       why="A service was marked on the map, not equipment, so there is no pump to fix")
        checks.append(row)
    return checks


def find_soroka_risk(graph, stops):
    """Only one of Soroka's pumps still works: is it enough for Soroka and its neighborhood?"""
    nodes = {n["id"]: n for n in graph["nodes"]}
    _, dep = build_graphs(graph)
    feeding = list(dep.predecessors(SOROKA_TANK))
    working = [p for p in feeding if p not in stops]
    if len(working) != 1 or len(feeding) < 2:
        return None
    params = nodes[working[0]]["ee_params"]
    soroka = nodes[SOROKA_TANK]["ee_params"]["demand_m3h"]
    flow, local = params["flow_m3h"], params.get("demand_m3h", 0)
    if flow >= local + soroka:
        return None
    start = min(stops[p][0] for p in feeding if p in stops)
    half = local * HALF + soroka
    result = (f"half is enough: {half:.0f} m3/h" if half <= flow
              else f"half is not enough ({half:.0f} m3/h), reduce more")
    return {"from": start, "advice":
            f"Only {nodes[working[0]]['label']} feeds Soroka now: {flow} m3/h, but Soroka and its "
            f"neighborhood need {local + soroka} m3/h. Soroka first: reduce that neighborhood to half "
            f"from T+{start} ({result})"}


def priority(site):
    """Soroka, then places with a tank (there is time to save them), then the rest."""
    order = {"soroka": 0, "treatment": 1, "tank": 1, "direct": 2, "check": 3}
    is_soroka = site.get("hospital_at") is not None
    return 0 if is_soroka else order[site["kind"]], -site["criticality"], site["empty"]


# ------------------------------------------------------------ who goes where
def generator_options(params):
    """Units a generator could run: (name, power needed with motor start, startup minutes)."""
    units = [("main unit", params["power_kw"], params.get("startup_minutes", 0))]
    if params.get("backup_power_kw"):
        units.append(("backup unit", params["backup_power_kw"],
                      params.get("backup_startup_minutes", params.get("startup_minutes", 0))))
    return [(name, power * START_MARGIN, startup) for name, power, startup in units]


def make_job(pump, stops, nodes, state):
    """Try to send a technician or a generator to one pump. Returns (job or None, options)."""
    _, cause, call = stops[pump]    # call = first minute we can send help
    params = nodes[pump]["ee_params"]
    label = nodes[pump]["label"]
    options = []

    if cause in NO_POWER:
        for unit, needed, startup in generator_options(params):
            action = f"Generator to {label}, {unit}"
            if needed > GENERATOR_POWER:
                options.append({"action": action, "possible": False, "ready": None,
                                "reason": f"needs {needed:.0f} kW, generator gives {GENERATOR_POWER} kW"})
            elif state["generators"] == 0:
                options.append({"action": action, "possible": False, "ready": None,
                                "reason": f"needs {needed:.0f} kW, but no generator is left"})
            else:
                ready = call + GENERATOR_MINUTES + startup
                options.append({"action": action, "possible": True, "ready": ready,
                                "reason": f"needs {needed:.0f} kW of {GENERATOR_POWER} kW"})
                job = {"pump": pump, "action": action, "type": "generator", "unit": unit,
                       "leave": call, "duration": GENERATOR_MINUTES + startup, "ready": ready}
                return job, options
    elif cause in TECHNICIAN_JOBS:
        text, minutes = TECHNICIAN_JOBS[cause]
        startup = params.get("startup_minutes", 0)
        team = min(range(len(state["teams"])), key=lambda i: state["teams"][i])
        leave = max(state["teams"][team], call)    # a busy team leaves when it finishes
        job = {"pump": pump, "action": f"{text}: {label}", "type": "technician", "team": team + 1,
               "leave": leave, "duration": minutes + startup, "ready": leave + minutes + startup}
        options.append({"action": job["action"], "possible": True, "ready": job["ready"],
                        "reason": f"team {team + 1} leaves at T+{leave}"})
        return job, options
    else:
        options.append({"action": f"Send a person to check {label}", "possible": True,
                        "ready": None, "reason": "the cause is not clear"})
    return None, options


def assign_jobs(sites, stops, nodes, crews):
    """Give each place the best job that is still free, in order of priority."""
    state = {"generators": GENERATORS, "teams": [0] * max(1, crews)}
    jobs = {}    # pump -> job, a pump is fixed only once
    for site in sites:
        site["options"] = []
        done = [jobs[p] for p in site["pumps"] if p in jobs]
        if done:
            site["options"] = [{"action": done[0]["action"], "possible": True,
                                "ready": done[0]["ready"], "reason": "already sent"}]
        else:
            tries = []
            for pump in site["pumps"]:    # Soroka can be saved by either of its pumps
                job, options = make_job(pump, stops, nodes, state)
                site["options"] += options
                if job:
                    tries.append(job)
            if tries:
                job = min(tries, key=lambda j: j["ready"])
                jobs[job["pump"]] = job
                done = [job]
                if job["type"] == "generator":
                    state["generators"] -= 1
                else:
                    state["teams"][job["team"] - 1] = job["ready"]
        site["job"] = done[0] if done else None
        if done:    # explain the cause of the pump we fix
            site["cause"] = stops[done[0]["pump"]][1]
    return {"generators_used": GENERATORS - state["generators"], "generators": GENERATORS,
            "teams": len(state["teams"])}


# ------------------------------------------------------------ what each place does
def plan_reduction(fault, empty, ready):
    """Half demand: every minute of water lasts two minutes. When must it start?"""
    tank_time = empty - fault
    if ready is not None:
        hold = ready - fault + SAFETY                    # how long the tank must last
        start = 2 * tank_time - hold - VALVE_MINUTES     # the formula we explain
        if start >= 0:
            return {"start": fault + start, "closed": fault + start + VALVE_MINUTES,
                    "lasts_until": ready + SAFETY}
    closed = min(VALVE_MINUTES, tank_time)               # too late or no fix: start now
    return {"start": fault, "closed": fault + closed,
            "lasts_until": fault + closed + round((tank_time - closed) / HALF)}


def count_tankers(m3):
    return {"m3": round(m3), "count": math.ceil(m3 / TANKER_M3)}


def drinking_water(population):
    return count_tankers(population * LITERS_PER_PERSON / 1000 * TANKER_HOURS / 24)


def forecast(site, with_plan):
    """Tank volume at every minute of the scenario clock."""
    params, job, cut = site["params"], site["job"], site["reduction"]
    demand = params["demand_m3h"] / 60
    volume, volumes = get_usable_volume(params), []
    for minute in range(CHART_MINUTES + 1):
        volumes.append(round(volume, 1))
        working = minute < site["fault"] or (with_plan and job and minute >= job["ready"])
        flow_out = demand * HALF if with_plan and cut and minute >= cut["closed"] else demand
        if not working:    # while the pump works it replaces what people use
            volume = update_volume(volume, 0, flow_out)
    return volumes


def decide_check(site):
    why = [f"The map counts it as down at T+{site['empty']}", site["why"]]
    if site["hospital_at"] is not None:
        why.append(f"The map shows the hospital without water at T+{site['hospital_at']}")
    site.update(why=why, job=None, ready=None, margin=None, in_time=False, reduction=None, forecast=None,
                send_by=None, minutes_left=site["empty"] - site["fault"],
                options=[{"action": "Send a person to check", "possible": True, "ready": None,
                          "reason": "does not use a technician team"}])


def decide_site(site, manual):
    job, empty, kind = site["job"], site["empty"], site["kind"]
    ready = job["ready"] if job else None
    margin = empty - ready if job else None
    in_time = job is not None and margin >= SAFETY
    site.update(ready=ready, margin=margin, in_time=in_time, reduction=None, tankers=None,
                minutes_left=empty - site["fault"],
                send_by=empty - SAFETY - job["duration"] if job else None)

    start = {"treatment": "Treated water runs out", "direct": "No tank here: water stops"}
    why = [f"{start.get(kind, 'The tank is empty')} at T+{empty} "
           f"({site['minutes_left']} min after the fault)"]
    why += [f"Rejected: {o['action']} ({o['reason']})" for o in site["options"] if not o["possible"]]
    if job:
        why.append(f"{job['action']}: leaves T+{job['leave']}, ready T+{ready}")
        why.append(f"Ready {margin} min before the water runs out" if margin >= 0
                   else f"Ready {-margin} min after the water runs out")
    else:
        why.append("No fix is available now")
    if site["cause"] in NO_POWER and any(p in manual for p in site["pumps"]):
        why.append("The controller is hacked or isolated too: start the pump in manual mode")

    parts = [job["action"]] if job else []
    if kind == "soroka":
        why.insert(1, f"The hospital itself: T+{site['hospital_at']}, after the water in the pipes")
        if job and job["type"] == "generator":
            late = site["send_by"] < site["fault"]
            parts.append("Send now" if late else f"Send now, not later than T+{site['send_by']}")
            parts.append("If the power returns before it is connected, cancel it")
            if not late:
                why.append(f"Leaving after T+{site['send_by']} leaves less than {SAFETY} min of safety")
        if not in_time:
            until = ready + SAFETY if job else empty + TANKER_HOURS * 60
            missing = (until - empty) / 60 * site["params"]["demand_m3h"]
            site["tankers"] = {**count_tankers(missing), "from": empty}
            parts.append(f"Water tankers to the hospital before T+{empty}: {site['tankers']['m3']} m3")
        if job:
            why.append("When the pump is back: Soroka first, the neighborhood of that pump gets half")
    elif kind == "tank" and not in_time:
        cut = site["reduction"] = plan_reduction(site["fault"], empty, ready)
        now = cut["start"] == site["fault"]
        parts.append("Reduce local demand to half " + ("NOW" if now else f"from T+{cut['start']}"))
        why.append(f"Closing the valves takes {VALVE_MINUTES} min. "
                   f"With half demand the water lasts until T+{cut['lasts_until']}")
        if job is None or cut["lasts_until"] < ready:
            site["tankers"] = {**drinking_water(site["population"]), "from": cut["lasts_until"]}
            parts.append(f"Water tankers from T+{cut['lasts_until']}")
    elif kind == "direct":
        site["tankers"] = {**drinking_water(site["population"]), "from": empty}
        parts.append(f"Water tankers from T+{empty}: {site['tankers']['count']} for {TANKER_HOURS} hours")
        if margin is None or margin < 0:
            why.append("Nobody can fix it before the water stops")
    elif kind == "treatment":
        if not in_time:
            parts.append(f"Warn residents: water quality is not guaranteed from T+{empty}")
        if job and job.get("unit") == "backup unit":
            why.append(f"The backup unit gives {site['params'].get('backup_flow_m3h', '?')} "
                       f"of {site['params']['demand_m3h']} m3/h")
        why.append("Not verified: we do not know if all the city water passes here")

    if site["cause"] == "isolated":
        parts.insert(0, f"First, if it is safe, reconnect the controller ({RECONNECT_MINUTES} min)")
        why.append("It was isolated on purpose. The plan does not count on reconnecting, because it may not be safe")
    if site["cause"] == "unknown":
        parts.insert(0, "Send a person to check the site")
    site["advice"] = ". ".join(p.rstrip(".") for p in parts)
    site["why"] = why
    site["forecast"] = None
    if kind in ("soroka", "tank"):
        site["forecast"] = {"do_nothing": forecast(site, False), "with_plan": forecast(site, True)}
    return site


def add_log_times(sites):
    """log_at = the minute the Event Log shows for the same place.
    It can be earlier than ours when a person must check the place (see find_checks)."""
    def place(site):
        node = site.get("node", site["id"])
        return QUALITY if node == CHLORINE else node
    for site in sites:
        if place(site) == HOSPITAL:    # the hospital can also dry because of its tank
            site["log_at"] = min(s["hospital_at"] for s in sites if s.get("hospital_at") is not None)
        else:
            site["log_at"] = min(s["empty"] for s in sites if place(s) == place(site))


def make_plan(graph, stops, crews=2, manual=(), marked=None):
    nodes = {n["id"]: n for n in graph["nodes"]}
    broken = sorted(find_sites(graph, stops), key=priority)
    resources = assign_jobs(broken, stops, nodes, crews)
    for site in broken:
        decide_site(site, manual)
        del site["params"]
    checks = find_checks(graph, marked or {})
    for site in checks:
        decide_check(site)
    sites = sorted(broken + checks, key=priority)
    add_log_times(sites)
    for rank, site in enumerate(sites, start=1):
        site["priority"] = rank
    return {"sites": sites, "resources": resources, "soroka_risk": find_soroka_risk(graph, stops)}
