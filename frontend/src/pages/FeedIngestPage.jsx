import { useEffect, useMemo, useRef, useState } from "react";
import { STATE } from "../lib";

export default function FeedIngestPage({ result, labels, go, feed }) {
  const [rawText, setRawText] = useState("");
  const logBoxRef = useRef(null);

  const {
    presets, report, cursor, setCursor, streaming, setStreaming,
    speedMs, setSpeedMs, busy, err, detectionsSoFar,
    loadPreset, loadText, jumpNext,
  } = feed;

  // Auto-scroll live log terminal to the newest line
  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [cursor]);

  const visibleLines = useMemo(() => (report?.lines || []).slice(0, cursor), [report, cursor]);
  const totalLines = report?.lines?.length || 0;
  const totalAttacks = report?.detections?.length || 0;
  const normalSoFar = visibleLines.filter((l) => !l.is_attack).length;

  function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || "");
      setRawText(content);
      loadText(content);
    };
    reader.readAsText(file);
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Live Telemetry &amp; Official CISA KEV Feed</h1>
          <p className="muted">
            Supports live SCADA/SOC streams (.jsonl/.csv) and official CISA KEV / ICS Advisory feeds (.json/.csv). Keeps running in the background across tabs.
          </p>
        </div>
        {report && (
          <div className="row">
            <button className="ghost" onClick={() => go("twin")}>
              Watch on Digital Twin -&gt;
            </button>
            <button className="primary" onClick={() => go("citymap")}>
              Watch Live on Be&apos;er Sheva Map -&gt;
            </button>
          </div>
        )}
      </div>

      {/* Feed Loader Row */}
      <div className="grid2">
        <section className="card">
          <h3>1. Load Telemetry Feed</h3>
          <div className="row wrap" style={{ marginTop: 8 }}>
            <label className="primary" style={{ display: "inline-block", cursor: "pointer" }}>
              Upload SCADA / CISA KEV (.jsonl / .json / .csv)
              <input type="file" accept=".jsonl,.json,.csv,.txt" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>
            {presets.map((p) => (
              <button key={p.name} className="ghost" disabled={busy} onClick={() => loadPreset(p.name)}>
                Stream: {p.name} ({p.lines} lines)
              </button>
            ))}
          </div>
          {err && <p className="red" style={{ marginTop: 8, fontSize: 13 }}>{err}</p>}
        </section>

        <section className="card">
          <h3>2. Or Paste Custom Stream Lines</h3>
          <div className="row" style={{ alignItems: "stretch" }}>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={2}
              placeholder='{"ts":"14:11:30","source":"SCADA_MODBUS","asset":"plc_pump_ramot","pressure_bar":0.3,"status":"FORCED_STOP"}'
              style={{
                flex: 1, background: "#0b1325", color: "#e2e8f0",
                border: "1px solid #1e293b", borderRadius: 8, padding: 8,
                fontFamily: "ui-monospace, monospace", fontSize: 11.5,
              }}
            />
            <button className="primary" disabled={busy || !rawText.trim()} onClick={() => loadText(rawText)}>
              Stream
            </button>
          </div>
        </section>
      </div>

      {report && (
        <>
          {/* Live Stream Player Controls */}
          <section className="card">
            <div className="row between wrap">
              <div className="row">
                <button
                  className="primary"
                  onClick={() => {
                    if (cursor >= totalLines) setCursor(0);
                    setStreaming(!streaming);
                  }}
                >
                  {streaming ? "Pause Stream" : cursor >= totalLines ? "Replay Stream" : "Play Stream"}
                </button>
                <button className="ghost" onClick={jumpNext} disabled={cursor >= totalLines}>
                  Step to Next Attack -&gt;
                </button>
                <button className="ghost" onClick={() => { setStreaming(false); setCursor(0); }}>
                  Reset (Line 0)
                </button>
              </div>
              <div className="row">
                <span className="muted">Speed:</span>
                {[
                  { label: "Slow (0.5x)", ms: 340 },
                  { label: "Normal (1x)", ms: 160 },
                  { label: "Fast (3x)", ms: 50 },
                ].map((s) => (
                  <button
                    key={s.label}
                    className={speedMs === s.ms ? "primary" : "ghost small"}
                    style={{ padding: "4px 10px", fontSize: 12 }}
                    onClick={() => setSpeedMs(s.ms)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <div className="row between muted" style={{ marginBottom: 4 }}>
                <span className="mono">Stream Position: Line {cursor} / {totalLines}</span>
                <span>Attacks Detected So Far: <b className={detectionsSoFar.length ? "red" : "green"}>{detectionsSoFar.length} / {totalAttacks}</b></span>
              </div>
              <input
                type="range"
                min="0"
                max={totalLines}
                value={cursor}
                onChange={(e) => { setStreaming(false); setCursor(+e.target.value); }}
              />
            </div>
          </section>

          {/* Live Stream KPIs */}
          <div className="kpis four">
            <div className="kpi">
              <span>Lines Processed</span>
              <b>{cursor}<small>/{totalLines}</small></b>
            </div>
            <div className="kpi">
              <span>Normal Lines</span>
              <b className="green">{normalSoFar}</b>
            </div>
            <div className="kpi">
              <span>Attacks Triggered</span>
              <b className={detectionsSoFar.length ? "red" : "green"}>{detectionsSoFar.length}<small>/{totalAttacks}</small></b>
            </div>
            <div className="kpi">
              <span>Current Cascade Impact</span>
              <b className={(result?.impact_score || 0) >= 50 ? "red" : (result?.impact_score || 0) > 0 ? "orange" : "green"}>
                {result ? `${result.impact_score}%` : "0%"}
              </b>
            </div>
          </div>

          {/* Split View: Live Scrolling Log Stream (Left) + Progressive Fall Order (Right) */}
          <div className="grid2">
            <section className="card">
              <div className="row between">
                <h3>Live Incoming Stream (Lines 1..{cursor})</h3>
                <span className="muted">{streaming ? "STREAMING..." : "PAUSED"}</span>
              </div>
              <div
                ref={logBoxRef}
                style={{
                  height: 360, overflowY: "auto", background: "#070d1a",
                  border: "1px solid #1e293b", borderRadius: 8, padding: 8,
                  fontFamily: "ui-monospace, monospace", fontSize: 11.5,
                }}
              >
                {visibleLines.length === 0 && (
                  <div className="muted" style={{ padding: 16, textAlign: "center" }}>
                    Press Play Stream or Step to Next Attack to watch incoming logs.
                  </div>
                )}
                {visibleLines.map((l) => (
                  <div
                    key={l.line_no}
                    style={{
                      display: "flex", gap: 8, padding: "4px 6px", borderRadius: 4, marginBottom: 2,
                      background: l.is_attack ? "#450a0a" : "transparent",
                      borderLeft: l.is_attack ? "3px solid #ef4444" : "3px solid #14532d",
                      color: l.is_attack ? "#fecaca" : "#94a3b8",
                    }}
                  >
                    <span style={{ minWidth: 34, color: l.is_attack ? "#f87171" : "#475569" }}>L{l.line_no}</span>
                    <span style={{ minWidth: 60, color: "#64748b" }}>{l.ts.replace("2026-12-01T", "").replace("Z", "")}</span>
                    <span style={{ minWidth: 96, color: l.is_attack ? "#fca5a5" : "#38bdf8" }}>{l.source}</span>
                    <span style={{ minWidth: 112, color: "#e2e8f0" }}>{l.asset}</span>
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={l.msg}>
                      {l.msg}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="card">
              <h3>Progressive Cascade &amp; Fall Order (Up to Line {cursor})</h3>
              {detectionsSoFar.length === 0 ? (
                <div className="empty" style={{ padding: "48px 16px", textAlign: "center" }}>
                  <p className="green" style={{ fontWeight: 700, fontSize: 15 }}>ALL SYSTEMS NOMINAL</p>
                  <p className="muted">No attacks detected up to line {cursor}. Waiting for anomalous telemetry...</p>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 12, maxHeight: 360, overflowY: "auto" }}>
                  <div>
                    <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", marginBottom: 4 }}>
                      1. Attack Lines Triggered (in stream order)
                    </div>
                    {detectionsSoFar.map((d) => (
                      <div key={d.line_no} style={{
                        background: "#2a0a0a", border: "1px solid #7f1d1d", borderRadius: 6,
                        padding: "6px 8px", marginBottom: 5, fontSize: 12,
                      }}>
                        <div className="row between">
                          <span><b className="red">Line {d.line_no}</b> · <b>{d.node_label}</b> ({d.source})</span>
                          <span className="mono muted">{d.ts.replace("2026-12-01T", "").replace("Z", "")}</span>
                        </div>
                        <div className="orange" style={{ fontSize: 11, marginTop: 2 }}>{d.reason}</div>
                      </div>
                    ))}
                  </div>

                  {result && (
                    <div>
                      <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", marginBottom: 4 }}>
                        2. Resulting Failure Order ({result.events.length} events · {result.services_lost.length} services affected)
                      </div>
                      <ul className="events" style={{ maxHeight: 170 }}>
                        {result.events.map((ev, idx) => {
                          const st = ev.state || result.status[ev.node]?.state || "down";
                          return (
                            <li key={idx}>
                              <span className="dot" style={{ background: STATE[st]?.color || "#f97316" }} />
                              <span className="ev-t">T+{ev.t}m</span>
                              <b>{labels[ev.node] || ev.node}</b>
                              <span className="muted">{ev.event}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
