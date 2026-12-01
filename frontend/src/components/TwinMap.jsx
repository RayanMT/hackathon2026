import { useMemo } from "react";
import { ReactFlow, Background, Controls, MarkerType, Handle, Position } from "@xyflow/react";
import { TYPE, STATE, isBroken, stateAt } from "../lib";

function TwinNode({ data }) {
  const t = TYPE[data.type];
  const s = data.state && STATE[data.state];
  return (
    <div className={"tnode" + (s ? " " + data.state : "")} style={{ "--accent": s ? s.color : t.color }}>
      <Handle type="target" position={Position.Top} />
      <div className="tnode-top">
        <span className="tnode-icon">{t.icon}</span>
        <span className="tnode-tag">{s ? s.text : t.name}</span>
        {data.hasTank && (
          <span
            style={{
              fontSize: 9, fontWeight: 700, padding: "1px 5px", borderRadius: 4,
              background: "#0e7490", color: "#cffafe", marginLeft: 4,
            }}
            title={`On-site water reservoir: +${data.tankMinutes}m autonomy`}
          >
            TANK {data.tankMinutes}m
          </span>
        )}
        {data.marked && <span className="tnode-mark">{data.marked}</span>}
      </div>
      <div className="tnode-label">{data.label}</div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
const nodeTypes = { twin: TwinNode };

export default function TwinMap({ graph, result, time, attacked = [], isolated = [], onNodeClick, showLegend = true }) {
  const nodes = useMemo(() => graph.nodes.map((n) => ({
    id: n.id,
    type: "twin",
    position: { x: n.x, y: n.y },
    data: {
      label: n.label,
      type: n.type,
      hasTank: !!n.has_tank,
      tankMinutes: n.tank_minutes || 0,
      state: stateAt(result, n.id, time),
      marked: attacked.includes(n.id) ? "🎯" : isolated.includes(n.id) ? "⛔" : null,
    },
  })), [graph, result, time, attacked, isolated]);

  const edges = useMemo(() => {
    const hacked = (id) => stateAt(result, id, time) === "compromised";
    const net = graph.network_links.map((l, i) => {
      const hot = hacked(l.a) && hacked(l.b);
      return {
        id: "n" + i, source: l.a, target: l.b, animated: hot,
        style: { stroke: hot ? "#ef4444" : "#334155", strokeDasharray: hot ? undefined : "5 5", strokeWidth: hot ? 2 : 1.2 },
      };
    });
    const dep = graph.dependencies.map((d, i) => {
      const broken = isBroken(result, d.depends_on, time);
      const color = broken ? "#f97316" : "#22c55e";
      return {
        id: "d" + i, source: d.depends_on, target: d.node, label: d.minutes + "m",
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: { stroke: color, strokeWidth: 1.4, opacity: broken ? 1 : 0.55 },
        labelStyle: { fill: "#cbd5e1", fontSize: 10 },
        labelBgStyle: { fill: "#0f172a" },
        labelBgPadding: [4, 2],
      };
    });
    return [...net, ...dep];
  }, [graph, result, time]);

  return (
    <div className="map">
      <div className="flow">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodeClick={onNodeClick}
          fitView fitViewOptions={{ padding: 0.08 }} proOptions={{ hideAttribution: true }}>
          <Background color="#1e293b" gap={22} />
          <Controls />
        </ReactFlow>
      </div>
      {showLegend && (
        <div className="legend">
          {Object.entries(TYPE).map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.icon} {v.name}</span>)}
          <span className="legend-sep" />
          {Object.entries(STATE).map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.text.toLowerCase()}</span>)}
          <span className="legend-sep" />
          <span><i className="line dashed" />network link</span>
          <span><i className="line solid" />depends on</span>
        </div>
      )}
    </div>
  );
}
