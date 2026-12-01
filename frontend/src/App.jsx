import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGraph, fetchPresets, ingestPreset, ingestText, simulate, MAX_T, impactAt } from "./lib";
import Overview from "./pages/Overview";
import TwinPage from "./pages/TwinPage";
import CityMapPage from "./pages/CityMapPage";
import FeedIngestPage from "./pages/FeedIngestPage";
import WhatIf from "./pages/WhatIf";
import Recovery from "./pages/Recovery";
import Water from "./pages/Water";
import Events from "./pages/Events";
import Assets from "./pages/Assets";
import Assistant from "./pages/Assistant";

const PAGES = [
  { id: "overview", icon: "📊", name: "Overview" },
  { id: "twin",     icon: "🗺️", name: "Digital Twin" },
  { id: "citymap",  icon: "BS", name: "Be'er Sheva Map" },
  { id: "feed",     icon: "IN", name: "Data Feed" },
  { id: "whatif",   icon: "🧪", name: "What-If" },
  { id: "recovery", icon: "🛠️", name: "Recovery" },
  { id: "water",    icon: "💧", name: "Water" },
  { id: "events",   icon: "📋", name: "Event Log" },
  { id: "assets",   icon: "🏗️", name: "Assets" },
  { id: "ai",       icon: "🤖", name: "AI Assistant" },
];

