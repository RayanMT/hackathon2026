import Icon from "../components/Icon";
import { TYPE } from "../lib";

// Inventory of all components and how they depend on each other
export default function Assets({ graph, labels }) {
  const needs = (id) => graph.dependencies.filter((d) => d.node === id).map((d) => labels[d.depends_on]);
  const neededBy = (id) => graph.dependencies.filter((d) => d.depends_on === id).map((d) => labels[d.node]);
  const links = (id) => graph.network_links.filter((l) => l.a === id || l.b === id).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Assets</h1>
          <p className="muted">All {graph.nodes.length} components of the water system and their dependencies</p>
        </div>
      </div>
      <section className="card">
        <table className="table">
          <thead>
            <tr><th>Component</th><th>Type</th><th>Needs</th><th>Needed by</th><th>Network links</th><th>Criticality</th></tr>
          </thead>
          <tbody>
            {graph.nodes.map((n) => (
              <tr key={n.id}>
                <td><b className="asset-name"><Icon name={n.type} size={15} />{n.label}</b>{n.redundant && <span className="tag">redundant</span>}</td>
                <td><span className="badge" style={{ background: TYPE[n.type].color }}>{TYPE[n.type].name}</span></td>
                <td className="muted">{needs(n.id).join(", ") || "–"}</td>
                <td className="muted">{neededBy(n.id).join(", ") || "–"}</td>
                <td>{links(n.id) || "–"}</td>
                <td>{n.criticality ? "●".repeat(n.criticality) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
