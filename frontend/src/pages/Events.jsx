import Icon from "../components/Icon";
import { STATE } from "../lib";

export default function Events({ result, labels, time, go }) {
  if (!result) {
    return (
      <div className="page">
        <h1>Event log</h1>
        <section className="card empty">
          <div className="empty-icon"><Icon name="events" size={25} /></div>
          <p>Run a scenario on the <a onClick={() => go("twin")}>Digital Twin</a> page first.</p>
        </section>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Event log</h1>
          <p className="muted">Everything that fails if nobody reacts, green "WATER BACK" rows from the EE water plan, and "PRESSED" rows for the minute you opened a manual pipe / chlorination · faded rows are still in the future (T + {time} min)</p>
        </div>
      </div>
      <section className="card">
        <table className="table">
          <thead><tr><th>Time</th><th>Component</th><th>What happened</th><th>State</th></tr></thead>
          <tbody>
            {result.events.map((e, i) => {
              const st = e.state ?? result.status[e.node].state;
              return (
                <tr key={i} className={e.t > time ? "future" : ""}>
                  <td className="mono">T + {e.t}m</td>
                  <td><b>{labels[e.node] ?? e.label}</b></td>
                  <td>{e.event}</td>
                  <td><span className="badge" style={{ background: STATE[st].color }}>{STATE[st].text}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
