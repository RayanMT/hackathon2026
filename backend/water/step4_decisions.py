# Step 4: who do we help first, with what, and until when?
# All numbers here are example values agreed by the team.
# All times are on the scenario clock (T+minutes).
import math

from simulation import (
    CHLORINE_MANUAL_MINUTES, MANUAL_BYPASS_LINKS, RECONNECT_MINUTES, build_graphs,
)
from simulation import VALVE_MINUTES as PIPE_MINUTES    # the team's manual pipes: crew + opening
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
GRID_REPAIR_MINUTES = 240  # power company fixes the grid, from the moment the pump lost power
TANKER_ARRIVAL_MINUTES = 60  # from ordering tankers until they arrive in a neighborhood
# Soroka keeps spare tankers at the hospital: they start at once (example)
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

# Non-digital help on the team's map (simulation.py). Names = the buttons on the Be'er Sheva Map.
MANUAL_NAMES = {
    "valve_south_to_north": "Manual Pipe: South -> North",
    "valve_north_to_south": "Manual Pipe: North -> South",
    "manual_chlorination": "Manual Chlorination / Mekorot",
}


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
                              f"Use the hospital's spare tankers: {tankers['m3']} m3 for {TANKER_HOURS} hours",
                       tankers={**tankers, "from": minute, "order_by": minute, "spare": True, "gap": 0},
                       why="The map counts the tank as empty at once. The real level is not known")
        else:
            row.update(advice="Send a person to check the site",
                       hospital_at=minute if node == HOSPITAL else None,
                       why="A service was marked on the map, not equipment, so there is no pump to fix")
        checks.append(row)
    return checks


def find_tank_attack(graph, marked):
    """Soroka's tank itself was attacked. The team's map counts it as empty at once, but the water
    is still in the tank: a hacked controller can close the outlet valve, it cannot take the water away.
    A technician opens the valve by hand (the attacker cannot close a hand wheel).
    Until then the hospital uses its spare tankers (they wait at the hospital, example)."""
    if SOROKA_TANK not in marked:
        return None
    nodes = {n["id"]: n for n in graph["nodes"]}
    _, dep = build_graphs(graph)
    minute = marked[SOROKA_TANK]
    return {"id": f"{SOROKA_TANK}_attack", "node": SOROKA_TANK, "name": f"{nodes[SOROKA_TANK]['label']} (hacked)",
            "kind": "tank_attack", "pumps": [], "fault": minute, "empty": minute, "cause": "tank_hacked",
            "hospital_at": minute + dep.edges[SOROKA_TANK, HOSPITAL]["minutes"],
            "criticality": nodes[HOSPITAL]["criticality"], "params": nodes[SOROKA_TANK]["ee_params"],
            "population": None}


def decide_tank_attack(site):
    job, dry = site["job"], site["hospital_at"]
    ready = job["ready"]
    site.update(ready=ready, margin=dry - ready, in_time=dry - ready >= SAFETY, reduction=None, tankers=None,
                minutes_left=dry - site["fault"], send_by=None, forecast=None)
    parts = [f"{job['action']}, ready T+{ready}"]
    why = [f"The map counts the tank as empty at T+{site['empty']}. The hospital has water in its pipes until T+{dry}",
           "The water is still in the tank: a hacked controller can close the valve, not take the water away",
           "A valve can be opened by hand, and the attacker cannot close a hand wheel",
           f"Team {job['team']} leaves T+{job['leave']}, the valve is open at T+{ready}"]
    if not site["in_time"]:
        need = count_tankers((ready + SAFETY - dry) / 60 * site["params"]["demand_m3h"])
        site["tankers"] = tankers_for(site, need, dry, spare=True)
        parts.append(f"Use the hospital's spare tankers from T+{dry}: {need['m3']} m3")
        why.append("Spare tankers wait at the hospital, so they start at once (example)")
    site["advice"] = ". ".join(parts)
    site["why"] = why
    return site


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


