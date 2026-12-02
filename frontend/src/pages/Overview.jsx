import Icon from "../components/Icon";
import { TYPE, STATE, impactAt } from "../lib";
import ActionCards from "../components/ActionCards";

// Dashboard: the "big picture" of the city right now
export default function Overview(props) {
  const { graph, result, time, go } = props;
  const { pct, lost, services } = impactAt(graph, result, time);
  const counts = Object.keys(TYPE).map((k) => [k, graph.nodes.filter((n) => n.type === k).length]);
  const upcoming = result
    ? services
        .filter((s) => result.status[s.id].state !== "ok" && result.status[s.id].down_at > time)
        .sort((a, b) => result.status[a.id].down_at - result.status[b.id].down_at)
    : [];
  const R = result?.restoration;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="muted">Municipal water system – live status at T + {time} min</p>
        </div>
        <button className="primary" onClick={() => go("twin")}>
          {result ? "Open digital twin →" : <><Icon name="play" size={15} />Start a scenario</>}
        </button>
      </div>

      <ActionCards {...props} />

      <div className="kpis four">
        <div className="kpi"><span>Service impact</span>
          <b className={pct >= 50 ? "red" : pct > 0 ? "orange" : "green"}>{pct}%</b></div>
        <div className="kpi"><span>Services up</span>
          <b>{services.length - lost.length}<small>/{services.length}</small></b></div>
        <div className="kpi"><span>80% restored in</span>
          <b className="green">{R && R.time_to_80 != null ? R.time_to_80 : "–"}<small>{R && R.time_to_80 != null ? "min" : ""}</small></b></div>
        <div className="kpi"><span>Components</span>
          <b>{graph.nodes.length}</b></div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>Services to residents</h3>
          <div className="svc-list">
            {services.sort((a, b) => b.criticality - a.criticality).map((s) => {
              const down = lost.includes(s);
              const st = result?.status[s.id];
              return (
                <div key={s.id} className="svc">
                  <span className={"svc-dot " + (down ? "bad" : upcoming.includes(s) ? "warn" : "ok")} />
                  <span className="svc-name">{s.label}</span>
                  <span className="crit">{"●".repeat(s.criticality)}<span className="muted">{"●".repeat(5 - s.criticality)}</span></span>
                  <span className="svc-state">
                    {down ? STATE[st.state].text : upcoming.includes(s) ? `fails in ${st.down_at - time}m` : "OK"}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card">
          <h3>Infrastructure</h3>
          <div className="type-grid">
            {counts.map(([k, c]) => (
              <div key={k} className="type-box" style={{ "--accent": TYPE[k].color }}>
                <Icon name={k} size={19} /><b>{c}</b><small>{TYPE[k].name}</small>
              </div>
            ))}
          </div>
          <h3 style={{ marginTop: 18 }}>What to do next</h3>
          {!result && <p className="muted">No active scenario. Go to the Digital Twin page, pick a component to attack, and press Run.</p>}
          {result && (
            <ol className="next">
              {upcoming.length > 0 && <li><Icon name="warning" size={15} /> <b>{upcoming[0].label}</b> fails in {result.status[upcoming[0].id].down_at - time} min. Act before then.</li>}
              <li>Check <a onClick={() => go("whatif")}>What-If</a> to find the best component to isolate.</li>
              <li>Follow the <a onClick={() => go("recovery")}>Recovery plan</a>: first job is <b>{graph.nodes.find((n) => n.id === R.plan[0]?.node)?.label ?? "–"}</b>.</li>
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
