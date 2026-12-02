import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGraph, fetchPresets, ingestPreset, ingestText, simulate, MAX_T, impactAt } from "./lib";
import Overview from "./pages/Overview";
import TwinPage from "./pages/TwinPage";
import CityMapPage from "./pages/CityMapPage";
import FeedIngestPage from "./pages/FeedIngestPage";
import WhatIf from "./pages/WhatIf";
import Recovery from "./pages/Recovery";
import Water from "./pages/Water";
import "./water.css";
import Events from "./pages/Events";
import Assets from "./pages/Assets";
import Assistant from "./pages/Assistant";
import Icon from "./components/Icon";

const PAGES = [
  { id: "overview", name: "Overview" },
  { id: "twin", name: "Digital Twin" },
  { id: "citymap", name: "Be'er Sheva Map" },
  { id: "feed", name: "Data Feed" },
  { id: "whatif", name: "What-If" },
  { id: "recovery", name: "Recovery" },
  { id: "water", name: "Water" },
  { id: "events", name: "Event Log" },
  { id: "assets", name: "Assets" },
  { id: "ai", name: "AI Assistant" },
];
// Presentation mode (projector): bigger text, and these pages leave the menu
const MORE_PAGES = ["whatif", "recovery", "assets", "ai"];

export default function App() {
  const [page, setPage] = useState("overview");
  const [graph, setGraph] = useState(null);
  const [present, setPresent] = useState(() => localStorage.getItem("present") === "1");

  const [theme, setTheme] = useState(() => localStorage.getItem("aquatwin-theme") === "light" ? "light" : "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("aquatwin-theme", theme);
  }, [theme]);

  // Presentation mode: button in the menu, or the P key.
  // e.code = the physical key, so it also works with the Hebrew keyboard (there the key types "פ").
  // Ignored only while typing text; on the slider or a button it works.
  useEffect(() => { localStorage.setItem("present", present ? "1" : "0"); }, [present]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== "KeyP" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target;
      const typing = el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" ||
        (el.tagName === "INPUT" && !["range", "checkbox", "radio", "button", "submit"].includes(el.type));
      if (typing) return;
      e.preventDefault();
      setPresent((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Playback speed: minutes of the scenario per real second (was 12.5, too fast to read)
  const [speed, setSpeed] = useState(() => +localStorage.getItem("speed") || 2);
  useEffect(() => { localStorage.setItem("speed", String(speed)); }, [speed]);
  const [backendErr, setBackendErr] = useState("");

  // Shared scenario state across all pages
  const [mode, setMode] = useState("attack");
  const [attacked, setAttacked] = useState([]);
  const [isolated, setIsolated] = useState([]);
  const [bypasses, setBypasses] = useState([]); // air-gapped manual field valves/bypasses
  const [crews, setCrews] = useState(2);
  const [result, setResult] = useState(null);
  const [time, setTime] = useState(MAX_T);
  const [playing, setPlaying] = useState(false);

  // Shared Live Telemetry Feed Stream state (persists across all pages & runs in parallel with Map!)
  const [feedPresets, setFeedPresets] = useState([]);
  const [feedReport, setFeedReport] = useState(null);
  const [feedCursor, setFeedCursor] = useState(0);
  const [feedStreaming, setFeedStreaming] = useState(false);
  const [feedSpeedMs, setFeedSpeedMs] = useState(150);
  const [autoPauseOnAttack, setAutoPauseOnAttack] = useState(true);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedErr, setFeedErr] = useState("");
  const lastFeedAttackKeyRef = useRef("");
  const lastAutoPausedLineRef = useRef(-1);

  useEffect(() => {
    fetchGraph()
      .then((g) => { setGraph(g); setBackendErr(""); })
      .catch(() => setBackendErr("Backend server is not reachable on port 8000. Start uvicorn in backend/ and refresh."));
    fetchPresets().then(setFeedPresets).catch(() => setFeedPresets([]));
  }, []);

  // Simulation playback clock (runs smoothly up to MAX_T = 300 min), `speed` minutes per second
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setTime((t) => (t >= MAX_T ? (setPlaying(false), MAX_T) : t + 1));
    }, 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed]);

  // Live telemetry stream ticker (1 line = 1 minute, synced 1:1 with T+0..T+300m)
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

  // Unified real timeline clock: L0..L300 -> T+0m..T+300m, with auto-pause on attack waves for live reaction
  useEffect(() => {
    if (!feedReport) return;
    const maxLines = feedReport.lines?.length || 0;
    setTime(Math.min(MAX_T, feedCursor));

    if (feedCursor < lastAutoPausedLineRef.current) {
      lastAutoPausedLineRef.current = -1;
    }

    const hitAttackHere =
      feedCursor > 0 &&
      (feedReport.detections || []).some((d) => d.line_no === feedCursor);

    if (feedStreaming && autoPauseOnAttack && hitAttackHere && lastAutoPausedLineRef.current !== feedCursor) {
      lastAutoPausedLineRef.current = feedCursor;
      setFeedStreaming(false);
      setPlaying(false);
      return;
    }

    if (feedCursor >= maxLines && feedStreaming) {
      setFeedStreaming(false);
      setPlaying(maxLines < MAX_T);
    } else {
      setPlaying(false);
    }
  }, [feedCursor, feedReport, feedStreaming, autoPauseOnAttack]);

  // Whenever the live stream crosses a new attack line OR operator isolates/opens a bypass live, re-simulate in place!
  useEffect(() => {
    if (!feedReport) return;
    const key = `${feedAttackedSoFar.map((id) => `${id}@${feedAttackTimesSoFar[id]}`).join(",")}|${isolated.join(",")}|${bypasses.join(",")}|${crews}`;
    if (key === lastFeedAttackKeyRef.current) return;
    lastFeedAttackKeyRef.current = key;

    setAttacked(feedAttackedSoFar);
    if (!feedAttackedSoFar.length) {
      setResult(null);
      return;
    }
    let cancelled = false;
    simulate(feedAttackedSoFar, isolated, crews, feedAttackTimesSoFar, bypasses).then((sim) => {
      if (cancelled) return;
      setResult(sim);
    });
    return () => { cancelled = true; };
  }, [feedAttackedSoFar, feedAttackTimesSoFar, isolated, bypasses, crews, feedReport]);

  function startFeedFromData(data) {
    lastFeedAttackKeyRef.current = "__reset__";
    lastAutoPausedLineRef.current = -1;
    setFeedReport(data);
    setFeedCursor(0);
    setAttacked([]);
    setResult(null);
    setTime(0);
    setPlaying(false);
    setMode("isolate"); // live feed drives attacks; operator is immediately ready to isolate live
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
    const target = next ? next.line_no : feedReport.lines.length;
    lastAutoPausedLineRef.current = next ? next.line_no : -1;
    setFeedStreaming(false);
    setFeedCursor(target);
  }

  function stopAndClearFeed() {
    setFeedStreaming(false);
    setFeedReport(null);
    setFeedCursor(0);
    lastFeedAttackKeyRef.current = "";
    lastAutoPausedLineRef.current = -1;
  }

  const labels = useMemo(() => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.label])), [graph]);
  const nodeTypesById = useMemo(() => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.type])), [graph]);

  function changed() { setResult(null); setPlaying(false); setTime(MAX_T); }
  function toggle(list, setList, otherList, setOtherList, id) {
    if (list.includes(id)) {
      setList(list.filter((x) => x !== id));
    } else {
      setList([...list, id]);
      if (!feedReport && otherList.includes(id)) setOtherList(otherList.filter((x) => x !== id));
    }
    // During an active live stream, keep the current timeline & let the feed effect re-simulate smoothly in place!
    if (!feedReport) changed();
  }
  const onNodeClick = (_, node) => {
    if (nodeTypesById[node.id] === "service") return;
    if (mode === "attack") toggle(attacked, setAttacked, isolated, setIsolated, node.id);
    else toggle(isolated, setIsolated, attacked, setAttacked, node.id);
  };

  async function toggleBypass(id) {
    const next = bypasses.includes(id) ? bypasses.filter((x) => x !== id) : [...bypasses, id];
    setBypasses(next);
    // If a manual scenario is active (non-feed), re-run immediately so the operator sees the bypass save neighborhoods live!
    if (attacked.length && result && !feedReport) {
      try {
        const sim = await simulate(attacked, isolated, crews, {}, next);
        setResult(sim);
      } catch {
        setBackendErr("Simulation request failed — check Backend on port 8000.");
      }
    }
  }

  async function run() {
    try {
      setResult(await simulate(attacked, isolated, crews, {}, bypasses));
      setTime(0);
      setPlaying(true);
    } catch {
      setBackendErr("Simulation request failed — check Backend on port 8000.");
    }
  }
  function clear() {
    stopAndClearFeed();
    setAttacked([]);
    setIsolated([]);
    setBypasses([]);
    changed();
  }

  if (backendErr && !graph) {
    return (
      <div className="loading" style={{ flexDirection: "column", gap: 12, textAlign: "center", padding: 24 }}>
        <b className="red" style={{ fontSize: 18 }}>Backend Not Reachable</b>
        <span>{backendErr}</span>
        <button className="primary" onClick={() => window.location.reload()}>Retry</button>
      </div>
    );
  }
  if (!graph) return <div className="loading">Loading digital twin…</div>;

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
    autoPause: autoPauseOnAttack,
    setAutoPause: setAutoPauseOnAttack,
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
    graph, result, time, setTime, playing, setPlaying, attacked, isolated, bypasses, toggleBypass,
    mode, setMode, crews, setCrews: (c) => { setCrews(c); if (!feedReport) changed(); }, onNodeClick, run, clear, labels, go: setPage,
    feed,
  };

  return (
    <div className={"app" + (present ? " present" : "")}>
      <nav className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <span className="logo"><Icon name="aqua" size={25} /></span>
          <div>
            <div className="brand-title">AquaTwin</div>
            <div className="brand-sub">Cyber Resilience Twin</div>
          </div>
        </div>
        <button type="button" className="ghost theme-toggle" aria-pressed={theme === "dark"}
          aria-label="Dark mode" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          <Icon name={theme === "dark" ? "moon" : "sun"} size={17} />
          {theme === "dark" ? "Dark mode" : "Light mode"}
        </button>
        {PAGES.map((p) => (
          <button key={p.id} className={"nav" + (page === p.id ? " active" : "") + (MORE_PAGES.includes(p.id) && page !== p.id ? " more" : "")} aria-current={page === p.id ? "page" : undefined} onClick={() => setPage(p.id)}>
            <Icon name={p.id} />{p.name}
            {p.id === "feed" && feedStreaming && <span style={{ marginLeft: "auto", color: "#ef4444", fontSize: 10, fontWeight: 700 }}>LIVE</span>}
          </button>
        ))}
        <div className="sidebar-foot">
          <button className="ghost small present-btn" onClick={() => setPresent((v) => !v)} title="Projector mode (key: P)">
            {present ? "Exit presentation (P)" : "Presentation (P)"}
          </button>
          <span className={"status-pill " + alert}>● {alertText}</span>
          <span className="clock"><Icon name="clock" size={15} /> T + {time} min</span>
          {result && !feedReport && (
            <div className="play-ctl" title="Scenario clock: play / pause and speed (minutes per second)">
              <button className="ghost small" aria-label={playing ? "Pause simulation" : "Play simulation"} onClick={() => { if (time >= MAX_T) setTime(0); setPlaying(!playing); }}>
                <Icon name={playing ? "pause" : "play"} size={14} />
              </button>
              {[1, 2, 10].map((s) => (
                <button key={s} className={"ghost small" + (speed === s ? " on" : "")} onClick={() => setSpeed(s)}>
                  {s}×
                </button>
              ))}
              <span className="play-unit">min/s</span>
            </div>
          )}
          {feedReport && (
            <span className="clock" style={{ color: feedStreaming ? "var(--ui-accent-text)" : "var(--muted)" }}>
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
