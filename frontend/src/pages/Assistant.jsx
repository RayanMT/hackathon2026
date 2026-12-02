import { useState } from "react";
import { ask } from "../lib";

// Chat with the AI about the current scenario.
// Backend endpoint: POST /api/ask  (AI teammate replaces the simple answer with an LLM)
export default function Assistant({ attacked, isolated, crews, labels }) {
  const [msgs, setMsgs] = useState([
    { from: "ai", text: "Hi, I'm the crisis assistant. Ask me about the current scenario." },
  ]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState("local");

  const examples = [
    "What is the situation right now?",
    "If I disconnect the SCADA server, what breaks?",
    "What is the fastest way to restore 80% of services?",
  ];

  async function send(text) {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { from: "me", text }]);
    setQ(""); setBusy(true);
    try {
      const history = msgs.slice(-6).map((message) => ({
        role: message.from === "me" ? "user" : "assistant",
        content: message.text,
      }));
      const r = await ask(text, attacked, isolated, crews, history, provider);
      setMsgs((m) => [...m, { from: "ai", text: r.answer }]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setMsgs((m) => [...m, { from: "ai", text: `⚠️ ${detail}` }]);
    }
    setBusy(false);
  }

  return (
    <div className="page chat-page">
      <div className="page-head">
        <div>
          <h1>AI Assistant</h1>
          <p className="muted">
            Scenario: {attacked.length ? "attack on " + attacked.map((a) => labels[a]).join(", ") : "none"}
            {isolated.length ? " · isolated: " + isolated.map((a) => labels[a]).join(", ") : ""}
          </p>
        </div>
      </div>
      <section className="card chat">
        <label className="row wrap provider-select">
          <span className="muted">Answer with</span>
          <select value={provider} onChange={(event) => setProvider(event.target.value)}>
            <option value="local">Local (Ollama)</option>
            <option value="groq">Groq Cloud</option>
          </select>
        </label>
        {provider === "groq" && (
          <p className="hint">
            Cloud mode sends your question, chat history, and retrieved context to Groq.
            Check your model's price and account limits.
          </p>
        )}
        <div className="chat-msgs">
          {msgs.map((m, i) => <div key={i} className={"bubble " + m.from}>{m.text}</div>)}
          {busy && <div className="bubble ai muted">Thinking…</div>}
        </div>
        <div className="chips">
          {examples.map((e) => <button key={e} className="chip-btn" onClick={() => send(e)}>{e}</button>)}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); send(q); }}>
          <input className="chat-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask a question…" />
          <button className="primary" disabled={busy}>Send</button>
        </form>
      </section>
    </div>
  );
}
