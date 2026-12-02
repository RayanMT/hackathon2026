"""The "brain": what happens over time when some nodes are attacked
and some are isolated, and how fast we can bring everything back.

Model:
1. ATTACK  - compromise spreads from attacked nodes along network links
             (lateral movement). Isolated nodes block it.
2. IMPACT  - a node is DOWN if it is compromised, isolated, or loses its
             dependencies (normal node: any dependency down;
             redundant node: all dependencies down).
             Sites with `has_tank=True` provide an on-site reservoir buffer.
3. RESTORE - repair crews fix compromised/isolated nodes one by one,
             in the best order (most important services first, but a
             node can't come back before the things it depends on).
Every step has a delay in minutes, so we get timelines.

============================================================================
EE_TEAM_HANDOFF (READ `backend/ELECTRICAL_TEAM_HANDOFF.md` FOR FULL GUIDE):
To plug in Electrical & Hydraulic Engineering calculations, ONLY edit:
  1. `ee_params` dicts inside `backend/seed.json` (data layer)
  2. `tank_buffer_minutes()` below (delay when pump/power/tank fails)
  3. `repair_duration_minutes()` below (optional startup/re-pressurization time)
Do NOT rename node IDs or change the return schema of `simulate()`.
============================================================================
"""
import math
import networkx as nx

INF = math.inf

# How long it takes one crew to fix a node, by type (minutes)
REPAIR_MINUTES = {
    "it": 20, "network": 15, "ot": 30, "iot": 10, "power": 45, "physical": 30,
}
RECONNECT_MINUTES = 5  # isolated (not hacked) nodes just need reconnecting


# === EE_TEAM_HOOK_1: HYDRAULIC & POWER AUTONOMY CALCULATION ===
def tank_buffer_minutes(source_node: dict, target_node: dict, default_minutes: int) -> int:
    """Compute delay (in minutes) from when `source_node` fails until `target_node` fails.

    Where Electrical/Hydraulic Engineering team plugs in their physics formulas:
    - `source_node["ee_params"]` contains all custom EE fields from `backend/seed.json`
      (e.g. `power_kw`, `flow_m3h`, `capacity_m3`, `level_pct`, `demand_m3h`, `ups_minutes`).
    - Target sites with on-site reservoirs (`has_tank == True`):
        * `plc_pump_ramot`  -> `water_ramot`   (27,502 residents)
        * `plc_pump_nw`     -> `water_nw`      (32,417 residents)
        * `plc_pump_sw`     -> `water_sw`      (49,648 residents)
        * `plc_treatment`   -> `water_quality` (201,176 residents)
    - Power grid hook:
        * `source_node["id"] == "power_substation"` -> `target_node["ee_params"].get("ups_minutes")`
    """
    ee = source_node.get("ee_params") or {}
    target_ee = target_node.get("ee_params") or {}

    # 1) Power outage -> if target site has a local UPS/generator backup, add UPS autonomy
    if source_node.get("type") == "power" and target_ee.get("ups_minutes"):
        return max(default_minutes, int(target_ee["ups_minutes"]))

    # 2) On-site water tank -> compute drain time if EE team populated capacity_m3 & demand_m3h
    if source_node.get("has_tank") and target_node.get("type") == "service":
        cap = ee.get("capacity_m3")
        level = ee.get("level_pct")
        demand = ee.get("demand_m3h")
        if cap and level and demand and demand > 0:
            usable_m3 = float(cap) * (float(level) / 100.0)
            return max(1, round((usable_m3 / float(demand)) * 60.0))
        tank_min = int(source_node.get("tank_minutes") or 0)
        if tank_min > 0:
            return tank_min

    # 3) Soroka tank: time comes from its own level, not from the fixed 120 in seed.json.
    #    Do not add has_tank to water_tank: rule 2 would count the same water twice.
    if target_node.get("id") == "water_tank":
        cap, level, demand = (target_ee.get(k) for k in ("capacity_m3", "level_pct", "demand_m3h"))
        if cap and level and demand:
            return max(1, round(float(cap) * float(level) / 100.0 / float(demand) * 60.0))

    return default_minutes


