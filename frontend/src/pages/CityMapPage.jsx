import { useEffect, useMemo, useRef, useState } from "react";
import geoData from "../data/beer_sheva_water_map.json";
import satImg from "../data/beer_sheva_satellite.jpg";
import { MAX_T, STATE, TYPE, stateAt } from "../lib";
import "./citymap.css";

const SAT = geoData.metadata.satellite;
const W = SAT.width;
const H = SAT.height;
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

// Quick-zoom presets (lon, lat, zoom)
const FOCUS_PRESETS = [
  { id: "city", label: "Full City", lon: null, lat: null, zoom: 1 },
  { id: "hub", label: "IT / OT Hub", lon: 34.7970, lat: 31.2485, zoom: 3.2 },
  { id: "soroka", label: "Soroka", lon: 34.8015, lat: 31.2585, zoom: 3.6 },
  { id: "ramot", label: "Ramot", lon: 34.8065, lat: 31.2785, zoom: 2.7 },
  { id: "nw", label: "Ashan / Kalaniyot", lon: 34.7635, lat: 31.2660, zoom: 2.7 },
  { id: "dv", label: "Dalet / Vav", lon: 34.7855, lat: 31.2660, zoom: 2.8 },
  { id: "sw", label: "Neve Ze'ev / Old City", lon: 34.7745, lat: 31.2395, zoom: 2.6 },
  { id: "se", label: "Neve Noy / Treatment", lon: 34.8020, lat: 31.2335, zoom: 2.6 },
];

const EXTRA_SERVICES = ["hospital_power", "remote_monitor", "resident_app", "billing_service"];

const MANUAL_BYPASS_DEFS = [
  {
    id: "valve_south_to_north",
    title: "Manual Pipe: South -> North (15m)",
    desc: "50% emergency flow: Central->Ramot (390/460 m³/h) & SW->NW (465/580 m³/h)",
    pipes: [
      { from: "plc_pump_center", to: "plc_pump_ramot", svc: "water_ramot" },
      { from: "plc_pump_sw", to: "plc_pump_nw", svc: "water_nw" },
    ],
  },
  {
    id: "valve_north_to_south",
    title: "Manual Pipe: North -> South (15m)",
    desc: "50% emergency flow: Dalet-Vav->Central (472/480 m³/h) & NW->SE (235/400 m³/h)",
    pipes: [
      { from: "plc_pump_dv", to: "plc_pump_center", svc: "water_center" },
      { from: "plc_pump_nw", to: "plc_pump_se", svc: "water_se" },
    ],
  },
  {
    id: "manual_chlorination",
    title: "Manual Chlorination / Mekorot (45m)",
    desc: "Air-gapped analog dosing ready in 45m (within 90m treatment tank buffer)",
    pipes: [
      { from: "plc_treatment", to: "chlorine_sensor", svc: "water_quality" },
    ],
  },
];

// Exact Web Mercator (EPSG:3857) projection aligned pixel-for-pixel with beer_sheva_satellite.jpg
function projectMercator([lon, lat]) {
  const n = 2 ** SAT.zoom;
  const wx = ((lon + 180) / 360) * n * 256;
  const latRad = (lat * Math.PI) / 180;
  const wy = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n * 256;
  return [wx - SAT.world_px_left, wy - SAT.world_px_top];
}

