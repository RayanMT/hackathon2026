import { useEffect, useMemo, useState } from "react";
import { fetchGraph, simulate, MAX_T, impactAt } from "./lib";
import Overview from "./pages/Overview";
import TwinPage from "./pages/TwinPage";
import WhatIf from "./pages/WhatIf";
import Recovery from "./pages/Recovery";
import Events from "./pages/Events";
import Assets from "./pages/Assets";
import Assistant from "./pages/Assistant";
import CityMapPage from "./pages/CityMapPage";

const PAGES = [
  { id: "overview", icon: "📊", name: "Overview" },
  { id: "twin",     icon: "🗺️", name: "Digital Twin" },
  { id: "citymap",  icon: "BS", name: "Be'er Sheva Map" },
  { id: "whatif",   icon: "🧪", name: "What-If" },
  { id: "recovery", icon: "🛠️", name: "Recovery" },
  { id: "events",   icon: "📋", name: "Event Log" },
  { id: "assets",   icon: "🏗️", name: "Assets" },
  { id: "ai",       icon: "🤖", name: "AI Assistant" },
];

export default function App() {
  const [page, setPage] = useState("overview");
  const [graph, setGraph] = useState(null);

  // the scenario is shared by all pages
  const [mode, setMode] = useState("attack");
  const [attacked, setAttacked] = useState([]);
  const [isolated, setIsolated] = useState([]);
  const [crews, setCrews] = useState(2);
  const [result, setResult] = useState(null);
  const [time, setTime] = useState(MAX_T);
  const [playing, setPlaying] = useState(false);

  useEffect(() => { fetchGraph().then(setGraph); }, []);

  // play button: move the clock forward
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setTime((t) => (t >= MAX_T ? (setPlaying(false), MAX_T) : t + 2));
    }, 60);
    return () => clearInterval(id);
  }, [playing]);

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
  function clear() { setAttacked([]); setIsolated([]); changed(); }

  if (!graph) return <div className="loading">Loading digital twin… (is the backend running?)</div>;

  const { pct } = impactAt(graph, result, time);
  const alert = !result ? "normal" : pct >= 50 ? "critical" : pct > 0 ? "warning" : "normal";
  const alertText = { normal: "SYSTEM NORMAL", warning: "DEGRADED", critical: "CRITICAL" }[alert];

  const shared = {
    graph, result, time, setTime, playing, setPlaying, attacked, isolated, mode, setMode,
    crews, setCrews: (c) => { setCrews(c); changed(); }, onNodeClick, run, clear, labels, go: setPage,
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
          </button>
        ))}
        <div className="sidebar-foot">
          <span className={"status-pill " + alert}>● {alertText}</span>
          <span className="clock">T + {time} min</span>
        </div>
      </nav>

      <main className="main">
        {page === "overview" && <Overview {...shared} />}
        {page === "twin" && <TwinPage {...shared} />}
        {page === "citymap" && <CityMapPage {...shared} />}
        {page === "whatif" && <WhatIf {...shared} />}
        {page === "recovery" && <Recovery {...shared} />}
        {page === "events" && <Events {...shared} />}
        {page === "assets" && <Assets {...shared} />}
        {page === "ai" && <Assistant {...shared} />}
      </main>
    </div>
  );
}
