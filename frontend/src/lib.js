// Shared constants + API calls used by all pages

export const TYPE = {
  it:       { color: "#3b82f6", icon: "🖥️", name: "IT" },
  ot:       { color: "#a855f7", icon: "⚙️", name: "OT" },
  iot:      { color: "#14b8a6", icon: "📡", name: "Sensor" },
  network:  { color: "#64748b", icon: "🔀", name: "Network" },
  power:    { color: "#eab308", icon: "⚡", name: "Power" },
  physical: { color: "#06b6d4", icon: "🛢️", name: "Physical" },
  service:  { color: "#22c55e", icon: "🏙️", name: "Service" },
};

export const STATE = {
  compromised: { color: "#ef4444", text: "HACKED" },
  down:        { color: "#f97316", text: "DOWN" },
  isolated:    { color: "#94a3b8", text: "ISOLATED" },
};

export const MAX_T = 300; // minutes shown on the timeline (5 hours)

export async function fetchGraph() {
  const r = await fetch("/api/graph");
  if (!r.ok) throw new Error("Backend not reachable");
  return r.json();
}

export async function simulate(attacked, isolated, crews, attackTimes = {}, manualBypasses = []) {
  const r = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      attacked, isolated, crews, horizon: MAX_T,
      attack_times: attackTimes, manual_bypasses: manualBypasses,
    }),
  });
  if (!r.ok) throw new Error("Simulation failed");
  return r.json();
}

export async function ask(question, attacked, isolated, crews, history = [], provider = "local") {
  const r = await fetch("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, attacked, isolated, crews, history, provider }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.detail || `AI request failed (${r.status})`);
  return data;
}

export async function fetchPresets() {
  const r = await fetch("/api/feeds");
  return r.ok ? r.json() : [];
}

export async function ingestText(rawText, isolated = [], crews = 2) {
  const r = await fetch("/api/ingest/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw_text: rawText, isolated, crews }),
  });
  if (!r.ok) throw new Error((await r.json()).detail || "Ingest failed");
  return r.json();
}

export async function ingestPreset(name, isolated = [], crews = 2) {
  const r = await fetch(`/api/ingest/preset/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attacked: [], isolated, crews }),
  });
  if (!r.ok) throw new Error((await r.json()).detail || "Preset ingest failed");
  return r.json();
}

// Visual state of node `id` at minute `time`: "isolated" | "compromised" | "down" | null
export function stateAt(result, id, time) {
  const s = result?.status[id];
  if (!s || s.state === "ok") return null;
  if (s.state === "isolated") return "isolated";
  if (s.compromised_at != null && s.compromised_at <= time) return "compromised";
  if (s.down_at != null && s.down_at <= time) return "down";
  return null;
}

// Water decisions page
async function getJson(url, options) {
  const r = await fetch(url, options);
  if (!r.ok) throw new Error("Water endpoint not available");
  return r.json();
}
export const fetchWaterScenarios = () => getJson("/api/water/scenarios");
export const fetchWaterScenario = (name) => getJson("/api/water/scenario/" + name);
const postJson = (url, body) => getJson(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
// send the result that is on the screen, so the Water page always agrees with the map
// scenario = what made this result, so the engine can ask the map if a manual valve would help
export const fetchWaterFromMap = (result, crews, scenario = {}) => postJson("/api/water/map", {
  status: result.status, bypass_effects: result.bypass_effects ?? {}, crews,
  attacked: scenario.attacked ?? [], isolated: scenario.isolated ?? [],
  attack_times: scenario.attackTimes ?? {}, manual_bypasses: scenario.bypasses ?? [],
});

// first minute each attacked part shows up in the Data Feed (same as App.jsx)
export function feedAttackTimes(feed) {
  const times = {};
  for (const d of feed?.detectionsSoFar ?? []) if (!(d.node_id in times)) times[d.node_id] = d.line_no;
  return times;
}
export const fetchWaterFeed = (lines) => postJson("/api/water/feed", { lines });

// Is node `id` broken at minute `time` in this result?
export function isBroken(result, id, time) {
  return stateAt(result, id, time) !== null;
}

// Weighted % of services down at minute `time`
export function impactAt(graph, result, time) {
  const services = graph.nodes.filter((n) => n.type === "service");
  const total = services.reduce((a, s) => a + s.criticality, 0) || 1;
  const lost = services.filter((s) => isBroken(result, s.id, time));
  return { pct: Math.round((100 * lost.reduce((a, s) => a + s.criticality, 0)) / total), lost, services };
}

export function planEnd(result) {
  const R = result?.restoration;
  return R ? Math.max(R.time_to_100 || 0, ...R.plan.map((p) => p.end), 10) : 0;
}
