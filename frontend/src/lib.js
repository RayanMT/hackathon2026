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
  restored:    { color: "#16a34a", text: "WATER BACK" },    // Event Log only: the water plan's fix is ready
  power_back:  { color: "#16a34a", text: "POWER BACK" },    // Event Log only: the grid is repaired (example)
  pressed:     { color: "#6366f1", text: "PRESSED" },       // Event Log only: the operator pressed a manual pipe / chlorination
  manual_on:   { color: "#16a34a", text: "MANUAL ON" },     // Event Log only: it works, this place stays OK
};

export const MAX_T = 300; // minutes shown on the timeline (5 hours)

export async function fetchGraph() {
  const r = await fetch("/api/graph");
  if (!r.ok) throw new Error("Backend not reachable");
  return r.json();
}

// bypassTimes = the minute the operator pressed each manual bypass (a late press helps later, not before)
export async function simulate(attacked, isolated, crews, attackTimes = {}, manualBypasses = [], bypassTimes = {}) {
  const r = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      attacked, isolated, crews, horizon: MAX_T,
      attack_times: attackTimes, manual_bypasses: manualBypasses, bypass_times: bypassTimes,
    }),
  });
  if (!r.ok) throw new Error("Simulation failed");
  return r.json();
}

export async function ask(question, attacked, isolated, crews) {
  const r = await fetch("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, attacked, isolated, crews }),
  });
  if (!r.ok) throw new Error("AI endpoint not available");
  return r.json();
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
  if (s.restored_at != null && time >= s.restored_at) return null;   // water back on (EE water plan)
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
// res = what-if resources {generators, teams} (teams null = the repair crews)
export const fetchWaterFromMap = (result, crews, scenario = {}, res = {}) => postJson("/api/water/map", {
  status: result.status, bypass_effects: result.bypass_effects ?? {}, crews,
  attacked: scenario.attacked ?? [], isolated: scenario.isolated ?? [],
  attack_times: scenario.attackTimes ?? {}, manual_bypasses: scenario.bypasses ?? [],
  bypass_times: scenario.bypassTimes ?? {},
  generators: res.generators ?? 2, teams: res.teams ?? null,
});

// Put the water plan into a result: when each place gets water back, and a line in the Event Log.
// stateAt() then shows the place as normal again from that minute, on every page.
export function withWater(result, water) {
  if (!result || !water) return result;
  const status = { ...result.status };
  const events = [...result.events];
  for (const b of water.restored ?? []) {
    const s = status[b.node];
    if (!s || s.state === "ok") continue;    // it does not fail in the 5 hours anyway
    status[b.node] = { ...s, restored_at: b.at, restored_by: b.by };
    if (b.at >= s.down_at) {
      const power = b.kind === "power";
      events.push({ t: b.at, node: b.node, state: power ? "power_back" : "restored",
                    event: power ? `back on: ${b.by}` : `water back on: ${b.by}` });
    }
  }
  // the minute the operator pressed each manual pipe / chlorination, and what it did
  for (const p of water.presses ?? []) {
    if (!p.places.length) {
      events.push({ t: p.at, node: p.valve, label: p.name, state: "pressed", event: `pressed, but it does not help: ${p.reason}` });
      continue;
    }
    for (const pl of p.places) {
      const g = pl.gap;    // pressed late: how long the place is without (safe) water
      events.push({ t: p.at, node: pl.node, state: "pressed",
                    event: pl.saved ? `${p.name} pressed: crew sent, ready T+${pl.ready}`
                         : g ? `${p.name} pressed late: ${g.what} T+${g.from} to T+${g.to} (${g.minutes} min)`
                               + (g.help.length ? `. Still possible: ${g.help.join("; ")}` : ". Nothing can save it now: we did not react in time")
                         : `${p.name} pressed too late to stop the outage: water back T+${pl.ready}` });
      if (pl.saved && pl.ready <= MAX_T) {
        events.push({ t: pl.ready, node: pl.node, state: "manual_on", event: `${p.name} works: this place stays OK` });
      }
    }
  }
  // when water tankers reach each place (the map colors it blue "on tankers" instead of red)
  for (const s of water.sites ?? []) {
    if (!s.tankers) continue;
    const svc = s.hospital_at != null ? "hospital_water" : s.id;    // Soroka's rows are about the hospital
    const st = status[svc];
    if (!st || st.state === "ok") continue;
    if (st.tankers_from == null || s.tankers.from < st.tankers_from) {
      status[svc] = { ...st, tankers_from: s.tankers.from, tankers_spare: !!s.tankers.spare };
    }
  }
  events.sort((a, b) => a.t - b.t);
  return { ...result, status, events, water };
}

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
