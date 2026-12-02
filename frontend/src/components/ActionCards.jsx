import Icon from "./Icon";
import { useEffect, useState } from "react";
import { fetchWaterFromMap, feedAttackTimes } from "../lib";
import "../water.css";

const RANK = ["1st priority", "2nd priority", "3rd priority"];

// "What to do now": the 3 most important actions from the water engine, with a countdown.
// The clock is the map's clock (playback slider / play button), so the countdown moves with it.
// Order = importance (same as the Water page). Color = how much time is left.
export default function ActionCards({ result, crews, time, attacked, isolated, bypasses = [], feed, go }) {
  const [report, setReport] = useState(null);

  useEffect(() => {
    if (!result) { setReport(null); return; }
    let old = false;    // keep showing the last report until the new one arrives (no blinking)
    const scenario = { attacked, isolated, bypasses, attackTimes: feed?.report ? feedAttackTimes(feed) : {} };
    fetchWaterFromMap(result, crews, scenario).then((r) => { if (!old) setReport(r); }).catch(() => {});
    return () => { old = true; };
  }, [result, crews]);

  if (!result || !report) return null;
  const actions = report.actions ?? [];
  if (actions.length === 0) {
    return (
      <div className="act-cards">
        <div className="act-card act-empty"><span className="act-rank">Water</span>
          <span className="act-text"><Icon name="success" size={16} /> No water action needed. All pumps work.</span></div>
      </div>
    );
  }

  const upcoming = actions.filter((a) => a.by >= time);
  const passed = actions.filter((a) => a.by < time);
  // nothing left to count down: show the last actions that were due, so the screen is never empty
  const shown = upcoming.length ? upcoming.slice(0, 3) : [...passed].sort((a, b) => b.by - a.by).slice(0, 3);

  return (
    <>
      <div className="act-cards">
        {shown.map((a, i) => {
          const left = a.by - time;
          const level = left < 0 ? "passed" : left <= 10 ? "critical" : left <= 30 ? "warning" : "calm";
          const icon = { passed: "success", critical: "timer", warning: "warning", calm: "hourglass" }[level];
          return (
            <div key={a.text} className={"act-card " + level} onClick={() => go("water")} title="Open the Water page">
              <div className="act-top">
                <span className="act-rank"><Icon name={icon} size={14} /> {left < 0 ? "Was due" : RANK[i]}</span>
                <span className="act-clock">
                  {left < 0 ? `${-left}` : left === 0 ? "NOW" : left}
                  <small>{left < 0 ? "min ago" : left === 0 ? "" : "min left"}</small>
                </span>
              </div>
              <span className="act-text">{a.text}</span>
              <span className="act-place">{a.place} · by T+{a.by}</span>
            </div>
          );
        })}
      </div>
      <p className="act-foot">
        From the water engine · T+{time}
        {upcoming.length > 3 ? ` · ${upcoming.length - 3} more later` : ""}
        {passed.length ? ` · ${passed.length} already due` : ""} · <a onClick={() => go("water")}>all actions and why →</a>
      </p>
    </>
  );
}