# === EE_TEAM_HOOK_2: PHYSICAL STARTUP / RE-PRESSURIZATION TIME ===
def repair_duration_minutes(node: dict, state: str) -> int:
    """Repair / reconnection time including optional physical pump startup time from `ee_params`."""
    base = RECONNECT_MINUTES if state == "isolated" else REPAIR_MINUTES.get(node["type"], 20)
    startup = int((node.get("ee_params") or {}).get("startup_minutes") or 0)
    return base + startup


def build_graphs(graph):
    net = nx.Graph()
    dep = nx.DiGraph()  # edge depends_on -> node (failure flows this way)
    nodes_by_id = {n["id"]: n for n in graph["nodes"]}
    for n in graph["nodes"]:
        net.add_node(n["id"])
        dep.add_node(n["id"])
    for l in graph["network_links"]:
        net.add_edge(l["a"], l["b"], minutes=l["minutes"])
    for d in graph["dependencies"]:
        src = nodes_by_id.get(d["depends_on"], {})
        dst = nodes_by_id.get(d["node"], {})
        delay = tank_buffer_minutes(src, dst, d["minutes"])
        dep.add_edge(d["depends_on"], d["node"], minutes=delay)
    return net, dep


def combine(times, redundant):
    """Redundant node needs only one dependency; normal node needs all."""
    return max(times) if redundant else min(times)


# Air-gapped mechanical/manual field bypasses (non-digital, immune to cyber attack!)
# Constants aligned directly with Electrical Engineering team (`backend/water/step4_decisions.py`):
VALVE_MINUTES = 15        # field crew travel + manual valve opening + 50% throttle
CHLORINE_MANUAL_MINUTES = 45  # technician travel + analog/Mekorot manual chlorination
HALF_DEMAND = 0.5         # 50% emergency water conservation regime

# Realistic 1-to-1 cross-zone tie-in pipes verified against EE `flow_m3h` vs `0.5 * demand_m3h`:
# Format: (donor_pump, donor_service, target_pump, target_service)
MANUAL_BYPASS_LINKS = {
    "valve_south_to_north": [
        # Center (460 m3/h): own 50% (230) + Ramot 50% (160) = 390 <= 460 m3/h
        ("plc_pump_center", "water_center", "plc_pump_ramot", "water_ramot"),
        # SW (580 m3/h): own 50% (275) + NW Ashan 50% (190) = 465 <= 580 m3/h
        ("plc_pump_sw", "water_sw", "plc_pump_nw", "water_nw"),
    ],
    "valve_north_to_south": [
        # Dalet-Vav (480 m3/h): own 50% (242) + Center 50% (230) = 472 <= 480 m3/h
        ("plc_pump_dv", "water_dv", "plc_pump_center", "water_center"),
        # NW Ashan (400 m3/h): own 50% (190) + SE 50% (44.5) = 235 <= 400 m3/h
        ("plc_pump_nw", "water_nw", "plc_pump_se", "water_se"),
    ],
}


