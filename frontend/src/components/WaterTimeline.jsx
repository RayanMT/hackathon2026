// One row per place: when the water runs out, when help arrives, and who is late.
// Colors are status colors and always come with words (the verdict on the right, the legend, the hover text).
const W = 1000, NAME = 210, VERDICT = 200, ROW = 30, TOP = 26;
const END = 300;    // the same 5 hours as the map's clock
const SAFETY = 10;  // same as step4_decisions.py

const x = (t) => NAME + (Math.max(0, Math.min(END, t)) / END) * (W - NAME - VERDICT);

function segments(s) {
  // [from, to, kind, words]   kind: idle | draining | dry | fixed | check
  if (s.kind === "check") return [[s.fault, END, "check", "a person must check this place"]];
  const out = [[0, s.fault, "idle", "the pump works"]];
  const lasts = s.reduction ? s.reduction.lasts_until : s.empty;    // with half demand the tank lasts longer
  const fixed = s.ready ?? END;
  if (s.ready !== null && s.ready <= lasts) {
    out.push([s.fault, s.ready, "draining", s.kind === "direct" ? "no tank: help is on the way" : "the tank is draining"]);
  } else {
    out.push([s.fault, lasts, "draining", "the tank is draining"]);
    out.push([lasts, fixed, "dry", s.kind === "treatment" ? "water quality not guaranteed" : "no water"]);
  }
  if (s.ready !== null) out.push([s.ready, END, "fixed", s.job?.type === "manual" ? "manual pipe / chlorination works" : "fixed"]);
  return out;
}

function verdict(s) {
  if (s.kind === "check") return ["•", "check on site", "var(--muted)"];
  if (s.map_safe) return ["✓", "safe: pipe is open", "var(--st-good)"];
  if (s.in_time) return ["✓", `OK, ${s.margin} min to spare`, "var(--st-good)"];
  if (s.reduction && s.ready !== null && s.reduction.lasts_until >= s.ready + SAFETY) return ["⚠", `late ${-s.margin} min → half demand`, "var(--st-warning)"];
  if (s.job?.type === "manual") return ["⚠", "pipe just in time + backup", "var(--st-warning)"];
  if (s.ready === null) return ["✕", s.kind === "treatment" ? "no fix → warn residents" : "no fix → tankers", "var(--st-critical)"];
  return ["✕", s.tankers ? `late ${-s.margin} min → tankers` : `late ${-s.margin} min`, "var(--st-critical)"];
}

const FILL = {
  idle: "var(--st-idle)", draining: "var(--st-warning)", dry: "var(--st-critical)",
  fixed: "var(--st-good)", check: "#64748b",
};

export default function WaterTimeline({ sites, time, onPick, picked }) {
  const H = TOP + sites.length * ROW + 24;
  const ticks = [0, 60, 120, 180, 240, 300];
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="wt" role="img" aria-label="Timeline: when each place runs out of water and when help arrives">
        <defs>
          <pattern id="wt-half" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="3" height="6" fill="var(--bg)" opacity="0.55" />
          </pattern>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={TOP - 6} y2={H - 22} className="wt-grid" />
            <text x={x(t)} y={H - 6} className="wt-axis" textAnchor="middle">T+{t}</text>
          </g>
        ))}
        {sites.map((s, i) => {
          const y = TOP + i * ROW;
          const [icon, words, color] = verdict(s);
          return (
            <g key={s.id} className="wt-row" onClick={() => onPick?.(s.id)} style={{ cursor: "pointer" }}>
              <rect className="wt-hit" x={0} y={y - 4} width={W} height={ROW} fill="transparent" />
              <text x={NAME - 10} y={y + 14} className="wt-name" textAnchor="end" fontWeight={s.id === picked ? 800 : 500}>
                {s.name.length > 27 ? s.name.slice(0, 26) + "…" : s.name}
              </text>
              {segments(s).filter(([a, b]) => b > a).map(([a, b, kind, what]) => (
                <rect key={kind + a} x={x(a) + 1} y={y + (kind === "idle" ? 7 : 3)} width={Math.max(2, x(b) - x(a) - 2)}
                  height={kind === "idle" ? 6 : 14} rx={4} fill={FILL[kind]} opacity={kind === "check" ? 0.5 : 1}>
                  <title>{`${s.name}: ${what}, T+${a} to T+${Math.min(b, END)}`}</title>
                </rect>
              ))}
              {s.reduction && (
                <rect x={x(s.reduction.closed)} y={y + 3} width={Math.max(0, x(Math.min(s.reduction.lasts_until, s.ready ?? END)) - x(s.reduction.closed))}
                  height={14} rx={4} fill="url(#wt-half)">
                  <title>{`${s.name}: half demand from T+${s.reduction.start} (valves closed T+${s.reduction.closed})`}</title>
                </rect>
              )}
              {s.ready !== null && s.ready <= END && (
                <rect x={x(s.ready) - 6} y={y + 4} width={12} height={12} transform={`rotate(45 ${x(s.ready)} ${y + 10})`}
                  fill="var(--st-good)" stroke="var(--bg)" strokeWidth={2}>
                  <title>{`${s.name}: help ready T+${s.ready} (${s.job?.action ?? ""})`}</title>
                </rect>
              )}
              <text x={W - VERDICT + 12} y={y + 14} className="wt-verdict">
                <tspan fill={color}>{icon}</tspan> {words}
              </text>
            </g>
          );
        })}
        {time !== null && time !== undefined && (
          <g>
            <line x1={x(time)} x2={x(time)} y1={TOP - 10} y2={H - 22} className="wt-now" />
            <text x={x(time)} y={TOP - 12} className="wt-now-label" textAnchor="middle">now T+{time}</text>
          </g>
        )}
      </svg>
      <div className="wt-legend">
        <span><i style={{ background: "var(--st-idle)" }} />pump works</span>
        <span><i style={{ background: "var(--st-warning)" }} />tank draining</span>
        <span><i className="half" />half demand</span>
        <span><i style={{ background: "var(--st-critical)" }} />no water</span>
        <span><i className="fix" />help ready</span>
        <span><i style={{ background: "var(--st-good)" }} />fixed / pipe open</span>
        <span>Hover a bar for details · click a row to open it below</span>
      </div>
    </>
  );
}
