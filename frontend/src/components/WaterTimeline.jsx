// One row per place: when the water runs out, when help arrives, and who is late.
// Colors are status colors and always come with words (the verdict on the right, the legend, the hover text).
const W = 1000, NAME = 210, VERDICT = 230, ROW = 30, TOP = 26;
const END = 300;    // the same 5 hours as the map's clock
const SAFETY = 10;  // same as step4_decisions.py

const x = (t) => NAME + (Math.max(0, Math.min(END, t)) / END) * (W - NAME - VERDICT);

// A manual pipe / manual chlorination that the engine suggests but nobody opened yet.
// Until it is open the place is NOT fixed, the same as the city map shows it.
// Click the hollow shape to open it (same as the button on the Be'er Sheva Map):
//   diamond ◇ = manual pipe from a neighbor, triangle △ = manual chlorination.
// Hollow = not pressed yet, filled = pressed, grey dashed = the last minute has passed.
const waiting = (s) => s.job?.type === "manual" && !s.map_safe && s.job.late_press == null;
const pressBy = (s) => s.empty - s.job.duration;
const missed = (s, time) => waiting(s) && time != null && time > pressBy(s);
const WHAT = { valve_south_to_north: "open the pipe", valve_north_to_south: "open the pipe", manual_chlorination: "start chlorination" };
const chlorine = (s) => s.job?.type === "manual" && s.job.manual === "manual_chlorination";
const PIPE_MIN = 15, CHLORINE_MIN = 45;    // crew minutes, the same as simulation.py (for the legend)

// the shape at the minute the help is ready: triangle for chlorination, diamond for everything else
function Mark({ cx, cy, tri, fill, stroke, dash, children }) {
  return tri
    ? <path className="wt-mark" d={`M ${cx} ${cy - 8} L ${cx + 8} ${cy + 6} L ${cx - 8} ${cy + 6} Z`} fill={fill}
        stroke={stroke} strokeDasharray={dash} strokeWidth={2} strokeLinejoin="round">{children}</path>
    : <rect className="wt-mark" x={cx - 6} y={cy - 6} width={12} height={12} transform={`rotate(45 ${cx} ${cy})`} fill={fill}
        stroke={stroke} strokeDasharray={dash} strokeWidth={2}>{children}</rect>;
}
// small shapes for the legend
const Icon = ({ tri, filled, dot }) => (
  <svg width="15" height="15" viewBox="-2 -2 18 18" className="wt-icon" aria-hidden="true">
    {dot ? <><line x1="7" x2="7" y1="4" y2="14" stroke="#e0e7ff" strokeWidth="2" /><circle cx="7" cy="4" r="3.5" fill="#818cf8" /></>
      : <Mark cx={7} cy={tri ? 8 : 7} tri={tri} fill={filled ? "var(--st-good)" : "#0b1220"}
          stroke={filled ? "#0b1220" : "var(--st-good)"} />}
  </svg>
);

// the word written on a green bar: who brought the water back
function who(job, viaGrid) {
  if (viaGrid || job?.type === "grid") return "grid";
  if (job?.type === "manual") return job.donor ? "pipe" : "chlorine";
  return job?.type ?? "";
}

// Red means NO water at all. Once tankers are there, the tap is still dry but people have water:
// that part is blue ("on tankers"), not red.
function segments(s) {
  const out = [];
  for (const seg of rawSegments(s)) {
    const [a, b, kind] = seg;
    const t = s.tankers?.from;
    if (kind !== "dry" || t == null || t >= b) { out.push(seg); continue; }
    if (t > a) out.push([a, t, "dry", "no water at all: waiting for the tankers"]);
    out.push([Math.max(a, t), b, "tankers", s.tankers.spare ? "on the hospital's spare tankers (tap is dry)"
                                                            : "on water tankers (tap is dry)", "tankers"]);
  }
  return out;
}