# ---------------------------------------------------------------- attack
def simulate(graph, attacked, isolated=(), horizon=300, crews=2, attack_times=None, manual_bypasses=(),
             bypass_times=None):
    attacked, isolated = set(attacked), set(isolated)
    attack_times = attack_times or {}
    manual_bypasses = set(manual_bypasses or ())
    # EE team: the minute the operator pressed each manual bypass. The crew starts then,
    # not before the fault. Not given = pressed in time (the old behavior).
    bypass_times = bypass_times or {}
    start_at = lambda bypass_id, fault_t: max(fault_t, int(bypass_times.get(bypass_id, fault_t)))
    net, dep = build_graphs(graph)
    nodes = {n["id"]: n for n in graph["nodes"]}

    # 1) when is each node compromised (supports staggered attack start times on a real timeline!)
    open_net = net.subgraph([n for n in net.nodes if n not in isolated]).copy()
    start = [a for a in attacked if a in open_net]
    compromised_at = {n: INF for n in nodes}
    if start:
        origin = "__attack_origin__"
        open_net.add_node(origin)
        for a in start:
            t0 = max(0, int(attack_times.get(a, 0)))
            open_net.add_edge(origin, a, minutes=t0)
        for n, t in nx.single_source_dijkstra_path_length(open_net, origin, weight="minutes").items():
            if n != origin:
                compromised_at[n] = t

    # 2) when does each node go down (follow dependencies until nothing changes)
    down_at = {n: 0 if n in isolated else compromised_at[n] for n in nodes}
    changed = True
    while changed:
        changed = False
        for n in nodes:
            preds = list(dep.predecessors(n))
            if not preds:
                continue
            arrivals = [down_at[p] + dep.edges[p, n]["minutes"] for p in preds]
            # redundant: goes down when the LAST dependency is gone
            t = max(arrivals) if nodes[n].get("redundant") else min(arrivals)
            if t < down_at[n]:
                down_at[n] = t
                changed = True

    # 2b) Evaluate realistic manual air-gapped bypasses (50% emergency flow + real crew travel times!)
    bypass_active = {}
    for bypass_id in manual_bypasses:
        for donor_pump, donor_svc, target_pump, target_svc in MANUAL_BYPASS_LINKS.get(bypass_id, []):
            if donor_pump not in nodes or target_pump not in nodes or target_svc not in nodes:
                continue
            # Only fires if target is actually failing AND donor pump is healthy (not hacked/unpowered)
            if down_at[target_svc] == INF or down_at[donor_pump] < INF:
                continue
            donor_ee = nodes[donor_pump].get("ee_params") or {}
            target_ee = nodes[target_pump].get("ee_params") or {}
            cap_m3h = float(donor_ee.get("flow_m3h") or 0)
            donor_dem = float(donor_ee.get("demand_m3h") or 0)
            target_dem = float(target_ee.get("demand_m3h") or 0)
            needed_m3h = (donor_dem + target_dem) * HALF_DEMAND
            if cap_m3h > 0 and needed_m3h > cap_m3h:
                continue  # physically impossible: exceeds donor pump capacity even at 50% demand!
            fault_t = down_at[target_pump] if down_at[target_pump] < INF else 0
            ready_at = start_at(bypass_id, fault_t) + VALVE_MINUTES
            # Crew must open valve at or before the tank/line runs dry
            if ready_at <= down_at[target_svc]:
                down_at[target_svc] = INF
                info = {
                    "bypass": bypass_id,
                    "donor_pump": donor_pump,
                    "donor_label": nodes[donor_pump]["label"],
                    "fault_at": fault_t,
                    "ready_at": ready_at,
                    "regime": "50% emergency",
                    "used_m3h": round(needed_m3h),
                    "capacity_m3h": round(cap_m3h),
                }
                bypass_active[target_svc] = info
                if donor_svc in nodes and donor_svc not in bypass_active:
                    bypass_active[donor_svc] = {**info, "role": "donor_50pct"}

    if "manual_chlorination" in manual_bypasses and "water_quality" in nodes and down_at["water_quality"] < INF:
        fault_t = min(
            down_at.get("plc_treatment", INF),
            down_at.get("chlorine_sensor", INF),
        )
        if fault_t == INF:
            fault_t = 0
        ready_at = start_at("manual_chlorination", fault_t) + CHLORINE_MANUAL_MINUTES
        if ready_at <= down_at["water_quality"]:
            down_at["water_quality"] = INF
            bypass_active["water_quality"] = {
                "bypass": "manual_chlorination",
                "donor_pump": "manual_chlorination",
                "donor_label": "Manual Analog Chlorination / Mekorot",
                "fault_at": fault_t,
                "ready_at": ready_at,
                "regime": "manual dosing",
                "used_m3h": 0,
                "capacity_m3h": 0,
            }

    # 3) status + timeline (keep both down_at and compromised_at)
    status, events = {}, []
    for n in nodes:
        c, d = compromised_at[n], down_at[n]
        if n in isolated:
            status[n] = {"state": "isolated", "down_at": 0, "compromised_at": None}
            events.append({"t": 0, "node": n, "state": "isolated", "event": "isolated (offline on purpose)"})
        elif c <= horizon:
            status[n] = {"state": "compromised", "down_at": d, "compromised_at": c}
            if d < c:
                events.append({"t": d, "node": n, "state": "down", "event": "down (lost a dependency)"})
            events.append({"t": c, "node": n, "state": "compromised", "event": "compromised by attacker"})
        elif d <= horizon:
            status[n] = {"state": "down", "down_at": d, "compromised_at": None}
            events.append({"t": d, "node": n, "state": "down", "event": "down (lost a dependency)"})
        else:
            status[n] = {"state": "ok", "down_at": None, "compromised_at": None}
    events.sort(key=lambda e: e["t"])

    services = [n for n in nodes.values() if n["type"] == "service"]
    lost = [s for s in services if status[s["id"]]["state"] != "ok"]
    total = sum(s["criticality"] for s in services) or 1
    impact = round(100 * sum(s["criticality"] for s in lost) / total)

    # warnings: services that are still OK now but will fail later (e.g. tank running out)
    warnings = [
        {"node": s["id"], "fails_at": down_at[s["id"]]}
        for s in services
        if status[s["id"]]["state"] == "ok" and down_at[s["id"]] < INF
    ]

    return {
        "status": status,
        "events": events,
        "impact_score": impact,  # % of weighted services lost
        "services_lost": [s["id"] for s in lost],
        "warnings": warnings,
        "active_bypasses": sorted(manual_bypasses),
        "bypass_effects": bypass_active,
        "restoration": restore(dep, nodes, status, crews, attacked=attacked),
    }


