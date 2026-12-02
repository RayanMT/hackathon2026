import Icon from "../components/Icon";
import { RecoveryCurve, CrewGantt } from "../components/Charts";
import { planEnd } from "../lib";

export default function Recovery({ result, labels, crews, go }) {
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
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Recovery plan</h1>
          <p className="muted">{crews} repair crews · most important services first</p>
        </div>
      </div>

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
