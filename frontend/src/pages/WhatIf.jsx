import { useEffect, useState } from "react";
import Icon from "../components/Icon";
import { BYPASS_LABELS, MANUAL_BYPASSES, recommendWhatIf, simulate, TYPE } from "../lib";

function sameSet(a = [], b = []) {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

function formatMin(v) {
  return v == null ? "—" : `${v} min`;
}

// Compare custom multi-component/bypass scenarios OR ask the backend to find the best mitigation
export default function WhatIf({
  graph,
  attacked,
  isolated = [],
  bypasses = [],
  crews,
  labels,
  feed,
  applyWhatIf,
  go,
}) {
  const [selectedIso, setSelectedIso] = useState([]);
  const [selectedBypasses, setSelectedBypasses] = useState([]);
  const [testCrews, setTestCrews] = useState(crews);
  const [pickNode, setPickNode] = useState("");
  const [maxIsolations, setMaxIsolations] = useState(2);
  const [includeBypasses, setIncludeBypasses] = useState(true);

  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [appliedInfo, setAppliedInfo] = useState(null);

  const attackTimes = feed?.report ? (feed.attackTimesSoFar || {}) : {};
  const hasFeedTimes = Object.keys(attackTimes).length > 0;
  const attackedKey = attacked.map((id) => `${id}@${attackTimes[id] ?? 0}`).join(",");

  useEffect(() => {
    setTestCrews(crews);
  }, [crews]);

  useEffect(() => {
    setSelectedIso((prev) => prev.filter((id) => !attacked.includes(id)));
    setRows(null);
    setMeta("");
    setErr("");
    setAppliedInfo(null);
  }, [attackedKey]);

  const options = graph.nodes.filter((n) => n.type !== "service" && !attacked.includes(n.id));
  const availableToAdd = options.filter((n) => !selectedIso.includes(n.id));

  const toRow = (key, title, isoList, bypList, rowCrews, r) => ({
    key,
    title,
    isolated: isoList,
    manual_bypasses: bypList,
    crews: rowCrews,
    impact: r.impact_score,
    lost: r.services_lost.length,
    t80: r.restoration ? r.restoration.time_to_80 : r.time_to_80,
    t100: r.restoration ? r.restoration.time_to_100 : r.time_to_100,
    lostNames: r.services_lost.map((s) => labels[s] || s).join(", ") || "none",
  });

  function addComponent(id) {
    if (!id || selectedIso.includes(id)) return;
    setSelectedIso([...selectedIso, id]);
    setPickNode("");
  }

  function removeComponent(id) {
    setSelectedIso(selectedIso.filter((x) => x !== id));
  }

  function toggleCustomBypass(id) {
    setSelectedBypasses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function loadCurrentSetup() {
    setSelectedIso(isolated.filter((id) => !attacked.includes(id)));
    setSelectedBypasses([...bypasses]);
    setTestCrews(crews);
  }

  function clearCustom() {
    setSelectedIso([]);
    setSelectedBypasses([]);
    setTestCrews(crews);
  }

  async function compareCustom() {
    setBusy(true);
    setErr("");
    setAppliedInfo(null);
    try {
      const base = await simulate(attacked, [], testCrews, attackTimes, []);
      const out = [toRow("base", "Do nothing", [], [], testCrews, base)];

      const hasCurrent = isolated.length > 0 || bypasses.length > 0;
      if (hasCurrent) {
        const cur = await simulate(attacked, isolated, crews, attackTimes, bypasses);
        out.push(toRow("current", "Current map setup", isolated, bypasses, crews, cur));
      }

      if (selectedIso.length > 0 || selectedBypasses.length > 0 || testCrews !== crews) {
        const custom = await simulate(attacked, selectedIso, testCrews, attackTimes, selectedBypasses);
        out.push(toRow("custom", "Custom scenario", selectedIso, selectedBypasses, testCrews, custom));
      }

      setRows(out);
      setMeta("Custom comparison" + (hasFeedTimes ? " · synced with Live Feed timeline" : ""));
    } catch (e) {
      setErr(e.message || "Simulation failed");
    } finally {
      setBusy(false);
    }
  }

  async function findBest() {
    setBusy(true);
    setErr("");
    setAppliedInfo(null);
    try {
      const data = await recommendWhatIf(attacked, {
        isolated,
        manualBypasses: bypasses,
        attackTimes,
        crews: testCrews,
        maxIsolations,
        includeBypasses,
        topK: 5,
      });

      const out = [
        toRow("base", "Do nothing", [], [], testCrews, data.baseline),
      ];
      if (data.current) {
        out.push(
          toRow("current", "Current map setup", data.current.isolated, data.current.manual_bypasses, testCrews, data.current)
        );
      }
      data.recommendations.forEach((rec, i) => {
        const prefix = i === 0 ? "⭐ Best recommendation" : `Option #${i + 1}`;
        out.push(
          toRow(`rec-${i}`, prefix, rec.isolated, rec.manual_bypasses, testCrews, rec)
        );
      });

      if (data.recommendations[0]) {
        setSelectedIso(data.recommendations[0].isolated);
        setSelectedBypasses(data.recommendations[0].manual_bypasses);
      }

      setRows(out);
      setMeta(
        `Evaluated ${data.evaluated_count} scenarios on backend` +
        (hasFeedTimes ? " · synced with Live Feed timeline" : "")
      );
    } catch (e) {
      setErr(e.message || "Recommendation failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleApply(row) {
    if (!applyWhatIf) return;
    await applyWhatIf(row.isolated, row.manual_bypasses, row.crews);
    setAppliedInfo(row);
  }

  if (!attacked.length) {
    return (
      <div className="page">
        <h1>What-If</h1>
        <section className="card empty">
          <div className="empty-icon"><Icon name="whatif" size={25} /></div>
          <p>
            First choose what is attacked on the <a onClick={() => go("twin")}>Digital Twin</a> or{" "}
            <a onClick={() => go("feed")}>Data Feed</a> page.
          </p>
        </section>
      </div>
    );
  }

  const bestImpact = rows && Math.min(...rows.map((r) => r.impact));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>What-If</h1>
          <p className="muted">
            Attack on: {attacked.map((a) => labels[a] || a).join(", ")} · {crews} repair crews
            {hasFeedTimes && " · Live Feed staggered timing active"}
          </p>
        </div>
        <div className="crews">
          <span>Test crews</span>
          <span className="stepper">
            <button onClick={() => setTestCrews(Math.max(1, testCrews - 1))} disabled={busy}>−</button>
            <b>{testCrews}</b>
            <button onClick={() => setTestCrews(Math.min(6, testCrews + 1))} disabled={busy}>+</button>
          </span>
        </div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>⭐ Auto-Find Best Strategy (Backend Optimizer)</h3>
          <p className="hint" style={{ marginTop: 0 }}>
            Tests single or paired component isolations and optional air-gapped field bypasses in one fast backend pass.
          </p>
          <div className="row wrap" style={{ marginBottom: 12 }}>
            <label className="muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Max isolations:
              <select
                value={maxIsolations}
                onChange={(e) => setMaxIsolations(Number(e.target.value))}
                disabled={busy}
              >
                <option value={1}>1 component</option>
                <option value={2}>Up to 2 components</option>
              </select>
            </label>
            <label className="muted" style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeBypasses}
                onChange={(e) => setIncludeBypasses(e.target.checked)}
                disabled={busy}
              />
              Include manual field bypasses
            </label>
          </div>
          <button className="primary" onClick={findBest} disabled={busy}>
            {busy ? "Searching scenarios…" : "⭐ Find best mitigation strategy"}
          </button>
        </section>

        <section className="card">
          <div className="row between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Build Custom Scenario</h3>
            <div className="row">
              {(isolated.length > 0 || bypasses.length > 0) && (
                <button className="ghost small" onClick={loadCurrentSetup} disabled={busy}>
                  Load current map
                </button>
              )}
              {(selectedIso.length > 0 || selectedBypasses.length > 0) && (
                <button className="ghost small" onClick={clearCustom} disabled={busy}>
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="row wrap" style={{ marginBottom: 8 }}>
            <select
              value={pickNode}
              onChange={(e) => addComponent(e.target.value)}
              disabled={busy || !availableToAdd.length}
            >
              <option value="">+ Add component to isolate…</option>
              {availableToAdd.map((n) => (
                <option key={n.id} value={n.id}>
                  {TYPE[n.type]?.icon || "•"} {n.label}
                </option>
              ))}
            </select>
            <button className="primary" onClick={compareCustom} disabled={busy}>
              Compare
            </button>
          </div>

          <div className="chips" style={{ minHeight: 24, marginBottom: 10 }}>
            {selectedIso.length === 0 ? (
              <span className="hint">No components selected to isolate</span>
            ) : (
              selectedIso.map((id) => (
                <span key={id} className="chip gray" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {labels[id] || id}
                  <button
                    onClick={() => removeComponent(id)}
                    style={{ background: "none", border: 0, color: "#94a3b8", padding: 0, lineHeight: 1 }}
                    title="Remove"
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".06em" }}>
              Air-Gapped Manual Field Bypasses
            </span>
            {MANUAL_BYPASSES.map((b) => (
              <label
                key={b.id}
                style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12.5, cursor: "pointer" }}
              >
                <input
                  type="checkbox"
                  checked={selectedBypasses.includes(b.id)}
                  onChange={() => toggleCustomBypass(b.id)}
                  disabled={busy}
                  style={{ marginTop: 2 }}
                />
                <span>
                  <b>{b.label}</b>
                  <span className="muted" style={{ display: "block", fontSize: 11 }}>{b.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      </div>

      {err && (
        <section className="card" style={{ borderColor: "var(--red)", color: "#fca5a5" }}>
          {err}
        </section>
      )}

      {appliedInfo && (
        <section className="card" style={{ borderColor: "var(--green)", background: "#052e16" }}>
          <div className="row between wrap">
            <span>
              <b>✓ Applied "{appliedInfo.title}"</b> to the active simulation
              {appliedInfo.isolated.length > 0 && ` · Isolated: ${appliedInfo.isolated.map((id) => labels[id] || id).join(", ")}`}
              {appliedInfo.manual_bypasses.length > 0 && ` · Bypasses: ${appliedInfo.manual_bypasses.map((id) => BYPASS_LABELS[id] || id).join(", ")}`}
            </span>
            <div className="row">
              <a onClick={() => go("twin")}>View Digital Twin</a>
              <span className="muted">·</span>
              <a onClick={() => go("citymap")}>View Be'er Sheva Map</a>
              <span className="muted">·</span>
              <a onClick={() => go("recovery")}>View Recovery</a>
            </div>
          </div>
        </section>
      )}

      {rows && (
        <section className="card">
          <div className="row between wrap" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Results</h3>
            {meta && <span className="muted">{meta}</span>}
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Actions</th>
                <th>Impact</th>
                <th>Services lost</th>
                <th>80% back</th>
                <th>Full recovery</th>
                <th>Which services</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isActive =
                  sameSet(r.isolated, isolated) &&
                  sameSet(r.manual_bypasses, bypasses) &&
                  r.crews === crews;
                return (
                  <tr key={r.key} className={r.impact === bestImpact && rows.length > 1 ? "best" : ""}>
                    <td>
                      <b>{r.title}</b>
                      {r.crews !== crews && (
                        <div className="muted" style={{ fontSize: 11 }}>{r.crews} crews</div>
                      )}
                    </td>
                    <td>
                      {r.isolated.length === 0 && r.manual_bypasses.length === 0 ? (
                        <span className="muted">None</span>
                      ) : (
                        <div className="chips" style={{ margin: 0 }}>
                          {r.isolated.map((id) => (
                            <span key={id} className="chip gray">Isolate: {labels[id] || id}</span>
                          ))}
                          {r.manual_bypasses.map((id) => (
                            <span
                              key={id}
                              className="chip"
                              style={{ background: "#0c4a6e", color: "#bae6fd" }}
                            >
                              🔧 {BYPASS_LABELS[id] || id}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className={r.impact >= 50 ? "red" : r.impact > 0 ? "orange" : "green"}>
                      <b>{r.impact}%</b>
                    </td>
                    <td>{r.lost}</td>
                    <td>{formatMin(r.t80)}</td>
                    <td>{formatMin(r.t100)}</td>
                    <td className="muted">{r.lostNames}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button
                        className={isActive ? "ghost small" : "primary"}
                        style={isActive ? undefined : { padding: "5px 10px", fontSize: 12 }}
                        onClick={() => handleApply(r)}
                        disabled={isActive || busy}
                      >
                        {isActive ? "✓ Active" : "Apply"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
