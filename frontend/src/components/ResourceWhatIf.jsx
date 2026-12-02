import "../water.css";

// What-if on resources: generators and technician teams. It changes the water plan on every page
// (map colors, Event Log, Recovery, cards), because the plan comes with the result (App.jsx).
export default function ResourceWhatIf({ crews, waterRes, setWaterRes }) {
  if (!setWaterRes) return null;
  const gens = waterRes?.generators ?? 2;
  const teams = waterRes?.teams ?? crews;
  const changed = gens !== 2 || teams !== crews;
  const step = (key, d, lo, hi) => {
    const now = key === "generators" ? gens : teams;
    setWaterRes({ generators: gens, teams, [key]: Math.max(lo, Math.min(hi, now + d)) });
  };
  return (
    <section className="card whatif">
      <span className="impact-label">What if we had…</span>
      <div className="stepper-row">
        <span>Generators</span>
        <span className="stepper">
          <button onClick={() => step("generators", -1, 0, 6)}>−</button><b>{gens}</b>
          <button onClick={() => step("generators", 1, 0, 6)}>+</button>
        </span>
      </div>
      <div className="stepper-row">
        <span>Technician teams</span>
        <span className="stepper">
          <button onClick={() => step("teams", -1, 1, 6)}>−</button><b>{teams}</b>
          <button onClick={() => step("teams", 1, 1, 6)}>+</button>
        </span>
      </div>
      <span className="hint">
        The plan, the map colors and the Event Log change with it.
        {changed && <> · <a onClick={() => setWaterRes({ generators: 2, teams: null })}>back to 2 generators / {crews} teams</a></>}
      </span>
    </section>
  );
}
