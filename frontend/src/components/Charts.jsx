// Small charts: recovery curve + crew schedule (Gantt)

export function RecoveryCurve({ curve, end, targetPct = 80, targetMins = null }) {
  const W = 520, H = 180, P = 30;
  const maxT = Math.max(end || 0, targetMins || 0, 10);
  const x = (t) => P + (t / maxT) * (W - P - 10);
  const y = (p) => H - P - (p / 100) * (H - P - 10);
  let d = "";
  curve.forEach((c, i) => { d += i === 0 ? `M${x(c.t)},${y(c.pct)}` : `H${x(c.t)}V${y(c.pct)}`; });
  d += `H${x(maxT)}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart">
      {[0, 50, 100].map((p) => (
        <text key={p} x={P - 6} y={y(p) + 3} className="chart-txt" textAnchor="end">{p}%</text>
      ))}
      <line x1={P} x2={W - 10} y1={y(targetPct)} y2={y(targetPct)} className="chart-ref" />
      <text x={P + 4} y={y(targetPct) - 4} className="chart-txt">{targetPct}% target</text>
      {targetMins != null && (
        <>
          <line x1={x(targetMins)} x2={x(targetMins)} y1={10} y2={H - P} className="chart-ref" />
          <text x={x(targetMins) + 4} y={20} className="chart-txt">{targetMins}m</text>
        </>
      )}
      <line x1={P} x2={P} y1={10} y2={H - P} className="chart-axis" />
      <line x1={P} x2={W - 10} y1={H - P} y2={H - P} className="chart-axis" />
      <path d={d} className="chart-line" />
      <text x={P} y={H - 10} className="chart-txt">0m</text>
      <text x={W - 10} y={H - 10} className="chart-txt" textAnchor="end">{maxT}m</text>
    </svg>
  );
}

export function CrewGantt({ plan, crews, end, labels }) {
  const maxT = Math.max(end || 0, 10);
  return (
    <div className="gantt">
      {Array.from({ length: crews }, (_, i) => i + 1).map((c) => (
        <div className="gantt-row" key={c}>
          <span className="gantt-name">Crew {c}</span>
          <div className="gantt-track">
            {plan.filter((p) => p.crew === c).map((p) => (
              <div key={p.node}
                className={"gantt-bar" + (p.action === "reconnect" ? " reconnect" : "")}
                style={{ left: `${(p.start / maxT) * 100}%`, width: `${((p.end - p.start) / maxT) * 100}%` }}
                title={`${p.start}–${p.end}m: ${p.action} ${labels[p.node]}`}>
                {labels[p.node]}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
