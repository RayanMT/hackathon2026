import { RecoveryCurve, CrewGantt } from "../components/Charts";
import WaterTimeline from "../components/WaterTimeline";
import { planEnd } from "../lib";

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

export default function Recovery({ result, labels, crews, go, time }) {
  if (!result) {
    return (
      <div className="page">
        <h1>Recovery plan</h1>
        <section className="card empty">
          <div className="empty-icon">🛠️</div>
          <p>Run a scenario on the <a onClick={() => go("twin")}>Digital Twin</a> page first.</p>
        </section>
      </div>
    );
  }
  const R = result.restoration;
  const end = planEnd(result);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Recovery plan</h1>
          <p className="muted">{crews} repair crews · most important services first</p>
        </div>
      </div>

      <WaterBack result={result} labels={labels} time={time} go={go} />

      <div className="kpis four">
        <div className="kpi"><span>80% back in</span><b className="green">{R.time_to_80}<small>min</small></b></div>
        <div className="kpi"><span>100% back in</span><b>{R.time_to_100}<small>min</small></b></div>
        <div className="kpi"><span>Repair jobs</span><b>{R.plan.length}</b></div>
        <div className="kpi"><span>Crews</span><b>{R.crews}</b></div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>% of services back over time</h3>
          <RecoveryCurve curve={R.curve} end={end} />
        </section>
        <section className="card">
          <h3>Crew schedule</h3>
          <CrewGantt plan={R.plan} crews={R.crews} end={end} labels={labels} />
          <p className="hint">Tip: change the number of crews on the Digital Twin page and run again.</p>
        </section>
      </div>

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
