import { useState } from "react";
import Icon from "../components/Icon";
import { RecoveryCurve, CrewGantt } from "../components/Charts";
import WaterTimeline from "../components/WaterTimeline";
import { planEnd } from "../lib";

const PCT_PRESETS = [60, 80, 90, 100];
const TIME_PRESETS = [60, 90, 120, 180];

function timeToPct(curve, targetPct) {
  if (!curve || !curve.length) return 0;
  const hit = curve.find((c) => c.pct >= targetPct);
  return hit ? hit.t : null;
}

function pctAtTime(curve, targetMins) {
  if (!curve || !curve.length) return 100;
  let pct = curve[0].pct;
  for (const c of curve) {
    if (c.t <= targetMins) pct = c.pct;
    else break;
  }
  return pct;
}

// Water back on (EE water plan): the same stages and colors as the city map and the Water page
function WaterBack({ result, labels, time, go }) {
  const w = result.water;
  if (!w || !w.sites.length) return null;
  const back = w.restored ?? [];
  return (
    <section className="card">
      <div className="row between">
        <h3>Water back on: field plan (generators, technicians, manual pipes, grid repair)</h3>
        <a onClick={() => go("water")}>why →</a>
      </div>
      <WaterTimeline sites={w.sites} time={time} />
      {back.length > 0 && (
        <table className="table" style={{ marginTop: 10 }}>
          <thead><tr><th>Water back at</th><th>Place</th><th>Map until then</th><th>How</th></tr></thead>
          <tbody>
            {back.map((b) => {
              const s = result.status[b.node];
              const was = s && s.state !== "ok" && s.down_at <= b.at;
              const lost = b.kind === "power" ? `down from T+${s?.down_at}` : `no water from T+${s?.down_at}`;
              return (
                <tr key={b.node} className={b.at > time ? "future" : ""}>
                  <td className="mono">T + {b.at}m</td>
                  <td><b>{labels[b.node]}</b></td>
                  <td>{was ? lost : "tank was draining (back in time)"}</td>
                  <td>{b.by}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="hint">The map turns each area green at that minute. The crew chart below is the cyber repair (cleaning the controllers).</p>
    </section>
  );
}

export default function Recovery({ result, labels, crews, applyCrews, go, time }) {
  const [targetPct, setTargetPct] = useState(80);
  const [targetMins, setTargetMins] = useState(90);
  if (!result) {
    return (
      <div className="page">
        <h1>Recovery plan</h1>
        <section className="card empty">
          <div className="empty-icon"><Icon name="recovery" size={25} /></div>
          <p>Run a scenario on the <a onClick={() => go("twin")}>Digital Twin</a> page first.</p>
        </section>
      </div>
    );
  }

  const R = result.restoration;
  const end = planEnd(result);
  const options = (R.crew_options || []).map((o) => {
    const tTarget = timeToPct(o.curve, targetPct);
    const pctAtTarget = pctAtTime(o.curve, targetMins);
    return {
      ...o,
      time_to_target: tTarget,
      pct_at_target: pctAtTarget,
      meets: tTarget != null && tTarget <= targetMins,
    };
  });

  const currentTimeToTarget = timeToPct(R.curve, targetPct);
  const currentPctAtTarget = pctAtTime(R.curve, targetMins);
  const currentMeets = currentTimeToTarget != null && currentTimeToTarget <= targetMins;

  const recommended = options.find((o) => o.meets) || null;
  const bestOption = options.length ? options[options.length - 1] : null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Recovery plan</h1>
          <p className="muted">{R.crews} repair {R.crews === 1 ? "crew" : "crews"} · compromised nodes cleaned first to prevent re-infection, then isolated nodes reconnected</p>
        </div>
      </div>

      <WaterBack result={result} labels={labels} time={time} go={go} />

      {/* Interactive Recovery Goal & Crew Recommendation */}
      <section className="card">
        <h3>Crew Recommendation Calculator</h3>
        <div className="grid2">
          <div className="target-box">
            <div className="row between">
              <span className="muted">Target services to restore</span>
              <span className="target-num">{targetPct}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="100"
              step="5"
              value={targetPct}
              onChange={(e) => setTargetPct(+e.target.value)}
            />
            <div className="row wrap">
              {PCT_PRESETS.map((p) => (
                <button
                  key={p}
                  className={"chip-btn" + (targetPct === p ? " active" : "")}
                  onClick={() => setTargetPct(p)}
                >
                  {p}%
                </button>
              ))}
            </div>
          </div>

          <div className="target-box">
            <div className="row between">
              <span className="muted">Target repair time</span>
              <span className="target-num">{targetMins} min</span>
            </div>
            <input
              type="range"
              min="15"
              max="300"
              step="15"
              value={targetMins}
              onChange={(e) => setTargetMins(+e.target.value)}
            />
            <div className="row wrap">
              {TIME_PRESETS.map((m) => (
                <button
                  key={m}
                  className={"chip-btn" + (targetMins === m ? " active" : "")}
                  onClick={() => setTargetMins(m)}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>
        </div>

        {R.plan.length === 0 ? (
          <div className="sla-banner ok">
            <div><b>No repair crews needed</b> — all services are already operational.</div>
          </div>
        ) : recommended ? (
          <div className={"sla-banner " + (currentMeets ? "ok" : "warn")}>
            <div>
              <b>
                Recommended: {recommended.crews} {recommended.crews === 1 ? "crew" : "crews"}
              </b>
              <div className="muted" style={{ marginTop: 2 }}>
                Restores <b>{targetPct}%</b> of services in <b>{recommended.time_to_target} min</b> (within your {targetMins} min goal), and 100% in <b>{recommended.time_to_100} min</b>.
                {!currentMeets && (
                  <> Current {R.crews} {R.crews === 1 ? "crew reaches" : "crews reach"} only <b>{currentPctAtTarget}%</b> by {targetMins}m (needs {currentTimeToTarget}m for {targetPct}%).</>
                )}
              </div>
            </div>
            {R.crews !== recommended.crews ? (
              <button className="primary" onClick={() => applyCrews(recommended.crews)}>
                Apply {recommended.crews} {recommended.crews === 1 ? "crew" : "crews"}
              </button>
            ) : (
              <span className="status-pill normal">MEETS GOAL</span>
            )}
          </div>
        ) : (
          <div className="sla-banner fail">
            <div>
              <b>Goal ({targetPct}% in {targetMins}m) is not reachable even with 6 crews</b>
              <div className="muted" style={{ marginTop: 2 }}>
                With 6 crews you reach <b>{bestOption?.pct_at_target}%</b> at {targetMins}m, and <b>{targetPct}%</b> takes <b>{bestOption?.time_to_target}m</b>.
                {" "}Tip: isolate a switch on <a onClick={() => go("whatif")}>What-If</a> to reduce damage first.
              </div>
            </div>
            {R.crews < 6 && (
              <button className="primary" onClick={() => applyCrews(6)}>
                Use 6 crews
              </button>
            )}
          </div>
        )}
      </section>

      <div className="kpis four">
        <div className="kpi">
          <span>{targetPct}% back in</span>
          <b className={currentMeets ? "green" : "red"}>
            {currentTimeToTarget ?? "—"}<small>min (goal {targetMins}m)</small>
          </b>
        </div>
        <div className="kpi">
          <span>100% back in</span>
          <b>{R.time_to_100}<small>min</small></b>
        </div>
        <div className="kpi">
          <span>Repair jobs</span>
          <b>{R.plan.length}</b>
        </div>
        <div className="kpi">
          <span>Crews</span>
          <b>{R.crews}</b>
        </div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>% of services back over time</h3>
          <RecoveryCurve curve={R.curve} end={end} targetPct={targetPct} targetMins={targetMins} />
        </section>
        <section className="card">
          <h3>Crew schedule</h3>
          <CrewGantt plan={R.plan} crews={R.crews} end={end} labels={labels} />
          <p className="hint">Tip: adjust your target above or pick a crew count from the comparison table below.</p>
        </section>
      </div>

      {options.length > 0 && R.plan.length > 0 && (
        <section className="card">
          <h3>Crew comparison (1–6 crews)</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Crews</th>
                <th>Time to {targetPct}%</th>
                <th>Restored at {targetMins}m</th>
                <th>100% back</th>
                <th>Goal status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {options.map((o) => {
                const isRec = recommended && o.crews === recommended.crews;
                const isCur = o.crews === R.crews;
                return (
                  <tr key={o.crews} className={isRec ? "best" : ""}>
                    <td>
                      <b>{o.crews} {o.crews === 1 ? "crew" : "crews"}</b>
                      {isRec && <span className="tag">Recommended</span>}
                    </td>
                    <td className="mono"><b>{o.time_to_target}m</b></td>
                    <td className="mono">{o.pct_at_target}%</td>
                    <td className="mono">{o.time_to_100}m</td>
                    <td>
                      <span className={o.meets ? "green" : "muted"}>
                        {o.meets ? "Meets goal" : `+${o.time_to_target - targetMins}m over`}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {isCur ? (
                        <span className="tag">Active</span>
                      ) : (
                        <button className="ghost small" onClick={() => applyCrews(o.crews)}>
                          Use {o.crews}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h3>Step by step</h3>
        <table className="table">
          <thead><tr><th>#</th><th>Time</th><th>Crew</th><th>Action</th><th>Component</th><th>Service value</th></tr></thead>
          <tbody>
            {R.plan.map((p, i) => (
              <tr key={p.node}>
                <td>{i + 1}</td>
                <td className="mono">{p.start}–{p.end}m</td>
                <td>Crew {p.crew}</td>
                <td>{p.action}</td>
                <td><b>{labels[p.node]}</b></td>
                <td>{p.restores_value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
