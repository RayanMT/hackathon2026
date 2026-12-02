import Icon from "../components/Icon";
import { useEffect, useState } from "react";
import { fetchWaterScenarios, fetchWaterScenario, fetchWaterFromMap, fetchWaterFeed, feedAttackTimes } from "../lib";
import WaterTimeline from "../components/WaterTimeline";
import ResourceWhatIf from "../components/ResourceWhatIf";
import "../water.css";

// The team's manual buttons on the Be'er Sheva Map
const BYPASS_NAMES = {
  valve_south_to_north: "Manual Pipe: South -> North",
  valve_north_to_south: "Manual Pipe: North -> South",
  manual_chlorination: "Manual Chlorination",
};

const CAUSE = {
  normal: "Normal",
  power_outage: "Power outage",
  power_isolated: "No power: the substation was isolated on purpose",
  isolated: "Controller was isolated on purpose",
  stopped_by_command: "Stopped by command (check if authorized)",
  motor_fault: "Motor, contactor or wiring fault",
  mechanical_fault: "Closed valve or mechanical fault",
  abnormal_voltage: "Abnormal voltage",
  abnormal_current: "Abnormal current",
  sensor_lost: "Chlorine sensor is not reliable",
  marked: "Marked directly on the map",
  tank_hacked: "The tank's controller was attacked (it can close the valve)",
  unknown: "Not clear, check on site",
};

// Things to check on site. We do not know which one is true.
const POSSIBLE_REASONS = {
  power_outage: ["Attack on the power substation", "Power grid fault", "Breaker or cable problem at the station"],
  power_isolated: ["Isolated to stop an attack", "Planned maintenance", "Isolated by mistake"],
  isolated: ["Isolated to stop an attack", "Planned maintenance", "Isolated by mistake"],
  stopped_by_command: ["Authorized stop (maintenance)", "Operator mistake", "Someone took over the controller or SCADA"],
  motor_fault: ["Contactor did not close", "Protection tripped", "Broken wire or motor"],
  mechanical_fault: ["Closed or stuck valve", "Broken pump or coupling", "Pump running without water"],
  sensor_lost: ["Sensor was attacked", "Lost communication", "Broken sensor"],
  marked: ["Closed valve", "Wrong level reading", "Real damage"],
  tank_hacked: ["Outlet valve closed by the attacker", "Level sensor faked", "Drain valve opened"],
  unknown: ["More than one cause at the same time", "Wrong or missing measurement", "A fault that is not in our list"],
};

// "Water until" for one row, with the Event Log time when it is not the same number
function until(s) {
  if (s.map_safe) return `safe: ${s.job?.donor ? "pipe open" : "chlorination on"}`;
  const extra = [];
  if (s.hospital_at != null && s.hospital_at !== s.empty) extra.push(`hospital T+${s.hospital_at}`);
  if (s.log_at !== s.empty) extra.push(`Event Log T+${s.log_at}`);
  const main = s.cause === "sensor_lost" ? `quality T+${s.empty}` : `T+${s.empty}`;
  return extra.length ? `${main} (${extra.join(", ")})` : main;
}

const T = (m) => (m === null || m === undefined ? "–" : `T+${m}`);