def grid_job(pump, call, params, label):
    """The power company repairs the grid. We do not control it; it is the last fallback."""
    minutes = GRID_REPAIR_MINUTES + params.get("startup_minutes", 0)
    return {"pump": pump, "action": f"Power company repairs the grid ({label})", "type": "grid",
            "leave": call, "duration": minutes, "ready": call + minutes}


def make_job(pump, stops, nodes, state):
    """Try to send a technician or a generator to one pump. Returns (job or None, options)."""
    _, cause, call = stops[pump]    # call = first minute we can send help
    params = nodes[pump]["ee_params"]
    label = nodes[pump]["label"]
    options = []

    if cause in NO_POWER:
        generator = None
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
                generator = {"pump": pump, "action": action, "type": "generator", "unit": unit,
                             "leave": call, "duration": GENERATOR_MINUTES + startup, "ready": ready}
                break
        grid = grid_job(pump, call, params, label)
        options.append({"action": grid["action"], "possible": True, "ready": grid["ready"],
                        "reason": f"example: power back {GRID_REPAIR_MINUTES} min after the outage; "
                                  "no team or generator needed, but we cannot speed it up"})
        return (generator if generator and generator["ready"] <= grid["ready"] else grid), options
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


def manual_options(site, stops, nodes, healthy, chlorine_at, can_save=None):
    """Non-digital help: a pipe from a neighbor, or chlorine by hand. Same rules as simulate():
    the neighbor's pump works, it has water for both areas at half demand, and the help is ready
    before the water runs out. No technician team is needed. Returns [(option, job or None)].
    can_save(valve, service) asks the team's simulate() itself, so we never suggest what the map rejects."""
    if site["kind"] == "soroka" or len(site["pumps"]) != 1:
        return []
    pump = site["pumps"][0]
    fault = stops[pump][0]
    out = []
    candidates = []
    if site["kind"] == "treatment":
        start = fault if chlorine_at is None else min(fault, chlorine_at)
        candidates.append(("manual_chlorination", None, start, CHLORINE_MANUAL_MINUTES))
    for valve, links in MANUAL_BYPASS_LINKS.items():
        for donor, _, target, service in links:
            if target == pump and service == site["id"]:
                candidates.append((valve, donor, fault, PIPE_MINUTES))

    for valve, donor, start, minutes in candidates:
        name, ready, reason = MANUAL_NAMES[valve], start + minutes, None
        action = f"Open {name}: water from {nodes[donor]['label']}" if donor else f"Start {name}"
        if donor:
            give, mine = nodes[donor]["ee_params"], nodes[pump]["ee_params"]
            need = (give.get("demand_m3h", 0) + mine.get("demand_m3h", 0)) * HALF
            if donor not in healthy:
                reason = "the neighbor's pump is down too"
            elif need > give["flow_m3h"]:
                reason = f"needs {need:.0f} m3/h, the neighbor gives {give['flow_m3h']}"
        if reason is None and ready > site["empty"]:
            reason = f"ready T+{ready}, after the water runs out"
        if reason is None and can_save is not None and not can_save(valve, site["id"]):
            reason = "the map says it would not save this place (the place or the neighbor fails another way)"
        if reason:
            out.append(({"action": action, "possible": False, "ready": None, "reason": reason}, None))
            continue
        note = (f"both areas on half demand: {need:.0f} of {give['flow_m3h']} m3/h" if donor
                else "analog dosing, no power or network needed")
        out.append(({"action": action, "possible": True, "ready": ready,
                     "reason": f"button on the Be'er Sheva Map; {note}"},
                    {"pump": pump, "action": action, "type": "manual", "manual": valve, "donor": donor,
                     "leave": start, "duration": minutes, "ready": ready}))
    return out


