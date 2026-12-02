import Icon from "./Icon";
import { useMemo } from "react";
import { ReactFlow, Background, BaseEdge, Controls, getBezierPath, MarkerType, Handle, Position } from "@xyflow/react";
import { TYPE, STATE, isBroken, stateAt } from "../lib";

// Keep the shared graph coordinates intact outside the Digital Twin.
const displayX = {
  ot_switch_north: 380,
  water_nw: 60,
};

// These power links pass behind SCADA Server at their default label midpoints.
const powerLabelOffsets = {
  plc_pump_nw: [-38, 10],
  plc_pump_dv: [108, -38],
};

function OffsetLabelEdge({
  id, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
  data, label, labelStyle, labelBgStyle, labelBgPadding, markerEnd, style,
}) {
  const [path, x, y] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const [dx, dy] = data.labelOffset;
  return <BaseEdge id={id} path={path} labelX={x + dx} labelY={y + dy}
    label={label} labelStyle={labelStyle} labelBgStyle={labelBgStyle}
    labelBgPadding={labelBgPadding} markerEnd={markerEnd} style={style} />;
}

const edgeTypes = { offsetLabel: OffsetLabelEdge };

function TwinNode({ data }) {
  const t = TYPE[data.type];
  const s = data.state && STATE[data.state];
  return (
    <div className={"tnode" + (s ? " " + data.state : "")} style={{ "--accent": s ? s.color : t.color }}>
      <Handle type="target" position={Position.Top} />
      <div className="tnode-top">
        <span className="tnode-icon" style={{ color: t.color }}><Icon name={data.type} size={15} /></span>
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
        {data.marked && <span className="tnode-mark" role="img" aria-label={data.marked === "🎯" ? "Attack target" : "Marked for isolation"}><Icon name={data.marked === "🎯" ? "target" : "isolate"} size={14} /></span>}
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
    position: { x: displayX[n.id] ?? n.x, y: n.y },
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
      const labelOffset = d.depends_on === "power_substation" && powerLabelOffsets[d.node];
      return {
        id: "d" + i, source: d.depends_on, target: d.node, label: d.minutes + "m",
        ...(labelOffset && { type: "offsetLabel", data: { labelOffset } }),
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: { stroke: color, strokeWidth: 1.4, opacity: broken ? 1 : 0.55 },
        labelStyle: { fill: "var(--muted)", fontSize: 10 },
        labelBgStyle: { fill: "var(--panel)" },
        labelBgPadding: [4, 2],
      };
    });
    return [...net, ...dep];
  }, [graph, result, time]);

  return (
    <div className="map">
      <div className="flow">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodeClick={onNodeClick}
          fitView fitViewOptions={{ padding: 0.08 }} proOptions={{ hideAttribution: true }}>
          <Background color="var(--graph-grid)" gap={22} />
          <Controls />
        </ReactFlow>
      </div>
      {showLegend && (
        <div className="legend">
          {Object.entries(TYPE).map(([k, v]) => <span key={k}><i style={{ background: v.color }} /><Icon name={k} size={13} />{v.name}</span>)}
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