// Tank volume on the scenario clock: do nothing vs. our plan
function TankChart({ forecast, time }) {
  const W = 520, H = 190, P = 34;
  const maxT = forecast.do_nothing.length - 1;
  const maxV = Math.max(...forecast.do_nothing, ...forecast.with_plan, 1);
  const x = (t) => P + (t / maxT) * (W - P - 10);
  const y = (v) => H - P - (v / maxV) * (H - P - 10);
  const path = (list) => list.map((v, t) => `${t ? "L" : "M"}${x(t)},${y(v)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart">
      {[0, maxV / 2, maxV].map((v) => (
        <text key={v} x={P - 6} y={y(v) + 3} className="chart-txt" textAnchor="end">{Math.round(v)}</text>
      ))}
      <line x1={P} x2={P} y1={10} y2={H - P} className="chart-axis" />
      <line x1={P} x2={W - 10} y1={H - P} y2={H - P} className="chart-axis" />
      <path d={path(forecast.do_nothing)} fill="none" stroke="var(--red)" strokeWidth="2.5" strokeDasharray="6 4" />
      <path d={path(forecast.with_plan)} fill="none" stroke="var(--green)" strokeWidth="2.5" />
      {time !== null && <line x1={x(time)} x2={x(time)} y1={10} y2={H - P} stroke="var(--muted)" strokeDasharray="2 3" />}
      <text x={P} y={H - 12} className="chart-txt">T+0</text>
      <text x={W - 10} y={H - 12} className="chart-txt" textAnchor="end">T+{maxT} min</text>
    </svg>
  );
}

export default function Water(props) {
  const { attacked, isolated, bypasses = [], result, crews, time, labels, go, feed, toggleBypass } = props;
  // open a manual pipe / chlorination from this page (same as its button on the Be'er Sheva Map)
  const openNow = source => source === "map" && toggleBypass ? (valve) => { if (!bypasses.includes(valve)) toggleBypass(valve); } : undefined;
  const [scenarios, setScenarios] = useState([]);
  const [source, setSource] = useState("map"); // "map" or a scenario name
  const [report, setReport] = useState(null);
  const [error, setError] = useState(false);
  const [picked, setPicked] = useState(null);
  const [diagnosis, setDiagnosis] = useState([]);

  useEffect(() => { fetchWaterScenarios().then(setScenarios).catch(() => setError(true)); }, []);

  useEffect(() => {
    let old = false;
    setError(false);
    if (source === "map" && result?.water) { setReport(result.water); return; }    // the plan that is on the map
    setReport(null);
    if (source === "map" && !result) return;
    const scenario = { attacked, isolated, bypasses, attackTimes: feed?.report ? feedAttackTimes(feed) : {} };
    const load = source === "map" ? fetchWaterFromMap(result, crews, scenario) : fetchWaterScenario(source);
    load.then((r) => { if (!old) setReport(r); }).catch(() => { if (!old) setError(true); });
    return () => { old = true; };
  }, [source, result, crews]);

  // Data Feed: diagnose the pumps from their measurements
  const lines = feed?.report?.lines;
  useEffect(() => {
    let old = false;
    setDiagnosis([]);
    if (lines) fetchWaterFeed(lines).then((d) => { if (!old) setDiagnosis(d); }).catch(() => {});
    return () => { old = true; };
  }, [lines]);

  const sites = report?.sites ?? [];
  const soroka = sites.find((s) => s.kind === "soroka" || s.kind === "tank_attack");
  // Soroka: when its tank is empty, and when the hospital itself has no water
  const sorokaRows = sites.filter((s) => s.hospital_at != null);
  const tankRows = sorokaRows.filter((s) => (s.node ?? s.id) === "water_tank");
  const tankEmpty = tankRows.length ? Math.min(...tankRows.map((s) => s.empty)) : null;
  const hospitalDry = sorokaRows.length ? Math.min(...sorokaRows.map((s) => s.hospital_at)) : null;
  const S = sites.find((s) => s.id === picked) ?? sites[0];
  const now = source === "map" ? time : null; // prepared scenarios have no clock on the screen
  // water quality is not "no water"
  const dry = sites.filter((s) => s.kind !== "treatment" && s.cause !== "sensor_lost" && !s.map_safe);
  const first = dry.length ? Math.min(...dry.map((s) => s.empty)) : null;
  const R = report?.resources;
  const shownDiagnosis = diagnosis.filter((d) => d.minute <= (feed?.cursor ?? 0));

  return (
    <div className="page water-page">
      <div className="page-head">
        <div>
          <h1>Water decisions</h1>
          <p className="muted">Who to help first, with what, and until when · example values, not real city data</p>
        </div>
      </div>

      <section className="card">
        <h3>Scenario</h3>
        <div className="row wrap">
          <button className={source === "map" ? "primary" : "ghost"} onClick={() => setSource("map")}><Icon name="citymap" size={15} />From the map</button>
          {scenarios.map((s) => (
            <button key={s.name} className={source === s.name ? "primary" : "ghost"} onClick={() => setSource(s.name)}>{s.title}</button>
          ))}
        </div>
        {source !== "map" && <p className="hint">Prepared example for one site. It is not on the map, so the Event Log does not show it.</p>}
        {source === "map" && result && (
          <div className="chips">
            {attacked.map((id) => <span key={id} className="chip red"><Icon name="target" size={14} />{labels[id]}</span>)}
            {isolated.map((id) => <span key={id} className="chip gray"><Icon name="isolate" size={14} />{labels[id]}</span>)}
            {bypasses.map((id) => <span key={id} className="chip green"><Icon name="wrench" size={14} />{BYPASS_NAMES[id] ?? id} (open)</span>)}
          </div>
        )}
      </section>

      {error && <section className="card warn"><p>Could not load the water model. Is the backend running?</p></section>}
      {source === "map" && !result && (
        <section className="card empty">
          <div className="empty-icon"><Icon name="water" size={25} /></div>
          <p>Run a scenario on the <a onClick={() => go("twin")}>Digital Twin</a> page, or choose a prepared scenario above.</p>
        </section>
      )}

      {source === "map" && result?.water && <ResourceWhatIf {...props} />}

      {report && sites.length > 0 && (
        <section className="card">
          <h3>At a glance: who is OK and who is late</h3>
          <WaterTimeline sites={sites} time={now} picked={S?.id} onPick={setPicked} onPress={openNow(source)} />
        </section>
      )}

      {report && (
        <>
          <section className={"card" + (sites.length ? " warn" : "")}>
            <h3>Recommendations (by priority)</h3>
            {sites.length === 0 && <b>All pumps work. The water supply is stable</b>}
            {report.soroka_risk && <p><Icon name="hospital" size={16} /> <b>Soroka at risk</b>: {report.soroka_risk.advice}</p>}
            <ol>
              {sites.map((s) => <li key={s.id}><b>{s.name}</b>: {s.advice}</li>)}
            </ol>
            {report.notes.map((n) => <p key={n}><Icon name="warning" size={15} /> {n}</p>)}
          </section>

          {sites.length > 0 && (
            <>
              <div className="kpis four">
                <div className="kpi"><span>Soroka tank empty</span>
                  <b className={tankEmpty !== null ? "red" : report.soroka_risk || hospitalDry !== null ? "orange" : "green"}>
                    {tankEmpty !== null ? T(tankEmpty) : report.soroka_risk ? "at risk" : hospitalDry !== null ? "check" : "safe"}
                    {hospitalDry !== null && <small>hospital {T(hospitalDry)}</small>}</b></div>
                <div className="kpi"><span>Soroka fix ready</span>
                  <b className="green">{soroka ? T(soroka.ready) : "–"}</b></div>
                <div className="kpi"><span>First place without water</span><b className="orange">{T(first)}</b></div>
                <div className="kpi"><span>Generators / teams</span><b>{R.generators_used}/{R.generators}<small>· {R.teams} teams</small></b></div>
              </div>

              <section className="card">
                <h3>All places (click a row for details)</h3>
                <table className="table">
                  <thead><tr><th>#</th><th>Place</th><th>Stopped</th><th>Water until</th><th>Fix ready</th><th>Margin</th><th>Half demand from</th><th>Tankers</th></tr></thead>
                  <tbody>
                    {sites.map((s) => (
                      <tr key={s.id} className={s.id === S.id ? "best" : ""} onClick={() => setPicked(s.id)} style={{ cursor: "pointer" }}>
                        <td>{s.priority}</td>
                        <td><b>{s.name}</b></td>
                        <td className="mono">{T(s.fault)}</td>
                        <td className="mono">{until(s)}</td>
                        <td className="mono">{T(s.ready)}{s.job?.type === "manual" && !s.map_safe && s.job.late_press == null ? " if pressed"
                          : s.map_safe && s.job?.pressed_at != null ? ` (pressed ${T(s.job.pressed_at)})` : ""}</td>
                        {s.job?.type === "manual" && !s.map_safe && s.job.late_press == null
                          ? <td className={now != null && now > s.empty - s.job.duration ? "red" : "orange"}>
                              {now != null && now > s.empty - s.job.duration ? "missed, " : ""}by T+{s.empty - s.job.duration}
                              {openNow(source) && <button className="ghost small open-now"
                                onClick={(e) => { e.stopPropagation(); openNow(source)(s.job.manual); }}>
                                {now != null && now > s.empty - s.job.duration ? "Open now (late)" : "Open now"}</button>}</td>
                          : s.tankers?.spare && !s.in_time
                            ? <td className="orange">covered by spare tankers</td>
                            : <td className={s.in_time ? "green" : "red"}>{s.kind === "check" ? "check" : s.late_gap ? `pressed late T+${s.job.late_press}: ${s.late_gap.what} T+${s.late_gap.from}–T+${s.late_gap.to} (${s.late_gap.minutes} min)${s.late_gap.help.length ? "" : ", nothing can save it"}`
                              : s.job?.late_press != null ? `pressed late T+${s.job.late_press}` : s.margin === null ? "no fix" : `${s.margin} min`}</td>}
                        <td className="mono">{s.reduction ? (s.reduction.start === s.fault ? `now (${T(s.fault)})` : T(s.reduction.start)) : "–"}</td>
                        <td>{!s.tankers ? "–" : s.tankers.spare ? `spare at hospital, ${s.tankers.m3} m³ from ${T(s.tankers.from)}`
                          : `${s.tankers.count}: order ${s.tankers.order_by <= s.fault ? "now" : "by " + T(s.tankers.order_by)}, arrive ${T(s.tankers.from)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <div className="grid2">
                <section className="card">
                  <h3>Why: {S.name}</h3>
                  <p>{CAUSE[S.cause]} · {T(S.fault)}</p>
                  <b>Possible reasons (to check, not proven)</b>
                  <ul>{(POSSIBLE_REASONS[S.cause] ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
                  <b>Why this decision</b>
                  <ul>{S.why.map((r) => <li key={r}>{r}</li>)}</ul>
                </section>
                <section className="card">
                  <h3>Tank volume (m³): {S.name}</h3>
                  {S.forecast ? (
                    <>
                      <TankChart forecast={S.forecast} time={now} />
                      <p className="hint"><span className="red">- - do nothing</span> · <span className="green">— with the plan</span></p>
                      {now !== null && (
                        <p>Calculated at {T(now)}: <b className="red">{S.forecast.do_nothing[now]} m³</b> if we do nothing, <b className="green">{S.forecast.with_plan[now]} m³</b> with the plan</p>
                      )}
                      <p className="hint">Calculated from the water balance, not measured.</p>
                    </>
                  ) : <p className="muted">{S.kind === "treatment" ? "This place is about water quality, not volume." : S.kind === "check" ? "Not calculated: the real state is not known."
                    : S.kind === "tank_attack" ? `The water is still in the tank. The valve is closed until it is opened by hand (T+${S.ready}).`
                    : "No tank at this place."}</p>}
                </section>
              </div>

              <section className="card">
                <h3>Options: {S.name}</h3>
                <table className="table">
                  <thead><tr><th>Action</th><th>Ready at</th><th>Result</th></tr></thead>
                  <tbody>
                    {S.options.map((o) => (
                      <tr key={o.action} className={S.job?.action === o.action ? "best" : ""}>
                        <td><b>{o.action}</b></td>
                        <td className="mono">{T(o.ready)}</td>
                        <td>{o.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </>
          )}
        </>
      )}

      {lines && (
        <section className="card">
          <h3>Diagnosis from the Data Feed (line {feed.cursor})</h3>
          {shownDiagnosis.length === 0 && <p className="green">All measured pumps are normal</p>}
          <ul>
            {shownDiagnosis.map((d) => (
              <li key={d.asset + d.minute}>{T(d.minute)} · <b>{d.label}</b>: {CAUSE[d.result] ?? d.result}</li>
            ))}
          </ul>
          <p className="hint">Found when the pump sends its next measurement, so it can be later than the real stop.</p>
        </section>
      )}
    </div>
  );
}