# ---------------------------------------------------------------- restore
def service_value(dep, nodes, n):
    """Total criticality of the services that depend on n."""
    return sum(nodes[d].get("criticality", 0) for d in nx.descendants(dep, n)
               if nodes[d]["type"] == "service")


def _restore_once(dep, nodes, status, crews=2, attacked=()):
    """Plan the repair for a single crew count: which node, which crew, start/end time,
    and how much of the services is back over time.

    Two-phase cyber-safe recovery to prevent re-infection:
      1. Eradication: neutralize initial attack entry point(s) first, then clean & restore
         all remaining compromised nodes (ordered by dependencies and service criticality).
      2. Reconnection: reconnect isolated nodes ONLY after every compromised node is clean.
    """
    to_fix = {n for n, s in status.items()
              if s["state"] in ("compromised", "isolated") and nodes[n]["type"] != "service"}
    if not to_fix:
        return {"plan": [], "curve": [{"t": 0, "pct": 100}], "time_to_80": 0, "time_to_100": 0, "crews": crews}

    # Entry points (patient zero): initially attacked compromised nodes, or earliest compromised_at
    comp_set = {n for n in to_fix if status[n]["state"] == "compromised"}
    entry_points = {n for n in attacked if n in comp_set}
    if not entry_points and comp_set:
        min_t = min((status[n]["compromised_at"] for n in comp_set if status[n]["compromised_at"] is not None), default=None)
        if min_t is not None:
            entry_points = {n for n in comp_set if status[n]["compromised_at"] == min_t}

    # order: respects dependencies; inside that, entry points first, then most valuable services first
    order = list(nx.lexicographical_topological_sort(
        dep, key=lambda n: (0 if n in entry_points else 1, -service_value(dep, nodes, n), n)))

    compromised = [n for n in order if n in comp_set]
    isolated = [n for n in order if n in to_fix and status[n]["state"] == "isolated"]

    crew_free = [0] * crews  # when each crew is free next
    done_at, plan = {}, []

    def schedule(node_list, min_start, phase):
        for n in node_list:
            # Wait for any dependency that was already scheduled in this/earlier phase
            pred_done = [done_at[p] for p in dep.predecessors(n) if p in done_at]
            deps_ready = (min(pred_done) if nodes[n].get("redundant") else max(pred_done)) if pred_done else 0
            minutes = repair_duration_minutes(nodes[n], status[n]["state"])
            crew = min(range(crews), key=lambda c: crew_free[c])
            start = max(crew_free[crew], deps_ready, min_start)
            end = start + minutes
            crew_free[crew] = end
            done_at[n] = end
            plan.append({
                "node": n,
                "crew": crew + 1,
                "start": start,
                "end": end,
                "phase": phase,
                "action": "reconnect" if status[n]["state"] == "isolated" else "clean & restore",
                "restores_value": service_value(dep, nodes, n),
            })

    # Phase 1: clean & restore all compromised nodes before reconnecting any isolated barrier
    schedule(compromised, 0, "eradication")
    eradication_done = max((done_at[n] for n in compromised), default=0)

    # Phase 2: only reconnect isolated nodes once every compromised node is clean
    schedule(isolated, eradication_done, "reconnection")

    # Compute when each node is actually operational (fixed AND dependencies operational)
    up_at = {}
    for n in order:
        preds = list(dep.predecessors(n))
        # Recovery is the dual of failure: redundant needs only the FIRST dep back (min),
        # normal node needs ALL deps back (max).
        pred_times = [up_at[p] for p in preds]
        deps_ready = (min(pred_times) if nodes[n].get("redundant") else max(pred_times)) if pred_times else 0

        if n in to_fix:
            up_at[n] = max(done_at[n], deps_ready)
        elif status[n]["state"] == "ok":
            up_at[n] = 0
        else:  # down only because of dependencies: back when they are back
            up_at[n] = deps_ready

    # % of (weighted) services working over time
    services = [n for n in nodes.values() if n["type"] == "service"]
    total = sum(s["criticality"] for s in services) or 1
    times = sorted({0} | {up_at[s["id"]] for s in services})
    curve = [{"t": t, "pct": round(100 * sum(s["criticality"] for s in services
                                             if up_at[s["id"]] <= t) / total)}
             for t in times]
    time_to = lambda p: next((c["t"] for c in curve if c["pct"] >= p), None)

    plan.sort(key=lambda p: (p["start"], 0 if p["node"] in entry_points else 1, p["end"]))
    return {"plan": plan, "curve": curve, "crews": crews,
            "time_to_80": time_to(80), "time_to_100": time_to(100)}


