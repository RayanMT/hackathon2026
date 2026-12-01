"""The "brain": what happens over time when some nodes are attacked
and some are isolated. (CS team can replace / improve this file.)

Model (kept simple on purpose):
1. COMPROMISE spreads from attacked nodes along network links
   (lateral movement). Isolated nodes block it.
2. A node is DOWN if it is compromised, isolated, or loses its dependencies
   (normal node: any dependency down; redundant node: all dependencies down).
3. Every step has a delay in minutes, so we get a timeline.
"""
import math
import networkx as nx

INF = math.inf


def build_graphs(graph):
    net = nx.Graph()
    dep = nx.DiGraph()  # edge depends_on -> node  (failure flows this way)
    for n in graph["nodes"]:
        net.add_node(n["id"])
        dep.add_node(n["id"], **n)
    for l in graph["network_links"]:
        net.add_edge(l["a"], l["b"], minutes=l["minutes"])
    for d in graph["dependencies"]:
        dep.add_edge(d["depends_on"], d["node"], minutes=d["minutes"])
    return net, dep


def simulate(graph, attacked, isolated=(), horizon=120):
    attacked, isolated = set(attacked), set(isolated)
    net, dep = build_graphs(graph)
    nodes = {n["id"]: n for n in graph["nodes"]}

    # 1) compromise times: shortest path in the network, without isolated nodes
    reachable = net.subgraph([n for n in net.nodes if n not in isolated])
    start = [a for a in attacked if a in reachable]
    compromised_at = {n: INF for n in nodes}
    if start:
        times = nx.multi_source_dijkstra_path_length(reachable, start, weight="minutes")
        for n, t in times.items():
            compromised_at[n] = t

    # 2) down times: fixed-point over the dependency graph
    down_at = {}
    for n in nodes:
        down_at[n] = 0 if n in isolated else compromised_at[n]
    changed = True
    while changed:
        changed = False
        for n in nodes:
            preds = list(dep.predecessors(n))
            if not preds:
                continue
            arrivals = [down_at[p] + dep.edges[p, n]["minutes"] for p in preds]
            t = max(arrivals) if nodes[n].get("redundant") else min(arrivals)
            if t < down_at[n]:
                down_at[n] = t
                changed = True

    # 3) results
    status, events = {}, []
    for n in nodes:
        c, d = compromised_at[n], down_at[n]
        if n in isolated:
            status[n] = {"state": "isolated", "down_at": 0}
            events.append({"t": 0, "node": n, "event": "isolated (offline on purpose)"})
        elif c <= horizon:
            status[n] = {"state": "compromised", "down_at": c}
            events.append({"t": c, "node": n, "event": "compromised by attacker"})
        elif d <= horizon:
            status[n] = {"state": "down", "down_at": d}
            events.append({"t": d, "node": n, "event": "down (lost a dependency)"})
        else:
            status[n] = {"state": "ok", "down_at": None}
    events.sort(key=lambda e: e["t"])

    services = [n for n in nodes.values() if n["type"] == "service"]
    lost = [s for s in services if status[s["id"]]["state"] != "ok"]
    total = sum(s["criticality"] for s in services) or 1
    impact = round(100 * sum(s["criticality"] for s in lost) / total)

    return {
        "status": status,
        "events": events,
        "impact_score": impact,  # % of weighted services lost
        "services_lost": [s["id"] for s in lost],
        "recovery_order": recovery_order(dep, nodes, status),
    }


def recovery_order(dep, nodes, status):
    """Fix broken infrastructure in dependency order, most important first."""
    broken = [n for n, s in status.items()
              if s["state"] in ("compromised", "down") and nodes[n]["type"] != "service"]

    def value(n):  # total criticality of services that depend on n
        return sum(nodes[d].get("criticality", 0) for d in nx.descendants(dep, n)
                   if nodes[d]["type"] == "service")

    sub = dep.subgraph(broken)
    order = list(nx.lexicographical_topological_sort(sub, key=lambda n: -value(n)))
    return [{"node": n, "restores_value": value(n)} for n in order]
