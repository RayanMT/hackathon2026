import Icon from "../components/Icon";
import TwinMap from "../components/TwinMap";
import { MAX_T, impactAt } from "../lib";

// The main map: choose what to attack / isolate, run, and watch it spread
export default function TwinPage(props) {
  const { graph, result, time, setTime, playing, setPlaying, attacked, isolated, mode, setMode,
          crews, setCrews, onNodeClick, run, clear, labels } = props;
  const { pct, lost, services } = impactAt(graph, result, time);

  return (
    <div className="twin-layout">
      <TwinMap graph={graph} result={result} time={time} attacked={attacked} isolated={isolated} onNodeClick={onNodeClick} />

      <aside className="side">
        <section className="card">
          <h3>Scenario</h3>
          <div className="seg">
            <button className={mode === "attack" ? "on attack" : ""} onClick={() => setMode("attack")}><Icon name="target" size={16} />Attack</button>
            <button className={mode === "isolate" ? "on isolate" : ""} onClick={() => setMode("isolate")}><Icon name="isolate" size={16} />Isolate</button>
          </div>
          <p className="hint">Click components on the map to {mode === "attack" ? "mark them as attacked" : "disconnect them"}.</p>
          <div className="chips">
            {attacked.map((id) => <span key={id} className="chip red"><Icon name="target" size={14} />{labels[id]}</span>)}
            {isolated.map((id) => <span key={id} className="chip gray"><Icon name="isolate" size={14} />{labels[id]}</span>)}
          </div>
          <div className="row between">
            <label className="crews">Repair crews
              <span className="stepper">
                <button onClick={() => setCrews(Math.max(1, crews - 1))}>−</button>
                <b>{crews}</b>
                <button onClick={() => setCrews(Math.min(6, crews + 1))}>+</button>
              </span>
            </label>
            <div className="row">
              <button className="ghost" onClick={clear}>Clear</button>
              <button className="primary" onClick={run} disabled={!attacked.length}><Icon name="play" size={15} />Run</button>
            </div>
          </div>
        </section>

        {result ? (
          <>
            <section className="card">
              <div className="row between">
                <h3>Playback</h3>
                <button className="ghost small" onClick={() => { if (time >= MAX_T) setTime(0); setPlaying(!playing); }}>
                  <Icon name={playing ? "pause" : "play"} size={14} />{playing ? "Pause" : "Play"}
                </button>
              </div>
              <input type="range" min="0" max={MAX_T} value={time}
                onChange={(e) => { setPlaying(false); setTime(+e.target.value); }} />
            </section>
            <div className="kpis">
              <div className="kpi"><span>Impact now</span>
                <b className={pct >= 50 ? "red" : pct > 0 ? "orange" : "green"}>{pct}%</b></div>
              <div className="kpi"><span>Services down</span>
                <b>{lost.length}<small>/{services.length}</small></b></div>
            </div>
            <p className="hint">More detail: Event Log, What-If and Recovery pages in the menu.</p>
          </>
        ) : (
          <section className="card empty">
            <div className="empty-icon"><Icon name="shield" size={25} /></div>
            <p>Pick a component to attack (try <b>Office PC</b>), then press <b>Run</b>.</p>
            <p className="muted">Then add an isolation (try <b>SCADA Server</b>) and compare.</p>
          </section>
        )}
      </aside>
    </div>
  );
}