function geometryToPath(geometry) {
  const ringToD = (ring) =>
    ring
      .map((pt, i) => {
        const [x, y] = projectMercator(pt);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ") + " Z";

  if (geometry.type === "Polygon") return geometry.coordinates.map(ringToD).join(" ");
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.map((poly) => poly.map(ringToD).join(" ")).join(" ");
  }
  return "";
}

function clampView(vx, vy, vw, vh) {
  const cw = Math.max(W / MAX_ZOOM, Math.min(W / MIN_ZOOM, vw));
  const ch = (cw / W) * H;
  const maxVx = Math.max(0, W - cw);
  const maxVy = Math.max(0, H - ch);
  return {
    vx: Math.max(0, Math.min(maxVx, vx)),
    vy: Math.max(0, Math.min(maxVy, vy)),
    vw: cw,
    vh: ch,
  };
}

function pinCode(nid, hasTank) {
  if (nid === "hospital_water") return "H";
  if (nid.startsWith("plc_pump")) return hasTank ? "P+T" : "P";
  if (nid === "water_tank") return "T";
  if (nid === "plc_treatment") return hasTank ? "T+R" : "TR";
  if (nid === "chlorine_sensor") return "Cl";
  if (nid === "power_substation") return "E";
  if (nid === "backup_generator") return "G";
  if (nid === "scada_server") return "SC";
  if (nid === "ot_switch_north") return "ON";
  if (nid === "ot_switch_south") return "OS";
  if (nid === "ot_switch") return "OT";
  if (nid === "hmi") return "HM";
  if (nid === "core_switch") return "SW";
  if (nid === "city_server") return "SV";
  if (nid === "billing") return "BL";
  return "PC";
}

function zoneStatusAt(props, result, time) {
  if (!result) return { code: "ok", label: "Normal", detail: "Water supply & quality normal" };

  const svcId = props.water_service_id;
  const waterSt = stateAt(result, svcId, time);
  const qualSt = stateAt(result, props.quality_service_id, time);
  const waterMeta = result.status?.[svcId];
  const qualMeta = result.status?.[props.quality_service_id];
  const bp = result.bypass_effects?.[svcId];

  // Water back on: the EE water plan's fix is ready (generator / technician), the area turns green.
  // If the water quality is still not guaranteed, the area stays yellow with a green edge.
  if (waterMeta?.restored_at != null && time >= waterMeta.restored_at) {
    const wasDry = waterMeta.down_at <= waterMeta.restored_at;
    const how = `${wasDry ? "Water back" : "Pump back before the tank ran dry"} at T+${waterMeta.restored_at}m: ${waterMeta.restored_by}`;
    if (qualSt) {
      return { code: "quality", restored: true, label: "WATER BACK · QUALITY ALERT",
               detail: `${how}. Treatment / chlorination still offline since T+${qualMeta?.down_at ?? time}m` };
    }
    return { code: "restored", label: wasDry ? "WATER BACK" : "PUMP BACK IN TIME", detail: how };
  }

  // Tap is dry, but the EE plan's water tankers are already there: blue, not red (red = no water at all)
  if (waterSt && waterMeta?.tankers_from != null && time >= waterMeta.tankers_from) {
    return {
      code: "tankers",
      label: waterMeta.tankers_spare ? "ON SPARE TANKERS" : "ON WATER TANKERS",
      detail: `Tap dry since T+${waterMeta.down_at}m · ${waterMeta.tankers_spare ? "the hospital's spare tankers" : "water tankers"} since T+${waterMeta.tankers_from}m`,
    };
  }
  if (waterSt) {
    return {
      code: "outage",
      label: props.zone === "hospital" ? "HOSPITAL WATER OUTAGE" : "NO WATER PRESSURE",
      detail: `${svcId} down since T+${waterMeta?.down_at ?? time}m`,
    };
  }
  if (qualSt) {
    return {
      code: "quality",
      label: "WATER QUALITY ALERT",
      detail: `Treatment / chlorination offline since T+${qualMeta?.down_at ?? time}m`,
    };
  }

  // Active 50% emergency manual bypass (real 15m crew arrival time + EE hydraulic load!)
  if (bp && time >= bp.fault_at) {
    if (time < bp.ready_at) {
      if (bp.role !== "donor_50pct") {
        const wait = bp.ready_at - time;
        return {
          code: "warning",
          label: `VALVE CREW (${wait}m)`,
          detail: `Field crew opening manual tie valve at T+${bp.ready_at}m (${bp.donor_label})`,
        };
      }
    } else {
      const loadTxt = bp.capacity_m3h ? ` · ${bp.used_m3h}/${bp.capacity_m3h} m³/h` : "";
      return {
        code: "bypass",
        label: bp.role === "donor_50pct" ? "SHARING 50%" : "EMERGENCY 50%",
        detail:
          bp.role === "donor_50pct"
            ? `Conservation mode (50% demand) sharing supply via manual valve${loadTxt}`
            : `Sustained at 50% via ${bp.donor_label} since T+${bp.ready_at}m${loadTxt}`,
      };
    }
  }

  const pumpsBroken = props.redundant_water
    ? props.pump_nodes.every((pid) => stateAt(result, pid, time) !== null)
    : props.pump_nodes.some((pid) => stateAt(result, pid, time) !== null);

  // Orange warning applies ONLY as a pre-warning before RED (water outage / tank draining), never before yellow
  if (waterMeta && waterMeta.state !== "ok" && waterMeta.down_at > time && pumpsBroken) {
    const minsLeft = waterMeta.down_at - time;
    const hasTank = props.has_local_tank || props.zone === "hospital";
    return {
      code: "warning",
      label: hasTank ? `TANK DRAINING (${minsLeft}m)` : `FAILING IN ${minsLeft}m`,
      detail: hasTank
        ? `On-site reservoir buying time — empties at T+${waterMeta.down_at}m`
        : `Direct-boost pump offline — loses water at T+${waterMeta.down_at}m`,
    };
  }
  return { code: "ok", label: "Normal", detail: "Water supply & quality normal" };
}

export default function CityMapPage(props) {
  const {
    graph, result, time, setTime, playing, setPlaying,
    attacked, isolated, bypasses = [], toggleBypass, mode, setMode,
    onNodeClick, run, clear, labels, go, feed, actuation,
  } = props;

  const [hoveredId, setHoveredId] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [satDark, setSatDark] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showHydrants, setShowHydrants] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  // Interactive SVG camera (pan & zoom)
  const [view, setView] = useState({ vx: 0, vy: 0, vw: W, vh: H });
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const didDragRef = useRef(false);

  const zoomLevel = W / view.vw;
  const uiScale = Math.max(0.32, Math.min(1.0, 1.25 / Math.pow(zoomLevel, 0.72)));

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;

      setView((v) => {
        const nextW = v.vw * factor;
        const clamped = clampView(v.vx, v.vy, nextW, (nextW / W) * H);
        const anchorX = v.vx + relX * v.vw;
        const anchorY = v.vy + relY * v.vh;
        return clampView(
          anchorX - relX * clamped.vw,
          anchorY - relY * clamped.vh,
          clamped.vw,
          clamped.vh
        );
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function zoomBy(factor) {
    setView((v) => {
      const cx = v.vx + v.vw / 2;
      const cy = v.vy + v.vh / 2;
      const nextW = v.vw * factor;
      const clamped = clampView(0, 0, nextW, (nextW / W) * H);
      return clampView(cx - clamped.vw / 2, cy - clamped.vh / 2, clamped.vw, clamped.vh);
    });
  }

  function focusOn(lon, lat, zoom) {
    if (lon == null || zoom <= 1) {
      setView({ vx: 0, vy: 0, vw: W, vh: H });
      return;
    }
    const [px, py] = projectMercator([lon, lat]);
    const nw = W / zoom;
    const nh = H / zoom;
    setView(clampView(px - nw / 2, py - nh / 2, nw, nh));
  }

  function onPointerDown(e) {
    if (e.button !== 0) return;
    didDragRef.current = false;
    dragRef.current = { x: e.clientX, y: e.clientY, vx: view.vx, vy: view.vy, vw: view.vw, vh: view.vh };
  }

  function onPointerMove(e) {
    const d = dragRef.current;
    const el = svgRef.current;
    if (!d || !el) return;
    const dxPx = e.clientX - d.x;
    const dyPx = e.clientY - d.y;
    if (Math.hypot(dxPx, dyPx) > 4) didDragRef.current = true;
    if (!didDragRef.current) return;
    const rect = el.getBoundingClientRect();
    const dxWorld = (dxPx / rect.width) * d.vw;
    const dyWorld = (dyPx / rect.height) * d.vh;
    setView(clampView(d.vx - dxWorld, d.vy - dyWorld, d.vw, d.vh));
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  const { zones, facilities, facById, nhoodLabels, streetDots } = useMemo(() => {
    const zList = [];
    const fList = [];
    const byNh = {};

    for (const feat of geoData.features) {
      if (feat.properties.feature_kind === "neighborhood_zone") {
        const [cx, cy] = projectMercator(feat.properties.centroid);
        zList.push({
          id: feat.id,
          props: feat.properties,
          d: geometryToPath(feat.geometry),
          cx,
          cy,
        });

        const key = feat.properties.neighborhood_he;
        if (!byNh[key]) byNh[key] = { name: key, sx: 0, sy: 0, w: 0, pop: 0, zone: feat.properties.zone };
        const weight = Math.max(feat.properties.population, 400);
        byNh[key].sx += cx * weight;
        byNh[key].sy += cy * weight;
        byNh[key].w += weight;
        byNh[key].pop += feat.properties.population;
      } else if (feat.properties.feature_kind === "facility") {
        const [x, y] = projectMercator(feat.geometry.coordinates);
        fList.push({ id: feat.id, props: feat.properties, x, y });
      }
    }

    const facLookup = Object.fromEntries(fList.map((f) => [f.props.node_id, f]));

    for (const z of zList) {
      const pump = facLookup[z.props.pump_nodes[0]];
      const dist = pump ? Math.hypot(z.cx - pump.x, z.cy - pump.y) : 350;
      z.impactOpacity = Math.max(0.20, Math.min(0.42, 0.44 - (dist / 620) * 0.22));
    }

    const labelsList = Object.values(byNh).map((n) => ({
      name: n.name,
      x: n.sx / n.w,
      y: n.sy / n.w,
      pop: n.pop,
      zone: n.zone,
    }));

    const dots = (geoData.grid_points || []).map((gp) => {
      const [x, y] = projectMercator([gp.lon, gp.lat]);
      return { ...gp, x, y };
    });

    return {
      zones: zList,
      facilities: fList,
      facById: facLookup,
      nhoodLabels: labelsList,
      streetDots: dots,
    };
  }, []);

  // Build ALL map links dynamically from the live backend `graph` (100% synced with Digital Twin!)
  const mapLinks = useMemo(() => {
    if (!graph) return [];
    const out = [];
    // 1. Every cyber network link between pinned nodes
    for (const l of graph.network_links) {
      if (facById[l.a] && facById[l.b]) {
        out.push({ from: l.a, to: l.b, kind: "cyber", sourceType: "network" });
      }
    }
    // 2. Every operational dependency between pinned nodes (map hospital_power -> hospital_water pin at Soroka)
    const resolvePin = (id) => (id === "hospital_power" ? "hospital_water" : id);
    for (const d of graph.dependencies) {
      const fromId = resolvePin(d.depends_on);
      const toId = resolvePin(d.node);
      if (fromId !== toId && facById[fromId] && facById[toId]) {
        const srcType = facById[fromId].props.type;
        const kind = srcType === "power" ? "power" : (toId === "water_tank" || fromId === "water_tank") ? "water" : "dep";
        out.push({ from: fromId, to: toId, depSource: d.depends_on, kind, sourceType: "dependency" });
      }
    }
    return out;
  }, [graph, facById]);

  const stats = useMemo(() => {
    let totalPop = 0;
    let noWaterPop = 0;
    let qualityPop = 0;
    let atRiskPop = 0;
    let elderlyAffected = 0;
    let childrenAffected = 0;
    let hydrantsDown = 0;
    let totalHydrants = 0;
    let clinicsAffected = 0;
    let totalClinics = 0;
    let sorokaStatus = { code: "ok", label: "NORMAL" };

    const affectedNhoods = new Map();

    for (const z of zones) {
      const p = z.props;
      const st = zoneStatusAt(p, result, time);
      totalPop += p.population;
      totalHydrants += p.fire_hydrants;
      totalClinics += p.health_clinics;

      if (p.zone === "hospital") sorokaStatus = st;
      if (stateAt(result, p.quality_service_id, time)) qualityPop += p.population;

      if (st.code === "outage" || st.code === "tankers") {    // tap is dry in both (tankers give drinking water)
        noWaterPop += p.population;
        elderlyAffected += p.elderly_65_plus;
        childrenAffected += p.children_0_17;
        hydrantsDown += p.fire_hydrants;
        clinicsAffected += p.health_clinics;
        affectedNhoods.set(p.neighborhood_he, (affectedNhoods.get(p.neighborhood_he) || 0) + p.population);
      } else if (st.code === "quality") {
        clinicsAffected += p.health_clinics;
      } else if (st.code === "warning") {
        atRiskPop += p.population;
      }
    }

    const affectedPct = totalPop ? Math.round((100 * noWaterPop) / totalPop) : 0;
    const topAffected = [...affectedNhoods.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

    return {
      totalPop, noWaterPop, qualityPop, atRiskPop, affectedPct,
      elderlyAffected, childrenAffected, hydrantsDown, totalHydrants,
      clinicsAffected, totalClinics, sorokaStatus, topAffected,
    };
  }, [zones, result, time]);

  const activeZone = zones.find((z) => z.id === (hoveredId || selectedId)) || null;
  const activeZoneStatus = activeZone ? zoneStatusAt(activeZone.props, result, time) : null;

  return (
    <div className="twin-layout">
      <div className="map geo-wrap">
        <div className="geo-topbar">
          <div>
            <h1>Be&apos;er Sheva HD Satellite Twin</h1>
            <span className="muted">
              {facilities.length} synced graph nodes · 6 water zones · {stats.totalPop.toLocaleString()} residents · Zoom {zoomLevel.toFixed(1)}x
            </span>
          </div>
          <div className="row wrap">
            <label className="geo-toggle">
              <input type="checkbox" checked={satDark} onChange={(e) => setSatDark(e.target.checked)} />
              Tactical dark
            </label>
            <label className="geo-toggle">
              <input type="checkbox" checked={showHydrants} onChange={(e) => setShowHydrants(e.target.checked)} />
              Street grid
            </label>
            <label className="geo-toggle">
              <input type="checkbox" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} />
              Graph links
            </label>
            <label className="geo-toggle">
              <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
              Labels
            </label>
          </div>
        </div>

        <div className="geo-canvas">
          <div className="geo-focus-bar">
            {FOCUS_PRESETS.map((p) => (
              <button key={p.id} className="geo-focus-btn" onClick={() => focusOn(p.lon, p.lat, p.zoom)}>
                {p.label}
              </button>
            ))}
          </div>

          <div className="geo-zoom-ctrl">
            <button title="Zoom in" onClick={() => zoomBy(1 / 1.35)}>+</button>
            <button title="Zoom out" onClick={() => zoomBy(1.35)}>−</button>
            <button title="Reset view" onClick={() => focusOn(null, null, 1)}>1:1</button>
          </div>

          <svg
            ref={svgRef}
            viewBox={`${view.vx} ${view.vy} ${view.vw} ${view.vh}`}
            className={"geo-svg" + (zoomLevel > 1.02 ? " grabbable" : "")}
            role="img"
            aria-label="Be'er Sheva HD Satellite Water Map"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
          >
            <defs>
              <radialGradient id="impact-glow-red" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ef4444" stopOpacity="0.48" />
                <stop offset="55%" stopColor="#ef4444" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="impact-glow-orange" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#f97316" stopOpacity="0.42" />
                <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* 0. Offline Zoom-15 HD Satellite Photo */}
            <image
              href={satImg}
              x="0"
              y="0"
              width={W}
              height={H}
              preserveAspectRatio="none"
              className={satDark ? "geo-sat-img tactical" : "geo-sat-img natural"}
            />

            {/* 1. Built-Up Neighborhood Polygons */}
            {zones.map((z) => {
              const st = zoneStatusAt(z.props, result, time);
              const isSelected = z.id === selectedId;
              const isHovered = z.id === hoveredId;
              const dynOpacity =
                st.code === "outage" ? z.impactOpacity
                : st.code === "warning" ? z.impactOpacity * 0.85
                : st.code === "bypass" ? 0.24
                : st.code === "restored" ? 0.26
                : st.code === "tankers" ? 0.32
                : st.code === "quality" ? 0.22
                : undefined;

              return (
                <path
                  key={z.id}
                  d={z.d}
                  style={{
                    ...(dynOpacity !== undefined ? { fillOpacity: dynOpacity } : {}),
                    strokeWidth: (isSelected ? 4 : isHovered ? 3.2 : st.code !== "ok" ? 2.6 : 1.5) * uiScale,
                  }}
                  className={
                    `geo-poly zone-${z.props.zone} status-${st.code}` + (st.restored ? " restored-edge" : "") +
                    (isSelected ? " selected" : "") +
                    (isHovered ? " hovered" : "")
                  }
                  onMouseEnter={() => setHoveredId(z.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    if (didDragRef.current) return;
                    setSelectedId(z.id === selectedId ? null : z.id);
                  }}
                  onDoubleClick={() => focusOn(z.props.centroid[0], z.props.centroid[1], 3.2)}
                />
              );
            })}

            {/* 2. Real Street-Level Water Grid Points */}
            {showHydrants && result && streetDots.map((pt, i) => {
              const wDown = stateAt(result, pt.svc, time) !== null;
              const qDown = stateAt(result, "water_quality", time) !== null;
              if (!wDown && !qDown) return null;
              return (
                <circle
                  key={i}
                  cx={pt.x}
                  cy={pt.y}
                  r={(wDown ? 4.4 : 3.2) * uiScale}
                  className={wDown ? "geo-dot-outage" : "geo-dot-quality"}
                />
              );
            })}

            {/* 3. Localized Radial Halo on Attacked / Down Facilities */}
            {facilities.map((f) => {
              const nid = f.props.node_id;
              const st = stateAt(result, nid, time);
              if (st !== "compromised" && st !== "down") return null;
              const r = nid.startsWith("plc_pump") ? 135 : nid === "power_substation" ? 125 : 85;
              return (
                <circle
                  key={`halo_${f.id}`}
                  cx={f.x}
                  cy={f.y}
                  r={r}
                  fill={st === "compromised" ? "url(#impact-glow-red)" : "url(#impact-glow-orange)"}
                  style={{ pointerEvents: "none" }}
                />
              );
            })}

            {/* 4. Live Graph Links (100% synced from backend graph.network_links + graph.dependencies) */}
            {showLinks && mapLinks.map((l, idx) => {
              const a = facById[l.from];
              const b = facById[l.to];
              if (!a || !b) return null;
              const stA = stateAt(result, l.depSource || l.from, time);
              const stB = stateAt(result, l.to, time);
              const hotCyber = l.sourceType === "network" && stA === "compromised" && stB === "compromised";
              const brokenDep = l.sourceType === "dependency" && stA !== null;
              return (
                <line
                  key={idx}
                  x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  style={{ strokeWidth: (hotCyber ? 4.8 : brokenDep ? 4.0 : 2.3) * uiScale }}
                  className={
                    `geo-link kind-${l.kind}` +
                    (hotCyber ? " hot" : "") +
                    (brokenDep ? " broken" : "")
                  }
                />
              );
            })}

            {/* 4b. Active Manual Air-Gapped Mechanical Bypass Pipes (faint while crew en route, bright green once opened!) */}
            {MANUAL_BYPASS_DEFS.filter((b) => bypasses.includes(b.id)).flatMap((b) =>
              b.pipes.map((p, idx) => {
                const a = facById[p.from];
                const bPin = facById[p.to];
                if (!a || !bPin) return null;
                const eff = result?.bypass_effects?.[p.svc];
                const activeNow = eff && time >= eff.ready_at;
                return (
                  <line
                    key={`bp_${b.id}_${idx}`}
                    x1={a.x} y1={a.y} x2={bPin.x} y2={bPin.y}
                    style={{
                      strokeWidth: (activeNow ? 5.8 : 3.2) * uiScale,
                      opacity: activeNow ? 0.98 : 0.45,
                    }}
                    className="geo-link kind-bypass"
                  />
                );
              })
            )}

            {/* 5. Neighborhood Labels */}
            {showLabels && nhoodLabels.map((lbl) => (
              <text
                key={lbl.name}
                x={lbl.x}
                y={lbl.y}
                style={{ fontSize: (lbl.zone === "hospital" ? 21 : 19) * uiScale, strokeWidth: 6 * uiScale }}
                className={"geo-nh-label" + (lbl.zone === "hospital" ? " hospital" : "")}
                textAnchor="middle"
              >
                {lbl.name}
              </text>
            ))}

            {/* 6. All 19 Interactive Infrastructure Pins (100% synced with Digital Twin) */}
            {facilities.map((f) => {
              const nid = f.props.node_id;
              const st = stateAt(result, nid, time);
              const isAttacked = attacked.includes(nid);
              const isIsolated = isolated.includes(nid);
              const baseColor = TYPE[f.props.type]?.color || "#38bdf8";
              const fill = st ? STATE[st].color : baseColor;

              return (
                <g
                  key={f.id}
                  transform={`translate(${f.x}, ${f.y}) scale(${uiScale})`}
                  className={"geo-pin" + (st === "compromised" ? " hacked" : "")}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (didDragRef.current) return;
                    if (f.props.type === "service") {
                      // Clicking Soroka pin inspects the hospital polygon instead of falsely marking a service as HACKED
                      setSelectedId("sa_634");
                      return;
                    }
                    onNodeClick(null, { id: nid });
                  }}
                >
                  <title>{`${f.props.label_he} — ${f.props.role} (Click to ${mode})`}</title>
                  {f.props.has_tank && (
                    <circle r="22" fill="none" stroke="#06b6d4" strokeWidth="2.8" strokeDasharray="6 3" />
                  )}
                  {(st === "compromised" || isAttacked) && (
                    <circle r="29" className="geo-pin-pulse" fill="none" stroke="#ef4444" strokeWidth="3.6" />
                  )}
                  <circle
                    r="16"
                    fill={fill}
                    stroke={isAttacked ? "#fecaca" : isIsolated ? "#cbd5e1" : "#ffffff"}
                    strokeWidth={isAttacked || isIsolated ? 4.2 : 2.8}
                    strokeDasharray={isIsolated ? "6 3" : undefined}
                  />
                  <text y="5" textAnchor="middle" className="geo-pin-code">{pinCode(nid, f.props.has_tank)}</text>
                  <rect x="-98" y="20" width="196" height="25" rx="6" fill="#070d1a" fillOpacity="0.9" stroke="#334155" strokeWidth="1.4" />
                  <text y="37" textAnchor="middle" className="geo-pin-label">
                    {labels[nid] || f.props.label_en}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Live Parallel Telemetry Stream Dock (synced with Data Feed page!) */}
        {feed && (
          <div className="geo-feed-dock">
            {!feed.report ? (
              <div className="row between wrap">
                <span className="muted">
                  <strong style={{ color: "var(--text)" }}>Live SCADA / SOC Stream:</strong> No feed running.
                </span>
                <div className="row">
                  {feed.presets?.[0] && (
                    <button
                      className="primary"
                      style={{ padding: "5px 12px", fontSize: 12 }}
                      disabled={feed.busy}
                      onClick={() => feed.loadPreset(feed.presets[0].name)}
                    >
                      Start Live Feed ({feed.presets[0].lines} lines)
                    </button>
                  )}
                  <button className="ghost small" onClick={() => go("feed")}>
                    Open Full Feed / Upload
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="row between wrap" style={{ gap: 8 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <span className={"geo-live-dot" + (feed.streaming ? " on" : "")} />
                    <strong style={{ fontSize: 12 }}>
                      LIVE FEED · L{feed.cursor}/{feed.report.lines.length}
                    </strong>
                    <span className={feed.detectionsSoFar.length ? "red" : "green"} style={{ fontSize: 12, fontWeight: 700 }}>
                      ({feed.detectionsSoFar.length}/{feed.report.detections.length} attacks)
                    </span>
                    <button
                      className="primary"
                      style={{ padding: "3px 10px", fontSize: 11.5 }}
                      onClick={() => {
                        if (feed.cursor >= feed.report.lines.length) feed.setCursor(0);
                        feed.setStreaming(!feed.streaming);
                      }}
                    >
                      {feed.streaming ? "Pause" : feed.cursor >= feed.report.lines.length ? "Replay" : "Play"}
                    </button>
                    <button
                      className="ghost small"
                      style={{ padding: "3px 8px", fontSize: 11.5 }}
                      disabled={feed.cursor >= feed.report.lines.length}
                      onClick={feed.jumpNext}
                    >
                      Next Attack -&gt;
                    </button>
                    <button
                      className="ghost small"
                      style={{ padding: "3px 8px", fontSize: 11.5 }}
                      onClick={() => { feed.setStreaming(false); feed.setCursor(0); }}
                    >
                      Reset
                    </button>
                    {feed.setAutoPause && (
                      <label
                        className="geo-toggle"
                        style={{ fontSize: 11.5, marginLeft: 4 }}
                        title="Pause automatically when a new cyber attack hits so you can isolate and open manual bypasses live"
                      >
                        <input
                          type="checkbox"
                          checked={!!feed.autoPause}
                          onChange={(e) => feed.setAutoPause(e.target.checked)}
                        />
                        Auto-pause
                      </label>
                    )}
                    {!feed.streaming && feed.cursor > 0 && feed.report.lines[feed.cursor - 1]?.is_attack && (
                      <span
                        className="chip red"
                        style={{ fontSize: 11, padding: "2px 8px", fontWeight: 700 }}
                      >
                        ATTACK HIT — ISOLATE / BYPASS &amp; PLAY
                      </span>
                    )}
                  </div>
                  <div className="row" style={{ flex: 1, minWidth: 160, maxWidth: 300 }}>
                    <input
                      type="range"
                      min="0"
                      max={feed.report.lines.length}
                      value={feed.cursor}
                      onChange={(e) => { feed.setStreaming(false); feed.setCursor(+e.target.value); }}
                    />
                  </div>
                </div>
                <div className="geo-feed-lines">
                  {feed.report.lines.slice(Math.max(0, feed.cursor - 3), feed.cursor).map((l) => (
                    <div
                      key={l.line_no}
                      className={"geo-feed-line" + (l.is_attack ? " atk" : "")}
                      style={l.is_feedback ? { background: "rgba(16, 185, 129, 0.14)", borderLeft: "3px solid #10b981" } : undefined}
                    >
                      <span className="mono" style={{ minWidth: 32 }}>L{l.line_no}</span>
                      <span className="mono" style={{ minWidth: 92, color: l.is_attack ? "var(--attack-text, #fca5a5)" : l.is_feedback ? "#4ade80" : "var(--ui-accent-text, #38bdf8)" }}>{l.source}</span>
                      <span className="mono" style={{ minWidth: 108, color: "var(--text, #e2e8f0)" }}>{l.asset}</span>
                      <span className="geo-feed-msg" style={l.is_feedback ? { color: "#10b981", fontWeight: 600 } : undefined}>{l.msg}</span>
                    </div>
                  ))}
                  {feed.cursor === 0 && (
                    <div className="muted" style={{ fontSize: 11.5 }}>Press Play or Next Attack to stream live telemetry onto the map.</div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <div className="legend">
          <span><i style={{ background: "#38bdf8" }} />Normal</span>
          <span><i style={{ background: "#10b981" }} />Emergency 50% (manual valve)</span>
          <span><i style={{ background: "#f97316" }} />Tank draining / valve crew en route</span>
          <span><i style={{ background: "#eab308" }} />Water quality alert</span>
          <span><i style={{ background: "#ef4444" }} />Water outage</span>
          <span><i style={{ background: "#38bdf8" }} />On water tankers (tap dry)</span>
          <span><i style={{ background: "#22c55e" }} />Water back (fix ready)</span>
          <span><i style={{ background: "#eab308", outline: "2px solid #4ade80" }} />Water back, quality alert</span>
        </div>
      </div>

      {/* Right Command Side Panel */}
      <aside className="side">
        <section className="card">
          <h3>Map Scenario Controls</h3>
          <div className="seg">
            <button className={mode === "attack" ? "on attack" : ""} onClick={() => setMode("attack")}>Attack</button>
            <button className={mode === "isolate" ? "on isolate" : ""} onClick={() => setMode("isolate")}>Isolate</button>
          </div>
          <p className="hint">Click any node on the map (including SCADA, OT Switch, Core Switch, or local PLCs) and press Run.</p>
          <div className="chips">
            {attacked.map((id) => <span key={id} className="chip red">ATK: {labels[id] || id}</span>)}
            {isolated.map((id) => <span key={id} className="chip gray">ISO: {labels[id] || id}</span>)}
          </div>
          <div className="row between">
            <button className="ghost" onClick={clear}>Clear</button>
            <button className="primary" onClick={run} disabled={!attacked.length}>Run Simulation</button>
          </div>
        </section>

        {/* Manual Air-Gapped Field Bypasses (Non-Digital Resilience) */}
        {toggleBypass && (
          <section className="card">
            <h3>Manual Field Bypasses (Air-Gapped)</h3>
            <div className="geo-bypass-list">
              {MANUAL_BYPASS_DEFS.map((b) => {
                const on = bypasses.includes(b.id);
                return (
                  <button
                    key={b.id}
                    className={"geo-bypass-btn" + (on ? " active" : "")}
                    onClick={() => toggleBypass(b.id)}
                    title={b.desc}
                  >
                    <div className="row between">
                      <strong>{b.title}</strong>
                      <span className="badge" style={{ background: on ? "#15803d" : "#334155" }}>
                        {on ? "OPEN" : "CLOSED"}
                      </span>
                    </div>
                    <div className="hint" style={{ textAlign: "left", marginTop: 2 }}>{b.desc}</div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Bi-Directional Closed-Loop Actuation (Digital Twin -> Physical Grid -> Field ACK) */}
        {actuation && (
          <section className="card">
            <div className="row between">
              <h3>Closed-Loop Field Sync</h3>
              <span
                className="badge"
                style={{
                  background: actuation.synced ? "#15803d" : actuation.hasPending ? "#b45309" : "#334155",
                }}
              >
                {actuation.synced ? "SYNCED TO FIELD" : actuation.hasPending ? "SANDBOX ONLY" : "IDLE"}
              </span>
            </div>
            <p className="hint" style={{ marginTop: 4 }}>
              Human-in-the-Loop: approve your simulated isolations/bypasses to dispatch real protocol commands (Digital -&gt; Physical) and receive live sensor ACK feedback.
            </p>
            <button
              className="primary"
              style={{ width: "100%", marginTop: 6 }}
              disabled={actuation.busy || (!isolated.length && !bypasses.length) || actuation.synced}
              onClick={actuation.deploy}
            >
              {actuation.busy
                ? "Dispatching Commands..."
                : actuation.synced
                ? "Commands Active in Physical Field"
                : "Approve & Deploy to Field (Digital -> Physical)"}
            </button>
            {actuation.err && <p className="red" style={{ fontSize: 12, marginTop: 6 }}>{actuation.err}</p>}
            {actuation.log.length > 0 && (
              <div style={{ marginTop: 8, maxHeight: 150, overflowY: "auto", display: "flex", flexDirection: "column", gap: 5 }}>
                {actuation.log.slice(-4).reverse().map((cmd) => (
                  <div
                    key={cmd.id}
                    style={{
                      background: "#071510",
                      border: "1px solid #166534",
                      borderRadius: 6,
                      padding: "5px 7px",
                      fontSize: 11,
                    }}
                  >
                    <div className="row between">
                      <strong style={{ color: "#4ade80" }}>{cmd.id} · {cmd.protocol}</strong>
                      <span className="mono muted">T+{cmd.at_minute}m</span>
                    </div>
                    <div className="mono" style={{ color: "#e2e8f0", marginTop: 2 }}>{cmd.command}</div>
                    <div style={{ color: "#86efac", marginTop: 2 }}>{cmd.ack}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {(result || feed?.report) && (
          <section className="card">
            <div className="row between">
              <h3>Timeline (T + {time}m)</h3>
              <button className="ghost small" onClick={() => { if (time >= MAX_T) setTime(0); setPlaying(!playing); }}>
                {playing ? "Pause" : "Play"}
              </button>
            </div>
            <input
              type="range"
              min="0"
              max={MAX_T}
              value={time}
              onChange={(e) => { setPlaying(false); setTime(+e.target.value); }}
            />
          </section>
        )}

        <div className="kpis">
          <div className="kpi">
            <span>Without Water</span>
            <b className={stats.noWaterPop > 0 ? "red" : stats.atRiskPop > 0 ? "orange" : "green"}>
              {stats.noWaterPop.toLocaleString()}
              <small>({stats.affectedPct}%)</small>
            </b>
          </div>
          <div className="kpi">
            <span>Elderly 65+ Hit</span>
            <b className={stats.elderlyAffected > 0 ? "red" : "green"}>
              {stats.elderlyAffected.toLocaleString()}
            </b>
          </div>
          <div className="kpi">
            <span>Hydrants Dry</span>
            <b className={stats.hydrantsDown > 0 ? "orange" : "green"}>
              {stats.hydrantsDown.toLocaleString()}
              <small>/{stats.totalHydrants.toLocaleString()}</small>
            </b>
          </div>
          <div className="kpi">
            <span>Clinics Hit</span>
            <b className={stats.clinicsAffected > 0 ? "orange" : "green"}>
              {stats.clinicsAffected}
              <small>/{stats.totalClinics}</small>
            </b>
          </div>
        </div>

        {/* Critical City & Municipal IT/Control Services (completes 100% parity with all 30 graph nodes) */}
        <section className={"card " + (stats.sorokaStatus.code === "outage" ? "geo-alert-red" : stats.sorokaStatus.code === "warning" || stats.qualityPop > 0 ? "warn" : "")}>
          <h3>City &amp; Control Services</h3>
          <div className="warn-row">
            <span>Soroka Water</span>
            <b>{stats.sorokaStatus.label}</b>
          </div>
          <div className="warn-row">
            <span>Water Quality</span>
            <b>{stats.qualityPop > 0 ? `${stats.qualityPop.toLocaleString()} alert` : "OK"}</b>
          </div>
          {EXTRA_SERVICES.map((sid) => {
            const st = stateAt(result, sid, time);
            return (
              <div key={sid} className="warn-row">
                <span>{labels[sid] || sid}</span>
                <b style={{ color: st ? STATE[st].color : "var(--green)" }}>{st ? STATE[st].text : "OK"}</b>
              </div>
            );
          })}
        </section>

        <section className="card">
          <h3>Area Inspector</h3>
          {activeZone ? (
            <div className="geo-inspector">
              <div className="row between">
                <strong>{activeZone.props.neighborhood_he}</strong>
                <span className={`badge geo-st-${activeZoneStatus.code}`}>{activeZoneStatus.label}</span>
              </div>
              <div className="muted">{activeZone.props.neighborhood_en} · CBS Area #{activeZone.props.stat_area}</div>
              <div className="geo-metrics">
                <div><span>{activeZone.props.zone === "hospital" ? "Patients & Staff" : "Residents"}</span><b>{activeZone.props.population.toLocaleString()}</b></div>
                <div><span>Children 0-17</span><b>{activeZone.props.children_0_17.toLocaleString()}</b></div>
                <div><span>Elderly 65+</span><b>{activeZone.props.elderly_65_plus.toLocaleString()}</b></div>
                <div><span>Fire Hydrants</span><b>{activeZone.props.fire_hydrants}</b></div>
              </div>
              {activeZone.props.special_note && (
                <div className="hint" style={{ color: "var(--ui-accent-text)", marginTop: 6 }}>{activeZone.props.special_note}</div>
              )}
              <div className="hint" style={{ marginTop: 8 }}>
                Fed by: <b>{activeZone.props.pump_nodes.map((id) => labels[id] || id).join(" + ")}</b>
                {activeZone.props.has_local_tank
                  ? ` (On-site tank: +${activeZone.props.buffer_minutes}m buffer)`
                  : " (Direct boost: 15m, no tank)"}
              </div>
              <div className="hint">{activeZoneStatus.detail}</div>
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Hover, click, or double-click any Be&apos;er Sheva neighborhood to zoom in and inspect residents, hydrants, and its local pumping station.
            </p>
          )}
        </section>

        {stats.topAffected.length > 0 && (
          <section className="card">
            <h3>Most Affected Neighborhoods</h3>
            <ul className="plan">
              {stats.topAffected.map(([name, pop]) => (
                <li key={name} className="between">
                  <span>{name}</span>
                  <b className="red">{pop.toLocaleString()} residents</b>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
