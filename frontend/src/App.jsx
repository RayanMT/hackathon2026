import { useEffect, useMemo, useState } from "react";
import { ReactFlow, Background, Controls, MarkerType } from "@xyflow/react";

// Base color per component type
const TYPE_COLOR = {
  it: "#3b82f6", ot: "#8b5cf6", iot: "#14b8a6", network: "#64748b", service: "#16a34a",
};
// Color per simulation state
const STATE_COLOR = { compromised: "#dc2626", down: "#f97316", isolated: "#475569" };

export default function App() {
  const [graph, setGraph] = useState(null);
  const [mode, setMode] = useState("attack"); // what a click does: attack / isolate
  const [attacked, setAttacked] = useState([]);
  const [isolated, setIsolated] = useState([]);
  const [result, setResult] = useState(null);
  const [time, setTime] = useState(120); // minute shown on the map

  useEffect(() => {
    fetch("/api/graph").then((r) => r.json()).then(setGraph);
  }, []);

  const labels = useMemo(
    () => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.label])),
    [graph]
  );

  function toggle(list, setList, id) {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    setResult(null);
  }

  function onNodeClick(_, node) {
    if (mode === "attack") toggle(attacked, setAttacked, node.id);
    else toggle(isolated, setIsolated, node.id);
  }

  async function runSimulation() {
    const r = await fetch("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attacked, isolated }),
    });
    setResult(await r.json());
    setTime(120);
  }

  function clearAll() {
    setAttacked([]); setIsolated([]); setResult(null);
  }

  // Build React Flow nodes/edges from the graph + simulation result
  const nodes = useMemo(() => {
    if (!graph) return [];
    return graph.nodes.map((n) => {
      const s = result?.status[n.id];
      const active = s && s.state !== "ok" && s.down_at <= time;
      let bg = TYPE_COLOR[n.type];
      if (active) bg = STATE_COLOR[s.state];
      const marked = attacked.includes(n.id) ? "🎯 " : isolated.includes(n.id) ? "⛔ " : "";
      return {
        id: n.id,
        position: { x: n.x, y: n.y },
        data: { label: marked + n.label },
        style: {
          background: bg, color: "white", border: "none", borderRadius: 8,
          fontSize: 12, fontWeight: 600, width: 150,
        },
      };
    });
  }, [graph, result, time, attacked, isolated]);

  const edges = useMemo(() => {
    if (!graph) return [];
    const net = graph.network_links.map((l, i) => ({
      id: "n" + i, source: l.a, target: l.b,
      style: { stroke: "#94a3b8", strokeDasharray: "4 4" },
    }));
    const dep = graph.dependencies.map((d, i) => ({
      id: "d" + i, source: d.depends_on, target: d.node, label: d.minutes + "m",
      markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: "#16a34a" },
    }));
    return [...net, ...dep];
  }, [graph]);

  const visibleEvents = result?.events.filter((e) => e.t <= time) ?? [];

  return (
    <div className="layout">
      <div className="map">
        <ReactFlow nodes={nodes} edges={edges} onNodeClick={onNodeClick} fitView>
          <Background />
          <Controls />
        </ReactFlow>
      </div>

      <aside className="panel">
        <h2>Digital Twin – Water System</h2>

        <div className="row">
          <button className={mode === "attack" ? "on" : ""} onClick={() => setMode("attack")}>🎯 Attack mode</button>
          <button className={mode === "isolate" ? "on" : ""} onClick={() => setMode("isolate")}>⛔ Isolate mode</button>
        </div>
        <p className="hint">Click nodes on the map to mark them, then run.</p>
        <div className="row">
          <button className="primary" onClick={runSimulation} disabled={!attacked.length}>Run simulation</button>
          <button onClick={clearAll}>Clear</button>
        </div>

        {result && (
          <>
            <label className="slider">
              Time: <b>{time} min</b>
              <input type="range" min="0" max="120" value={time} onChange={(e) => setTime(+e.target.value)} />
            </label>

            <div className="impact">
              Impact score: <b>{result.impact_score}%</b>
              <div>Services lost: {result.services_lost.map((s) => labels[s]).join(", ") || "none"}</div>
            </div>

            <h3>Timeline</h3>
            <ul className="list">
              {visibleEvents.map((e, i) => (
                <li key={i}><b>{e.t}m</b> – {labels[e.node]}: {e.event}</li>
              ))}
            </ul>

            <h3>Recommended recovery order</h3>
            <ol className="list">
              {result.recovery_order.map((r) => (
                <li key={r.node}>{labels[r.node]} <span className="muted">(value {r.restores_value})</span></li>
              ))}
            </ol>
          </>
        )}

        <div className="legend">
          <span style={{ background: STATE_COLOR.compromised }}>compromised</span>
          <span style={{ background: STATE_COLOR.down }}>down</span>
          <span style={{ background: STATE_COLOR.isolated }}>isolated</span>
          <span style={{ background: TYPE_COLOR.service }}>service OK</span>
        </div>
      </aside>
    </div>
  );
}