def restore(dep, nodes, status, crews=2, attacked=()):
    """Plan the repair for `crews`, plus 1..6 crew curves so the UI can recommend
    the minimum crews needed for any target recovery % and target time."""
    result = _restore_once(dep, nodes, status, crews, attacked=attacked)
    result["crew_options"] = [
        {
            "crews": c,
            "time_to_80": r["time_to_80"],
            "time_to_100": r["time_to_100"],
            "curve": r["curve"],
        }
        for c in range(1, 7)
        for r in (_restore_once(dep, nodes, status, c, attacked=attacked),)
    ]
    return result


# ---------------------------------------------------------------- what-if optimizer
ALL_MANUAL_BYPASSES = (
    "valve_south_to_north",
    "valve_north_to_south",
    "manual_chlorination",
)


def _summarize_whatif(isolated, manual_bypasses, sim_result):
    rest = sim_result["restoration"]
    return {
        "isolated": list(isolated),
        "manual_bypasses": list(manual_bypasses),
        "impact_score": sim_result["impact_score"],
        "services_lost": sim_result["services_lost"],
        "time_to_80": rest["time_to_80"],
        "time_to_100": rest["time_to_100"],
        "bypass_effects": sim_result.get("bypass_effects", {}),
    }


def _rank_key(item):
    t100 = item["time_to_100"] if item["time_to_100"] is not None else INF
    t80 = item["time_to_80"] if item["time_to_80"] is not None else INF
    actions = len(item["isolated"]) + len(item["manual_bypasses"])
    return (item["impact_score"], t100, t80, actions)