function rawSegments(s) {
  // [from, to, kind, words, label]   kind: idle | draining | dry | fixed | check
  if (s.kind === "check") return [[s.fault, END, "check", "a person must check this place"]];
  if (s.kind === "tank_attack") {    // hacked tank: pipes for a few minutes, then spare tankers, then the hand valve
    return [[0, s.fault, "idle", "the tank works"],
            [s.fault, s.hospital_at, "draining", "the hospital uses the water left in the pipes"],
            [s.hospital_at, s.ready, "dry", s.tankers ? "spare tankers at the hospital" : "no water"],
            [s.ready, END, "fixed", `water back: ${s.job.action}`, "technician"]];
  }
  const out = [[0, s.fault, "idle", "the pump works"]];
  const lasts = s.reduction ? s.reduction.lasts_until : s.empty;    // with half demand the tank lasts longer
  const lost = s.kind === "treatment" ? "water quality not guaranteed" : "no water";
  if (waiting(s)) {    // not opened yet: as if nothing is done, until the grid fallback (if any)
    const back = s.fallback?.ready ?? END;
    out.push([s.fault, lasts, "draining", s.kind === "direct" ? "no tank" : "the tank is draining"]);
    out.push([lasts, back, "dry", lost]);
    if (s.fallback) out.push([back, END, "fixed", "back with the grid", "grid"]);
    return out;
  }
  const fixed = s.ready ?? END;
  if (s.ready !== null && s.ready <= lasts) {
    out.push([s.fault, s.ready, "draining", s.kind === "direct" ? "no tank: help is on the way" : "the tank is draining"]);
  } else {
    out.push([s.fault, lasts, "draining", "the tank is draining"]);
    out.push([lasts, fixed, "dry", lost]);
  }
  if (s.ready !== null) out.push([s.ready, END, "fixed", s.late_gap?.by_grid ? "water back: the grid is repaired"
                                    : `water back: ${s.job?.action ?? ""}`, who(s.job, s.late_gap?.by_grid)]);
  return out;
}

function verdict(s, time) {
  if (s.kind === "check") return ["•", "check on site", "var(--muted)"];
  if (s.kind === "tank_attack") return s.in_time ? ["✓", "valve open by hand in time", "var(--st-good)"]
                                                 : ["⚠", `spare tankers until T+${s.ready}`, "var(--st-warning)"];
  if (missed(s, time)) return ["✕", s.fallback ? `missed · grid at T+${s.fallback.ready}` : `missed (by T+${pressBy(s)})`, "var(--st-critical)"];
  if (waiting(s)) return ["⚠", `click ${chlorine(s) ? "△" : "◇"} by T+${pressBy(s)}`, "var(--st-warning)"];
  if (s.late_gap) return s.late_gap.help.length    // pressed late: how long without (safe) water
    ? ["⚠", `late press · ${s.late_gap.minutes} min ${s.kind === "treatment" ? "unsafe" : "dry"}, see plan`, "var(--st-warning)"]
    : ["✕", `late press · ${s.late_gap.minutes} min ${s.kind === "treatment" ? "unsafe" : "no water"}`, "var(--st-critical)"];
  if (s.job?.late_press != null) return ["⚠", `late press T+${s.job.pressed_at} · back T+${s.ready}`, "var(--st-warning)"];
  if (s.map_safe) return ["✓", `pressed T+${s.job.pressed_at} · ${s.job.donor ? "pipe open" : "chlorine on"} T+${s.ready}`, "var(--st-good)"];
  if (s.in_time) return ["✓", `OK, ${s.margin} min to spare`, "var(--st-good)"];
  if (s.reduction && s.ready !== null && s.reduction.lasts_until >= s.ready + SAFETY) return ["⚠", `late ${-s.margin} min → half demand`, "var(--st-warning)"];
  if (s.job?.type === "manual") return ["⚠", "pipe just in time + backup", "var(--st-warning)"];
  if (s.ready === null) return ["✕", s.kind === "treatment" ? "no fix → warn residents" : "no fix → tankers", "var(--st-critical)"];
  if (s.job?.type === "grid") return ["✕", `tankers until grid T+${s.ready}`, "var(--st-critical)"];
  return ["✕", s.tankers ? `late ${-s.margin} min → tankers` : `late ${-s.margin} min · no water`, "var(--st-critical)"];
}

function tankerTip(s) {
  const t = s.tankers;
  if (t.spare) return `${s.name}: spare tankers at the hospital, start T+${t.from} (${t.m3} m3)`;
  const gap = t.gap > 0 ? `; no water at all for ${t.gap} min before they arrive` : "";
  return `${s.name}: ${t.count} tankers arrive T+${t.from} (order by T+${t.order_by})${gap}`;
}

const FILL = {
  idle: "var(--st-idle)", draining: "var(--st-warning)", dry: "var(--st-critical)",
  fixed: "var(--st-good)", check: "#64748b", tankers: "#38bdf8",
};

