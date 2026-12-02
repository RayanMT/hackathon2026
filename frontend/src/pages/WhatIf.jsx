import Icon from "../components/Icon";
import { useState } from "react";
import { simulate, TYPE } from "../lib";

// Compare: "do nothing" vs "isolate X" – and let the computer find the best X
export default function WhatIf({ graph, attacked, crews, labels, go }) {
  const [candidate, setCandidate] = useState("");
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);

  const options = graph.nodes.filter((n) => n.type !== "service" && !attacked.includes(n.id));

  const summary = (label, r) => ({
    label,
    impact: r.impact_score,
    lost: r.services_lost.length,
    t80: r.restoration.time_to_80,
    t100: r.restoration.time_to_100,
    lostNames: r.services_lost.map((s) => labels[s]).join(", ") || "none",
  });

  async function compare() {
    setBusy(true);
    const base = await simulate(attacked, [], crews);
    const out = [summary("Do nothing", base)];
    if (candidate) out.push(summary("Isolate " + labels[candidate], await simulate(attacked, [candidate], crews)));
    setRows(out); setBusy(false);
  }

  async function findBest() {
    setBusy(true);
    const base = await simulate(attacked, [], crews);
    const tries = await Promise.all(options.map(async (n) => ({ n, r: await simulate(attacked, [n.id], crews) })));
    tries.sort((a, b) => a.r.impact_score - b.r.impact_score || a.r.restoration.time_to_100 - b.r.restoration.time_to_100);
    setCandidate(tries[0].n.id);
    setRows([summary("Do nothing", base), ...tries.slice(0, 3).map((t, i) => summary((i === 0 ? "⭐ " : "") + "Isolate " + t.n.label, t.r))]);
    setBusy(false);
  }

  if (!attacked.length) {
    return (
      <div className="page">
        <h1>What-If</h1>
        <section className="card empty">
          <div className="empty-icon"><Icon name="whatif" size={25} /></div>
          <p>First choose what is attacked on the <a onClick={() => go("twin")}>Digital Twin</a> page.</p>
        </section>
      </div>
    );
  }

  const best = rows && Math.min(...rows.map((r) => r.impact));
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>What-If</h1>
          <p className="muted">Attack on: {attacked.map((a) => labels[a]).join(", ")} · {crews} repair crews</p>
        </div>
      </div>

      <section className="card">
        <h3>What happens if we disconnect…</h3>
        <div className="row wrap">
          <select value={candidate} onChange={(e) => setCandidate(e.target.value)}>
            <option value="">– choose a component –</option>
            {options.map((n) => <option key={n.id} value={n.id}>{TYPE[n.type].icon} {n.label}</option>)}
          </select>
          <button className="primary" onClick={compare} disabled={busy}>Compare</button>
          <span className="muted">or</span>
          <button className="ghost" onClick={findBest} disabled={busy}><Icon name="search" size={15} />Find the best component to isolate</button>
        </div>
      </section>

      {rows && (
        <section className="card">
          <h3>Results</h3>
          <table className="table">
            <thead>
              <tr><th>Option</th><th>Impact</th><th>Services lost</th><th>80% back</th><th>Full recovery</th><th>Which services</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className={r.impact === best && rows.length > 1 ? "best" : ""}>
                  <td><b>{r.label.startsWith("⭐ ") ? (
                    <><span role="img" aria-label="Recommended option"><Icon name="star" size={14} /></span> {r.label.slice("⭐ ".length)}</>
                  ) : r.label}</b></td>
                  <td className={r.impact >= 50 ? "red" : r.impact > 0 ? "orange" : "green"}><b>{r.impact}%</b></td>
                  <td>{r.lost}</td>
                  <td>{r.t80} min</td>
                  <td>{r.t100} min</td>
                  <td className="muted">{r.lostNames}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