def recommend_whatif(
    graph,
    attacked,
    current_isolated=(),
    current_bypasses=(),
    horizon=300,
    crews=2,
    attack_times=None,
    max_isolations=2,
    include_bypasses=True,
    top_k=5,
):
    """Search single/multi-component isolations and optional manual field bypasses
    to find the lowest-impact, fastest-recovery mitigation strategies."""
    from itertools import combinations

    attacked_set = set(attacked)
    attack_times = attack_times or {}
    max_isolations = max(1, min(2, int(max_isolations)))
    top_k = max(1, min(10, int(top_k)))

    candidates = [
        n["id"]
        for n in graph["nodes"]
        if n["type"] != "service" and n["id"] not in attacked_set
    ]

    evaluated = {}

    def eval_combo(iso_tuple, byp_tuple):
        key = (tuple(sorted(iso_tuple)), tuple(sorted(byp_tuple)))
        if key not in evaluated:
            res = simulate(
                graph,
                attacked,
                isolated=key[0],
                horizon=horizon,
                crews=crews,
                attack_times=attack_times,
                manual_bypasses=key[1],
            )
            evaluated[key] = _summarize_whatif(key[0], key[1], res)
        return evaluated[key]

    baseline = eval_combo((), ())
    current = None
    if current_isolated or current_bypasses:
        current = eval_combo(current_isolated, current_bypasses)

    # 1) Evaluate all 1-node isolations (and 2-node pairs if requested)
    iso_results = []
    for k in range(1, max_isolations + 1):
        for combo in combinations(candidates, k):
            iso_results.append(eval_combo(combo, ()))

    # 2) If manual bypasses are enabled, evaluate all non-empty bypass subsets
    #    on baseline + top isolation candidates (keeps runtime tiny while finding optimal combos)
    if include_bypasses:
        iso_results.sort(key=_rank_key)
        top_iso_seeds = [()] + [tuple(r["isolated"]) for r in iso_results[:12]]
        bypass_subsets = [
            sub
            for r in range(1, len(ALL_MANUAL_BYPASSES) + 1)
            for sub in combinations(ALL_MANUAL_BYPASSES, r)
        ]
        for iso_seed in top_iso_seeds:
            for byp_sub in bypass_subsets:
                eval_combo(iso_seed, byp_sub)

    # Rank all non-empty strategies (excluding the "do nothing" baseline and
    # filtering out strategies with manual bypasses that had zero effect)
    def perf_tuple(item):
        t100 = item["time_to_100"] if item["time_to_100"] is not None else INF
        t80 = item["time_to_80"] if item["time_to_80"] is not None else INF
        return (item["impact_score"], t100, t80)

    def dominates(a, b):
        """True if strategy `a` uses a strict subset of `b`'s actions and is at least as good."""
        a_iso, b_iso = set(a["isolated"]), set(b["isolated"])
        a_byp, b_byp = set(a["manual_bypasses"]), set(b["manual_bypasses"])
        is_strict_subset = (a_iso <= b_iso and a_byp <= b_byp) and (a_iso < b_iso or a_byp < b_byp)
        if not is_strict_subset:
            return False
        pa, pb = perf_tuple(a), perf_tuple(b)
        return pa[0] <= pb[0] and pa[1] <= pb[1] and pa[2] <= pb[2]

    raw_strategies = []
    for k, v in evaluated.items():
        if k == ((), ()):
            continue
        effective_bypasses = {
            info.get("bypass")
            for info in (v.get("bypass_effects") or {}).values()
            if isinstance(info, dict)
        }
        if any(b not in effective_bypasses for b in v["manual_bypasses"]):
            continue
        # Skip strategies that do not improve anything over "Do nothing"
        if dominates(baseline, v):
            continue
        raw_strategies.append(v)

    # Sort best-first (with fewest actions as tie-breaker), then prune dominated supersets
    raw_strategies.sort(key=_rank_key)
    all_strategies = []
    for cand in raw_strategies:
        if any(dominates(kept, cand) for kept in all_strategies):
            continue
        all_strategies.append(cand)

    return {
        "baseline": baseline,
        "current": current,
        "recommendations": all_strategies[:top_k],
        "evaluated_count": len(evaluated),
    }