// onPress(valveId) opens the manual pipe / chlorination, the same as the button on the map
export default function WaterTimeline({ sites, time, onPick, picked, onPress }) {
  const H = TOP + sites.length * ROW + 24;
  const ticks = [0, 60, 120, 180, 240, 300];
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="wt" role="img" aria-label="Timeline: when each place runs out of water and when help arrives">
        <defs>
          <pattern id="wt-half" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="3" height="6" fill="#0b1220" opacity="0.55" />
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
          const [icon, words, color] = verdict(s, time);
          const late = missed(s, time);
          const press = waiting(s) && onPress;
          return (
            <g key={s.id} className="wt-row" onClick={() => onPick?.(s.id)} style={{ cursor: "pointer" }}>
              <rect className="wt-hit" x={0} y={y - 4} width={W} height={ROW} fill="transparent" />
              <text x={NAME - 10} y={y + 14} className="wt-name" textAnchor="end" fontWeight={s.id === picked ? 800 : 500}>
                {(() => { const n = s.name.replace(" (2h)", ""); return n.length > 27 ? n.slice(0, 26) + "…" : n; })()}
              </text>
              {segments(s).filter(([a, b]) => b > a).map(([a, b, kind, what, label]) => (
                <g key={kind + a}>
                  <rect x={x(a) + 1} y={y + (kind === "idle" ? 7 : 3)} width={Math.max(2, x(b) - x(a) - 2)}
                    height={kind === "idle" ? 6 : 14} rx={4} fill={FILL[kind]} opacity={kind === "check" ? 0.5 : 1}>
                    <title>{kind === "tankers" ? `${tankerTip(s)}. ${what}, T+${a} to T+${Math.min(b, END)}`
                                               : `${s.name}: ${what}, T+${a} to T+${Math.min(b, END)}`}</title>
                  </rect>
                  {label && x(b) - x(a) > 46 && (
                    <text x={x(a) + 14} y={y + 14} className="wt-bar-label">{label}</text>
                  )}
                </g>
              ))}
              {s.reduction && (
                <rect x={x(s.reduction.closed)} y={y + 3} width={Math.max(0, x(Math.min(s.reduction.lasts_until, s.ready ?? END)) - x(s.reduction.closed))}
                  height={14} rx={4} fill="url(#wt-half)">
                  <title>{`${s.name}: half demand from T+${s.reduction.start} (valves closed T+${s.reduction.closed})`}</title>
                </rect>
              )}
              {s.job?.pressed_at != null && s.job.pressed_at <= END && (    // the minute you pressed it
                <g className="wt-pressed">
                  <line x1={x(s.job.pressed_at)} x2={x(s.job.pressed_at)} y1={y + 1} y2={y + 19} />
                  <circle cx={x(s.job.pressed_at)} cy={y} r={3.5} />
                  <title>{`You pressed it at T+${s.job.pressed_at}. The crew needs ${s.job.duration} min after `
                          + `${s.job.leave > s.job.pressed_at ? `the fault (T+${s.job.leave})` : "the press"}: ready T+${s.ready}.`}</title>
                </g>
              )}
              {s.ready !== null && s.ready <= END && (
                <g className={press ? "wt-press" : undefined}
                   onClick={press ? (e) => { e.stopPropagation(); onPress(s.job.manual); } : undefined}>
                  {press && <rect x={x(s.ready) - 12} y={y - 2} width={24} height={24} fill="transparent" />}
                  <Mark cx={x(s.ready)} cy={y + 10} tri={chlorine(s)}
                    fill={waiting(s) ? "#0b1220" : "var(--st-good)"}
                    stroke={late ? "#94a3b8" : waiting(s) ? "var(--st-good)" : "#0b1220"}
                    dash={late ? "2 2" : undefined}>
                    <title>{late
                      ? `Missed: it had to be pressed by T+${pressBy(s)}. Click to open it now: it cannot stop the outage, but the water comes back about T+${time + s.job.duration}.`
                      : waiting(s)
                        ? `Click to ${WHAT[s.job.manual]} now (${s.job.action}, ${s.job.duration} min). Ready T+${s.ready}. Do it by T+${pressBy(s)}.`
                        : `${s.name}: help ready T+${s.ready} (${s.job?.action ?? ""})`}</title>
                  </Mark>
                </g>
              )}
              <g>
                {s.advice && <title>{s.advice}</title>}
                <text x={W - VERDICT + 12} y={y + 14} className="wt-verdict">
                  <tspan fill={color}>{icon}</tspan> {words}
                </text>
              </g>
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
        <span><i style={{ background: "var(--st-critical)" }} />no water at all</span>
        <span><i style={{ background: "#38bdf8" }} />on tankers (tap dry)</span>
        <span><i style={{ background: "var(--st-good)" }} />water back (the word says who)</span>
        <span><Icon filled />help ready</span>
        <span><Icon />Manual Pipe {PIPE_MIN}m: click to open</span>
        <span><Icon tri />Manual Chlorination {CHLORINE_MIN}m: click to start</span>
        <span>filled = pressed · grey dashed = too late</span>
        <span><Icon dot />the minute you pressed it</span>
        <span>Hover for details · click a row to open it below</span>
      </div>
    </>
  );
}