def assign_jobs(sites, stops, nodes, crews, healthy=None, chlorine_at=None, can_save=None,
                generators=GENERATORS, pressed=None):
    """Give each place the best job that is still free, in order of priority.
    Manual help (pipe, chlorination) comes first: it is fast and needs no team or generator."""
    state = {"generators": generators, "teams": [0] * max(1, crews)}
    if healthy is None:    # prepared scenarios: every pump that did not stop works
        healthy = {n for n in nodes if n not in stops}
    jobs = {}    # pump -> job, a pump is fixed only once
    for site in sites:
        site["options"] = []
        if site["kind"] == "tank_attack":    # a technician opens Soroka's tank valve by hand
            team = min(range(len(state["teams"])), key=lambda i: state["teams"][i])
            leave = max(state["teams"][team], site["fault"])
            site["job"] = {"pump": SOROKA_TANK, "action": "Technician opens Soroka's tank outlet valve by hand",
                           "type": "technician", "team": team + 1, "leave": leave,
                           "duration": TECHNICIAN_MINUTES, "ready": leave + TECHNICIAN_MINUTES}
            state["teams"][team] = site["job"]["ready"]
            site["options"] = [{"action": site["job"]["action"], "possible": True, "ready": site["job"]["ready"],
                                "reason": f"team {team + 1} leaves at T+{leave}"}]
            continue
        done = [jobs[p] for p in site["pumps"] if p in jobs]
        if site.get("map_safe"):    # the operator already opened it on the map
            job = dict(site["map_safe"])
            site["options"] = [{"action": job["action"], "possible": True, "ready": job["ready"],
                                "reason": "already open on the map"}]
            done = [job]
        elif not done:
            manual = manual_options(site, stops, nodes, healthy, chlorine_at, can_save)
            site["options"] = [option for option, _ in manual]
            ready_jobs = [job for _, job in manual if job]
            if ready_jobs:
                job = min(ready_jobs, key=lambda j: j["ready"])
                if job["manual"] in (pressed or {}):    # pressed, but the map did not save it: pressed too late
                    at = pressed[job["manual"]]
                    at = job["leave"] if at is None else max(job["leave"], at)
                    job = {**job, "late_press": at, "pressed_at": at, "leave": at, "ready": at + job["duration"]}
                jobs[job["pump"]] = job
                done = [job]
                pump = site["pumps"][0]
                if stops[pump][1] in NO_POWER:    # if nobody presses it, the grid still comes back later
                    site["fallback"] = grid_job(pump, stops[pump][2], nodes[pump]["ee_params"], nodes[pump]["label"])
                    site["options"].append({"action": site["fallback"]["action"], "possible": True,
                                            "ready": site["fallback"]["ready"],
                                            "reason": "if the manual help is not used"})
        if done and not site["options"]:
            site["options"] = [{"action": done[0]["action"], "possible": True,
                                "ready": done[0]["ready"], "reason": "already sent"}]
        elif not done:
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
                elif job["type"] == "technician":
                    state["teams"][job["team"] - 1] = job["ready"]
        site["job"] = done[0] if done else None
        if done:    # explain the cause of the pump we fix
            site["cause"] = stops[done[0]["pump"]][1]
    return {"generators_used": generators - state["generators"], "generators": generators,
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


def tankers_for(site, amount, needed_from, spare=False):
    """Tankers with the time it takes to bring them. Ordered at the fault at the earliest.
    Soroka keeps spare tankers at the hospital, so they start at once (example).
    gap = minutes with no water at all, between the tap going dry and the tankers arriving."""
    if spare:
        return {**amount, "from": needed_from, "order_by": needed_from, "spare": True, "gap": 0}
    arrive = max(needed_from, site["fault"] + TANKER_ARRIVAL_MINUTES)
    return {**amount, "from": arrive, "order_by": max(site["fault"], needed_from - TANKER_ARRIVAL_MINUTES),
            "spare": False, "gap": arrive - needed_from}


def tanker_words(site, why):
    """One line for the advice, and the gap (if any) for the Why list."""
    t = site["tankers"]
    if t["gap"] > 0:
        why.append(f"Tankers need {TANKER_ARRIVAL_MINUTES} min to arrive: no water at all "
                   f"from T+{t['from'] - t['gap']} to T+{t['from']}")
    if t["order_by"] <= site["fault"]:
        return f"Order {t['count']} water tankers now (arrive T+{t['from']})"
    return f"Order {t['count']} water tankers by T+{t['order_by']} (arrive T+{t['from']})"


def add_tankers(site, job, dry_at, parts, why):
    """Tankers only if they arrive before the fix. If the fix comes first they would not help:
    say how long the place has no water, and that nothing can bridge it."""
    t = tankers_for(site, drinking_water(site["population"]), dry_at)
    if job and t["from"] >= job["ready"]:
        if job["ready"] > dry_at:
            parts.append(f"No water at all from T+{dry_at} to T+{job['ready']} "
                         f"({job['ready'] - dry_at} min): nothing can bridge it")
        why.append(f"Tankers need {TANKER_ARRIVAL_MINUTES} min: they would arrive T+{t['from']}, "
                   f"after the fix (T+{job['ready']}), so they are not ordered")
        return
    site["tankers"] = t
    parts.append(tanker_words(site, why))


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


def late_gap(site, job, late, parts, why):
    """Pressed late: the place has no water (or unsafe water) from the minute it ran out until the
    help is ready. What can still be done FROM THE PRESS MINUTE? If nothing: say so."""
    start, end = site["empty"], job["ready"]
    grid = site.get("fallback")    # after a power outage the grid may come back before the late help
    by_grid = grid is not None and grid["ready"] < end
    if by_grid:
        end = site["ready"] = grid["ready"]
    unsafe = site["kind"] == "treatment"
    gap = {"from": start, "to": end, "minutes": end - start, "by_grid": by_grid,
           "what": "water quality not guaranteed" if unsafe else "no water", "help": []}
    if by_grid:
        parts.append(f"The grid is back first, at T+{end}")
    parts.append(f"{gap['what'].capitalize()} from T+{start} to T+{end} ({gap['minutes']} min)")
    if not unsafe:
        # half demand: only while the tank still has water, and the valves take time to close
        closed = late + VALVE_MINUTES
        if site["kind"] == "tank" and closed < start:
            lasts = closed + round((start - closed) / HALF)
            site["reduction"] = {"start": late, "closed": closed, "lasts_until": lasts}
            gap["help"].append(f"Reduce local demand to half NOW: the water lasts until T+{lasts}")
        else:
            why.append(f"Half demand does not help: closing the valves takes {VALVE_MINUTES} min "
                       + ("and there is no tank here" if site["kind"] == "direct" else "and the tank is empty by then"))
        # tankers ordered at the press minute
        arrive = max(start, late + TANKER_ARRIVAL_MINUTES)
        if arrive < end:
            amount = drinking_water(site["population"])
            site["tankers"] = {**amount, "from": arrive, "order_by": late, "spare": False, "gap": arrive - start}
            gap["help"].append(f"Order {amount['count']} water tankers now (arrive T+{arrive})")
        else:
            why.append(f"Tankers need {TANKER_ARRIVAL_MINUTES} min: ordered now they arrive "
                       f"T+{late + TANKER_ARRIVAL_MINUTES}, after the water is back")
    if gap["help"]:
        parts += gap["help"]
    else:
        parts.append("Nothing can save it now: we did not react in time")
        if unsafe:    # cannot be saved, but people can be protected
            parts.append(f"Warn residents to boil water until T+{end}")
    site["late_gap"] = gap


def decide_manual(site, job, why, parts):
    """Advice when a manual pipe or manual chlorination saves the place."""
    open_now = site.get("map_safe") is not None
    late = job.get("late_press")    # pressed, but after the last good minute
    pipe = job["donor"] is not None
    press_by = site["empty"] - job["duration"]
    if open_now:
        parts[0] = f"{MANUAL_NAMES[job['manual']]} pressed T+{job['pressed_at']}: ready T+{job['ready']}"
        why.append(f"Pressed T+{job['pressed_at']}, the crew needs {job['duration']} min. "
                   "The map counts this place as safe because of it")
    elif late is not None:
        parts[0] = f"{MANUAL_NAMES[job['manual']]} pressed late (T+{late}): ready T+{job['ready']}"
        why.append(f"It had to be pressed by T+{press_by}. Pressed late, it cannot stop the outage, "
                   "it only brings the water back later")
        late_gap(site, job, late, parts, why)
    else:
        parts[0] += f", ready T+{job['ready']}"
        why.append(f"Press it by T+{press_by}, so it is ready before the water runs out")
    if site.get("fallback") and not open_now:
        why.append(f"Without it, the water comes back only with the grid at T+{site['fallback']['ready']}")
    if pipe:
        parts.append("Both areas go to half demand")
        why.append("The pipe is not digital, so the attacker cannot close it")
    else:
        parts.append("Take water samples to confirm")
    parts.append("Repair the pump later" if pipe else "Repair the treatment plant later")
    if site["kind"] in ("direct", "tank") and site["margin"] < SAFETY and not open_now and pipe and late is None:
        site["tankers"] = tankers_for(site, drinking_water(site["population"]), site["empty"])
        parts.append("Backup: " + tanker_words(site, why))
        if late is None:
            why.append(f"The pipe is ready only {site['margin']} min before the water stops")


def decide_site(site, manual):
    if site["kind"] == "tank_attack":
        return decide_tank_attack(site)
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
    if site["cause"] in NO_POWER and any(p in manual for p in site["pumps"]) and not (job and job["type"] == "manual"):
        why.append("The controller is hacked or isolated too: start the pump in manual mode")

    parts = [job["action"]] if job else []
    if job and job["type"] == "manual":
        decide_manual(site, job, why, parts)
    elif kind == "soroka":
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
            site["tankers"] = tankers_for(site, count_tankers(missing), empty, spare=True)
            parts.append(f"Use the hospital's spare tankers from T+{empty}: {site['tankers']['m3']} m3")
        if job:
            why.append("When the pump is back: Soroka first, the neighborhood of that pump gets half")
    elif kind == "tank" and not in_time:
        cut = site["reduction"] = plan_reduction(site["fault"], empty, ready)
        now = cut["start"] == site["fault"]
        parts.append("Reduce local demand to half " + ("NOW" if now else f"from T+{cut['start']}"))
        why.append(f"Closing the valves takes {VALVE_MINUTES} min. "
                   f"With half demand the water lasts until T+{cut['lasts_until']}")
        if job is None or cut["lasts_until"] < ready + SAFETY:
            add_tankers(site, job, cut["lasts_until"], parts, why)
    elif kind == "direct":
        add_tankers(site, job, empty, parts, why)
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
    safe = {place(s) for s in sites if s.get("map_safe") is not None}
    for site in sites:
        if place(site) in safe:        # a manual pipe or chlorination is open: no failure on the map,
            marked = [s["empty"] for s in sites    # unless the place itself was marked on the map
                      if s["kind"] == "check" and s.get("node") == place(site)]
            site["log_at"] = min(marked) if marked else None
        elif place(site) == HOSPITAL:    # the hospital can also dry because of its tank
            site["log_at"] = min(s["hospital_at"] for s in sites if s.get("hospital_at") is not None)
        else:
            site["log_at"] = min(s["empty"] for s in sites if place(s) == place(site))


def make_actions(sites):
    """What to do, with the last minute to start it. Overview counts down to these.
    Order: the most important place first (same priority as the table), then the earliest."""
    actions, sent = [], set()
    def add(site, text, by):
        actions.append({"place": site["name"], "text": text, "by": by, "priority": site["priority"]})
    for s in sites:
        job = s.get("job")
        if s["kind"] == "check":
            add(s, f"Send a person to check: {s['name'].replace(' (check)', '')}", s["fault"])
        elif job and job["type"] == "manual" and s.get("map_safe") is None and job.get("late_press") is None:
            add(s, f"Press '{MANUAL_NAMES[job['manual']]}' on the map", s["empty"] - job["duration"])
            actions[-1]["manual"] = job["manual"]    # the card can open it with one click
        elif job and job["type"] not in ("manual", "grid") and job["pump"] not in sent:    # one line per team / generator
            sent.add(job["pump"])
            if s["kind"] == "soroka":
                who = "generator" if job["type"] == "generator" else "technician"
                add(s, f"Send a {who} for Soroka's tank", max(s["fault"], s["send_by"]))
            else:
                add(s, job["action"], job["leave"])
        if s["reduction"]:
            add(s, f"Half demand in {s['name']}", s["reduction"]["start"])
        if s["tankers"]:
            t = s["tankers"]
            if t["spare"]:    # waiting at the hospital: use them when the water stops
                add(s, f"Use the hospital's spare tankers: {t['m3']} m3", t["from"])
            else:             # they take time to arrive: the deadline is when to ORDER them
                add(s, f"Order {t['count']} water tankers for {s['name']} (arrive T+{t['from']})", t["order_by"])
        if s["kind"] == "treatment" and not s["in_time"] and not (job and job["type"] == "manual"):
            add(s, "Warn residents: water quality", s["empty"])
        if s["kind"] == "treatment" and s.get("late_gap"):    # chlorination pressed late: protect people
            add(s, f"Warn residents to boil water until T+{s['late_gap']['to']}", s["late_gap"]["from"])
    first = {}    # one button can help two places: keep the line with the earliest deadline
    for a in sorted(actions, key=lambda a: (a["by"], a["priority"])):
        first.setdefault(a["text"], a)
    return sorted(first.values(), key=lambda a: (a["priority"], a["by"]))


def water_back(sites, marked):
    """When the water comes back on the map: the fix of our plan is ready (technician, generator,
    or the grid). A manual pipe is drawn by the team's map itself once it is pressed; if it is not
    pressed, the grid fallback still brings the water back. A check is not a fix, and a place that
    was marked directly on the map stays as the map shows it."""
    back = {}
    def add(node, at, by):
        if node in marked or at > CHART_MINUTES:
            return
        if node not in back or at < back[node]["at"]:
            back[node] = {"node": node, "at": at, "by": by}
    for s in sites:
        job = s.get("job")
        if job and job["type"] == "manual" and not s.get("map_safe"):
            # not open on the map: water comes back when it is pressed (late) or with the grid
            ways = [j for j in (job if job.get("late_press") is not None else None, s.get("fallback")) if j]
            job = min(ways, key=lambda j: j["ready"]) if ways else None
        if s["kind"] == "check" or not job or (job["type"] == "manual" and job.get("late_press") is None):
            continue
        if s["kind"] == "treatment" and CHLORINE in marked and job["type"] != "manual":
            continue    # a repaired plant still needs the sensor; manual chlorination does not (same as the map)
        if s["kind"] == "tank_attack":    # handled below: the valve must be open AND the tank must have water
            continue
        add(s["id"], job["ready"], job["action"])
        if s["kind"] == "soroka":
            add(HOSPITAL, job["ready"], job["action"])

    tank = next((s for s in sites if s["kind"] == "tank_attack"), None)
    if tank:
        # the hacked tank gives water again when its valve is opened by hand. If both of Soroka's
        # pumps also stopped, the tank still has water until it runs dry; only if their fix is late
        # does the hospital wait for the pumps too.
        pumps = next((s for s in sites if s["kind"] == "soroka"), None)
        at = tank["job"]["ready"]
        if pumps and not pumps["in_time"]:
            at = max(at, pumps["ready"] if pumps["ready"] is not None else CHART_MINUTES + 1)
        if at <= CHART_MINUTES:
            for node in (SOROKA_TANK, HOSPITAL):
                if node == HOSPITAL and HOSPITAL in marked:    # the hospital service itself was marked
                    continue
                back[node] = {"node": node, "at": at, "by": tank["job"]["action"]}
    return sorted(back.values(), key=lambda b: b["at"])


def press_log(sites, pressed):
    """When each manual pipe / chlorination was pressed, and what it did: for the Event Log
    and the timeline. A press that helps nobody says why (e.g. the neighbor's pump is down too)."""
    out = []
    for valve, at in (pressed or {}).items():
        name = MANUAL_NAMES[valve]
        places = [s for s in sites if (s.get("job") or {}).get("manual") == valve
                  and (s.get("map_safe") or s["job"].get("late_press") is not None)]
        no = [o["reason"] for s in sites for o in s.get("options", [])
              if name in o["action"] and not o["possible"]]
        out.append({"valve": valve, "name": name, "at": at if at is not None else 0,
                    "places": [{"node": s["id"], "ready": s["job"]["ready"], "saved": bool(s.get("map_safe")),
                                "gap": s.get("late_gap")} for s in places],
                    "reason": None if places else (no[0] if no else "no place needs it now")})
    return sorted(out, key=lambda p: p["at"])


def make_plan(graph, stops, crews=2, manual=(), marked=None, healthy=None, chlorine_at=None, saved=None,
              can_save=None, generators=GENERATORS, pressed=None):
    """saved = {service: what the team's simulate() opened} (manual pipes / chlorination on the map).
    pressed = {bypass: minute it was pressed} for the ones that are on (None = in time)."""
    nodes = {n["id"]: n for n in graph["nodes"]}
    marked = marked or {}
    broken = find_sites(graph, stops)
    tank = find_tank_attack(graph, marked)    # Soroka's tank itself was attacked: it gets a technician
    if tank:
        broken.append(tank)
    broken.sort(key=priority)
    for site in broken:
        info = (saved or {}).get(site["id"])
        if info and site["kind"] != "soroka":
            donor = info["donor_pump"] if info["bypass"] in MANUAL_BYPASS_LINKS else None
            at = (pressed or {}).get(info["bypass"])    # the minute it was pressed (the crew starts then)
            leave = info["fault_at"] if at is None else max(info["fault_at"], at)
            site["map_safe"] = {"pump": site["pumps"][0], "action": f"{MANUAL_NAMES[info['bypass']]} is open",
                                "type": "manual", "manual": info["bypass"], "donor": donor,
                                "leave": leave, "duration": info["ready_at"] - leave,
                                "ready": info["ready_at"], "pressed_at": leave if at is None else at}
    resources = assign_jobs(broken, stops, nodes, crews, healthy, chlorine_at, can_save, generators, pressed)
    for site in broken:
        decide_site(site, manual)
        del site["params"]
    checks = find_checks(graph, {n: m for n, m in marked.items() if n != SOROKA_TANK})
    for site in checks:
        decide_check(site)
        if site["node"] == CHLORINE and QUALITY in (saved or {}):
            site["map_safe"] = saved[QUALITY]
            site["advice"] = "Manual chlorination is on. Send a person to take a water sample"
    sites = sorted(broken + checks, key=priority)
    add_log_times(sites)
    for rank, site in enumerate(sites, start=1):
        site["priority"] = rank
    return {"sites": sites, "resources": resources, "soroka_risk": find_soroka_risk(graph, stops),
            "actions": make_actions(sites), "restored": water_back(sites, marked),
            "presses": press_log(sites, pressed)}
