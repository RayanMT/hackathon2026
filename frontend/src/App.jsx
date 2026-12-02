import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGraph, fetchPresets, ingestPreset, ingestText, simulate, MAX_T, impactAt, fetchWaterFromMap, withWater, deployActuation, clearActuationLog } from "./lib";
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
export default function App() {
  const [page, setPage] = useState("overview");
  const [graph, setGraph] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem("aquatwin-theme") === "light" ? "light" : "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("aquatwin-theme", theme);
  }, [theme]);

  // Playback speed: minutes of the scenario per real second (was 12.5, too fast to read)
  const [speed, setSpeed] = useState(() => +localStorage.getItem("speed") || 2);
  useEffect(() => { localStorage.setItem("speed", String(speed)); }, [speed]);
  const [backendErr, setBackendErr] = useState("");

  // Shared scenario state across all pages
  const [mode, setMode] = useState("attack");
  const [attacked, setAttacked] = useState([]);
  const [isolated, setIsolated] = useState([]);
  const [bypasses, setBypasses] = useState([]); // air-gapped manual field valves/bypasses
  const [bypassTimes, setBypassTimes] = useState({}); // EE team: minute each bypass was pressed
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

  // Bi-directional Closed-Loop Actuation state (Digital Twin -> Physical Grid -> Field ACK)
  const [actuationLog, setActuationLog] = useState([]);
  const [deployedSig, setDeployedSig] = useState("");
  const [deployBusy, setDeployBusy] = useState(false);
  const [deployErr, setDeployErr] = useState("");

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
    const key = `${feedAttackedSoFar.map((id) => `${id}@${feedAttackTimesSoFar[id]}`).join(",")}|${isolated.join(",")}|${bypasses.map((b) => `${b}@${bypassTimes[b]}`).join(",")}|${crews}`;
    if (key === lastFeedAttackKeyRef.current) return;
    lastFeedAttackKeyRef.current = key;

    setAttacked(feedAttackedSoFar);
    if (!feedAttackedSoFar.length) {
      setResult(null);
      return;
    }
    let cancelled = false;
    simulate(feedAttackedSoFar, isolated, crews, feedAttackTimesSoFar, bypasses, bypassTimes).then((sim) => {
      if (cancelled) return;
      setResult(sim);
    });
    return () => { cancelled = true; };
  }, [feedAttackedSoFar, feedAttackTimesSoFar, isolated, bypasses, bypassTimes, crews, feedReport]);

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

  // Water plan of the EE team, fetched once for each result. All pages use it, so the map colors,
  // the Event Log, Recovery, Water and Overview show the same "water back on" times.
  const [waterRes, setWaterRes] = useState({ generators: 2, teams: null });    // what-if resources
  const [water, setWater] = useState(null);    // { result, report } - the report belongs to that result
  useEffect(() => {
    if (!result) { setWater(null); return; }
    let old = false;
    const scenario = { attacked, isolated, bypasses, bypassTimes, attackTimes: feedReport ? feedAttackTimesSoFar : {} };
    fetchWaterFromMap(result, crews, scenario, waterRes)
      .then((report) => { if (!old) setWater({ result, report }); })
      .catch(() => {});
    return () => { old = true; };
  }, [result, waterRes]);
  const shown = useMemo(
    () => (water && water.result === result ? withWater(result, water.report) : result),
    [result, water]
  );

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
    const opening = !bypasses.includes(id);
    const next = opening ? [...bypasses, id] : bypasses.filter((x) => x !== id);
    // EE team: remember WHEN it was pressed (scenario clock). Before Run it counts as pressed at T+0.
    const nextTimes = { ...bypassTimes };
    if (opening) nextTimes[id] = result ? time : 0; else delete nextTimes[id];
    setBypasses(next);
    setBypassTimes(nextTimes);
    // If a manual scenario is active (non-feed), re-run immediately so the operator sees the bypass save neighborhoods live!
    if (attacked.length && result && !feedReport) {
      try {
        const sim = await simulate(attacked, isolated, crews, {}, next, nextTimes);
        setResult(sim);
      } catch {
        setBackendErr("Simulation request failed — check Backend on port 8000.");
      }
    }
  }

  async function run() {
    try {
      setResult(await simulate(attacked, isolated, crews, {}, bypasses, bypassTimes));
      setTime(0);
      setPlaying(true);
    } catch {
      setBackendErr("Simulation request failed — check Backend on port 8000.");
    }
  }
  async function applyCrews(c) {
    setCrews(c);
    // In live feed mode, the feed effect automatically re-simulates when `crews` changes
    if (attacked.length && !feedReport) {
      try {
        setResult(await simulate(attacked, isolated, c, {}, bypasses, bypassTimes));
      } catch {
        setBackendErr("Simulation request failed — check Backend on port 8000.");
      }
    }
  }
  async function applyWhatIf(nextIsolated, nextBypasses, nextCrews = crews) {
    const cleanIso = nextIsolated.filter((id) => !attacked.includes(id));
    setIsolated(cleanIso);
    setBypasses(nextBypasses);
    setBypassTimes({});
    setCrews(nextCrews);
    if (attacked.length && !feedReport) {
      try {
        const sim = await simulate(attacked, cleanIso, nextCrews, {}, nextBypasses, {});
        setResult(sim);
      } catch {
        setBackendErr("Simulation request failed — check Backend on port 8000.");
      }
    }
  }
  function clear() {
    stopAndClearFeed();
    setAttacked([]);
    setIsolated([]);
    setBypasses([]);
    setBypassTimes({});
    setActuationLog([]);
    setDeployedSig("");
    setDeployErr("");
    clearActuationLog();
    changed();
  }

  const currentPlanSig = `${[...isolated].sort().join(",")}|${[...bypasses].sort().join(",")}`;
  const isDeployedCurrent = Boolean((isolated.length || bypasses.length) && deployedSig === currentPlanSig);

  async function deployToField() {
    if (!isolated.length && !bypasses.length) return;
    setDeployBusy(true);
    setDeployErr("");
    try {
      const res = await deployActuation(isolated, bypasses, time);
      setActuationLog(res.log || []);
      setDeployedSig(currentPlanSig);

      // Close the loop on the live telemetry stream: physical field responds & sends ACK/updated sensor readings!
      if (feedReport && res.feed_patches?.length) {
        setFeedReport((prev) => {
          if (!prev) return prev;
          const nextLines = prev.lines.map((l) => ({ ...l }));
          for (const patch of res.feed_patches) {
            let matchedAsset = false;
            for (let i = 0; i < nextLines.length; i++) {
              const ln = nextLines[i];
              if (ln.line_no >= patch.from_line && ln.asset === patch.asset && !ln.is_attack) {
                matchedAsset = true;
                nextLines[i] = {
                  ...ln,
                  source: patch.source || "FIELD_ACK",
                  status: patch.status || "ACK",
                  msg: patch.msg,
                  is_feedback: true,
                  telemetry: { ...(ln.telemetry || {}), ...(patch.telemetry || {}) },
                };
              }
            }
            // For switches/nodes without periodic pump heartbeats, inject ACK on the next non-attack line
            if (!matchedAsset) {
              const slot = nextLines.findIndex((ln) => ln.line_no > patch.from_line && !ln.is_attack && !ln.is_feedback);
              if (slot >= 0) {
                nextLines[slot] = {
                  ...nextLines[slot],
                  source: patch.source || "FIELD_ACK",
                  asset: patch.asset,
                  status: patch.status || "ISOLATED_ACK",
                  msg: patch.msg,
                  is_feedback: true,
                };
              }
            }
          }
          return { ...prev, lines: nextLines };
        });
      }
    } catch (e) {
      setDeployErr(e.message || "Failed to dispatch field commands");
    }
    setDeployBusy(false);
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

  const { pct } = impactAt(graph, shown, time);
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
    attackTimesSoFar: feedAttackTimesSoFar,
    loadPreset: loadFeedPreset,
    loadText: loadFeedText,
    jumpNext: jumpToNextFeedAttack,
    clearFeed: stopAndClearFeed,
  };

  const actuation = {
    log: actuationLog,
    synced: isDeployedCurrent,
    hasPending: Boolean((isolated.length || bypasses.length) && !isDeployedCurrent),
    busy: deployBusy,
    err: deployErr,
    deploy: deployToField,
  };

  const shared = {
    graph, result: shown, time, setTime, playing, setPlaying, attacked, isolated, bypasses, toggleBypass,
    waterRes, setWaterRes,
    mode, setMode, crews, setCrews: (c) => { setCrews(c); if (!feedReport) changed(); }, applyCrews, applyWhatIf, onNodeClick, run, clear, labels, go: setPage,
    feed, actuation,
  };

  return (
    <div className="app">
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
          <button key={p.id} className={"nav" + (page === p.id ? " active" : "")} aria-current={page === p.id ? "page" : undefined} onClick={() => setPage(p.id)}>
            <Icon name={p.id} />{p.name}
            {p.id === "feed" && feedStreaming && <span style={{ marginLeft: "auto", color: "#ef4444", fontSize: 10, fontWeight: 700 }}>LIVE</span>}
          </button>
        ))}
        <div className="sidebar-foot">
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
