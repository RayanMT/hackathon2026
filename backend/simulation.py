"""The "brain": what happens over time when some nodes are attacked
and some are isolated, and how fast we can bring everything back.

Model:
1. ATTACK  - compromise spreads from attacked nodes along network links
             (lateral movement). Isolated nodes block it.
2. IMPACT  - a node is DOWN if it is compromised, isolated, or loses its
             dependencies (normal node: any dependency down;
             redundant node: all dependencies down).
3. RESTORE - repair crews fix compromised/isolated nodes one by one,
             in the best order (most important services first, but a
             node can't come back before the things it depends on).
Every step has a delay in minutes, so we get timelines.
"""
import math
import networkx as nx

INF = math.inf

# How long it takes one crew to fix a node, by type (minutes)
REPAIR_MINUTES = {
    "it": 20, "network": 15, "ot": 30, "iot": 10, "power": 45, "physical": 30,
}
RECONNECT_MINUTES = 5  # isolated (not hacked) nodes just need reconnecting


def build_graphs(graph):
    net = nx.Graph()
    dep = nx.DiGraph()  # edge depends_on -> node (failure flows this way)
    for n in graph["nodes"]:
        net.add_node(n["id"])
        dep.add_node(n["id"])
    for l in graph["network_links"]:
        net.add_edge(l["a"], l["b"], minutes=l["minutes"])
    for d in graph["dependencies"]:
        dep.add_edge(d["depends_on"], d["node"], minutes=d["minutes"])
    return net, dep


def combine(times, redundant):
    """Redundant node needs only one dependency; normal node needs all."""
    return max(times) if redundant else min(times)


# ---------------------------------------------------------------- attack
def simulate(graph, attacked, isolated=(), horizon=240, crews=2):
    attacked, isolated = set(attacked), set(isolated)
    net, dep = build_graphs(graph)
    nodes = {n["id"]: n for n in graph["nodes"]}

    # 1) when is each node compromised (shortest path, isolated nodes removed)
    open_net = net.subgraph([n for n in net.nodes if n not in isolated])
    start = [a for a in attacked if a in open_net]
    compromised_at = {n: INF for n in nodes}
    if start:
        for n, t in nx.multi_source_dijkstra_path_length(open_net, start, weight="minutes").items():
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

    # 3) status + timeline
        # 3) status + timeline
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
        "restoration": restore(dep, nodes, status, crews),
    }


# ---------------------------------------------------------------- restore
def service_value(dep, nodes, n):
    """Total criticality of the services that depend on n."""
    return sum(nodes[d].get("criticality", 0) for d in nx.descendants(dep, n)
               if nodes[d]["type"] == "service")


def restore(dep, nodes, status, crews=2):
    """Plan the repair: which node, which crew, start/end time,
    and how much of the services is back over time."""
    to_fix = {n for n, s in status.items()
              if s["state"] in ("compromised", "isolated") and nodes[n]["type"] != "service"}
    if not to_fix:
        return {"plan": [], "curve": [{"t": 0, "pct": 100}], "time_to_80": 0, "time_to_100": 0, "crews": crews}

    # order: respects dependencies, and inside that, most valuable first
    order = list(nx.lexicographical_topological_sort(
        dep, key=lambda n: (-service_value(dep, nodes, n), n)))

    crew_free = [0] * crews  # when each crew is free next
    up_at, plan = {}, []
    for n in order:
        preds = list(dep.predecessors(n))
        deps_ready = combine([up_at[p] for p in preds], nodes[n].get("redundant")) if preds else 0

        if n in to_fix:
            minutes = RECONNECT_MINUTES if status[n]["state"] == "isolated" \
                else REPAIR_MINUTES.get(nodes[n]["type"], 20)
            crew = min(range(crews), key=lambda c: crew_free[c])
            start = max(crew_free[crew], deps_ready)
            end = start + minutes
            crew_free[crew] = end
            up_at[n] = end
            plan.append({"node": n, "crew": crew + 1, "start": start, "end": end,
                         "action": "reconnect" if status[n]["state"] == "isolated" else "clean & restore",
                         "restores_value": service_value(dep, nodes, n)})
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

    plan.sort(key=lambda p: p["start"])
    return {"plan": plan, "curve": curve, "crews": crews,
            "time_to_80": time_to(80), "time_to_100": time_to(100)}