export default function App() {
  const [page, setPage] = useState("overview");
  const [graph, setGraph] = useState(null);

  // Shared scenario state across all pages
  const [mode, setMode] = useState("attack");
  const [attacked, setAttacked] = useState([]);
  const [isolated, setIsolated] = useState([]);
  const [crews, setCrews] = useState(2);
  const [result, setResult] = useState(null);
  const [time, setTime] = useState(MAX_T);
  const [playing, setPlaying] = useState(false);

  // Shared Live Telemetry Feed Stream state (persists across all pages & runs in parallel with Map!)
  const [feedPresets, setFeedPresets] = useState([]);
  const [feedReport, setFeedReport] = useState(null);
  const [feedCursor, setFeedCursor] = useState(0);
  const [feedStreaming, setFeedStreaming] = useState(false);
  const [feedSpeedMs, setFeedSpeedMs] = useState(160);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedErr, setFeedErr] = useState("");
  const lastFeedAttackKeyRef = useRef("");

  useEffect(() => {
    fetchGraph().then(setGraph);
    fetchPresets().then(setFeedPresets).catch(() => setFeedPresets([]));
  }, []);

  // Simulation playback clock (runs smoothly up to MAX_T = 300 min)
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setTime((t) => (t >= MAX_T ? (setPlaying(false), MAX_T) : t + 1));
    }, 80);
    return () => clearInterval(id);
  }, [playing]);

  // Live telemetry stream ticker (pure state update; hands off smoothly to post-attack tank clock at end!)
  useEffect(() => {
    if (!feedStreaming || !feedReport) return;
    const maxLines = feedReport.lines?.length || 0;
    const id = setInterval(() => {
      setFeedCursor((c) => (c >= maxLines ? maxLines : c + 1));
    }, feedSpeedMs);
    return () => clearInterval(id);
  }, [feedStreaming, feedReport, feedSpeedMs]);

  const feedDetectionsSoFar = useMemo(
    () => (feedReport?.detections || []).filter((d) => d.line_no <= feedCursor),
    [feedReport, feedCursor]
  );

  const { feedAttackedSoFar, feedAttackTimesSoFar } = useMemo(() => {
    const seen = new Set();
    const out = [];
    const times = {};
    for (const d of feedDetectionsSoFar) {
      if (!seen.has(d.node_id)) {
        seen.add(d.node_id);
        out.push(d.node_id);
        times[d.node_id] = d.line_no; // actual timeline minute when this attack arrives
      }
    }
    return { feedAttackedSoFar: out, feedAttackTimesSoFar: times };
  }, [feedDetectionsSoFar]);

  // Unified real timeline clock: L0..L100 -> T+0m..T+100m, then continues smoothly T+100m -> T+300m for tank depletion!
  useEffect(() => {
    if (!feedReport) return;
    const maxLines = feedReport.lines?.length || 0;
    setTime(Math.min(MAX_T, feedCursor));
    if (feedCursor >= maxLines && feedStreaming) {
      setFeedStreaming(false);
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, [feedCursor, feedReport]);

  // Whenever the live stream crosses a new attack line (or is scrubbed back), auto-sync the Twin & Map!
  useEffect(() => {
    if (!feedReport) return;
    const key = `${feedAttackedSoFar.map((id) => `${id}@${feedAttackTimesSoFar[id]}`).join(",")}|${isolated.join(",")}|${crews}`;
    if (key === lastFeedAttackKeyRef.current) return;
    lastFeedAttackKeyRef.current = key;

    setAttacked(feedAttackedSoFar);
    if (!feedAttackedSoFar.length) {
      setResult(null);
      return;
    }
    let cancelled = false;
    simulate(feedAttackedSoFar, isolated, crews, feedAttackTimesSoFar).then((sim) => {
      if (cancelled) return;
      setResult(sim);
    });
    return () => { cancelled = true; };
  }, [feedAttackedSoFar, feedAttackTimesSoFar, isolated, crews, feedReport]);

  function startFeedFromData(data) {
    lastFeedAttackKeyRef.current = "__reset__";
    setFeedReport(data);
    setFeedCursor(0);
    setAttacked([]);
    setResult(null);
    setTime(0);
    setPlaying(false);
    setFeedStreaming(true);
  }

  async function loadFeedPreset(name) {
    setFeedBusy(true); setFeedErr("");
    try {
      const data = await ingestPreset(name, isolated, crews);
      startFeedFromData(data);
    } catch (e) {
      setFeedErr(e.message || "Failed to load preset feed");
    }
    setFeedBusy(false);
  }

  async function loadFeedText(rawText) {
    const payload = (rawText || "").trim();
    if (!payload) return;
    setFeedBusy(true); setFeedErr("");
    try {
      const data = await ingestText(payload, isolated, crews);
      startFeedFromData(data);
    } catch (e) {
      setFeedErr(e.message || "Failed to parse telemetry feed");
    }
    setFeedBusy(false);
  }

  function jumpToNextFeedAttack() {
    if (!feedReport) return;
    const next = (feedReport.detections || []).find((d) => d.line_no > feedCursor);
    setFeedStreaming(false);
    setFeedCursor(next ? next.line_no : feedReport.lines.length);
  }

  function stopAndClearFeed() {
    setFeedStreaming(false);
    setFeedReport(null);
    setFeedCursor(0);
    lastFeedAttackKeyRef.current = "";
  }

  const labels = useMemo(() => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.label])), [graph]);

  function changed() { setResult(null); setPlaying(false); setTime(MAX_T); }
  function toggle(list, setList, id) {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    changed();
  }
  const onNodeClick = (_, node) =>
    mode === "attack" ? toggle(attacked, setAttacked, node.id) : toggle(isolated, setIsolated, node.id);

  async function run() {
    setResult(await simulate(attacked, isolated, crews));
    setTime(0);
    setPlaying(true);
  }
  function clear() {
    stopAndClearFeed();
    setAttacked([]);
    setIsolated([]);
    changed();
  }

  if (!graph) return <div className="loading">Loading digital twin… (is the backend running?)</div>;

  const { pct } = impactAt(graph, result, time);
  const alert = !result ? "normal" : pct >= 50 ? "critical" : pct > 0 ? "warning" : "normal";
  const alertText = { normal: "SYSTEM NORMAL", warning: "DEGRADED", critical: "CRITICAL" }[alert];

  const feed = {
    presets: feedPresets,
    report: feedReport,
    cursor: feedCursor,
    setCursor: setFeedCursor,
    streaming: feedStreaming,
    setStreaming: setFeedStreaming,
    speedMs: feedSpeedMs,
    setSpeedMs: setFeedSpeedMs,
    busy: feedBusy,
    err: feedErr,
    detectionsSoFar: feedDetectionsSoFar,
    attackedSoFar: feedAttackedSoFar,
    loadPreset: loadFeedPreset,
    loadText: loadFeedText,
    jumpNext: jumpToNextFeedAttack,
    clearFeed: stopAndClearFeed,
  };

  const shared = {
    graph, result, time, setTime, playing, setPlaying, attacked, isolated, mode, setMode,
    crews, setCrews: (c) => { setCrews(c); changed(); }, onNodeClick, run, clear, labels, go: setPage,
    feed,
  };

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <span className="logo">💧</span>
          <div>
            <div className="brand-title">AquaTwin</div>
            <div className="brand-sub">Cyber Resilience Twin</div>
          </div>
        </div>
        {PAGES.map((p) => (
          <button key={p.id} className={"nav" + (page === p.id ? " active" : "")} onClick={() => setPage(p.id)}>
            <span>{p.icon}</span>{p.name}
            {p.id === "feed" && feedStreaming && <span style={{ marginLeft: "auto", color: "#ef4444", fontSize: 10, fontWeight: 700 }}>LIVE</span>}
          </button>
        ))}
        <div className="sidebar-foot">
          <span className={"status-pill " + alert}>● {alertText}</span>
          <span className="clock">T + {time} min</span>
          {feedReport && (
            <span className="clock" style={{ color: feedStreaming ? "#38bdf8" : "var(--muted)" }}>
              Feed: L{feedCursor}/{feedReport.lines.length}
            </span>
          )}
        </div>
      </nav>

      <main className="main">
        {page === "overview" && <Overview {...shared} />}
        {page === "twin" && <TwinPage {...shared} />}
        {page === "citymap" && <CityMapPage {...shared} />}
        {page === "feed" && <FeedIngestPage {...shared} />}
        {page === "whatif" && <WhatIf {...shared} />}
        {page === "recovery" && <Recovery {...shared} />}
        {page === "water" && <Water {...shared} />}
        {page === "events" && <Events {...shared} />}
        {page === "assets" && <Assets {...shared} />}
        {page === "ai" && <Assistant {...shared} />}
      </main>
    </div>
  );
}
