import { useEffect, useState } from "react";
import { Bot, Check, LogIn } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

const TEXT = {
  claude: ["Claude", "Mit deinem Claude-Abo, über Claude Code."],
  codex: ["ChatGPT", "Mit deinem normalen ChatGPT-Abo, über Codex von OpenAI. Kein API-Schlüssel nötig."],
};

/** Einstellungen → KI: welches Abo Cadence benutzt, installieren und anmelden. */
export default function KiSettings() {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [cmd, setCmd] = useState({});
  const load = () => api.ki().then(setD).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);

  const choose = async (id) => {
    try { await api.saveSettings({ ki: { anbieter: id } }); await load(); toast(`Cadence benutzt jetzt ${TEXT[id][0]}`); } catch (e) { setError(e.message); }
  };
  const setup = async (id) => {
    setError(null);
    try {
      const { command } = await api.kiSetup(id);
      if (command) setCmd({ ...cmd, [id]: command });
      else toast("Ein Fenster ist aufgegangen. Danach im Browser anmelden.");
    } catch (e) { setError(e.message); }
  };

  return (
    <section className="card account-card">
      <div className="account-head"><Bot size={20} /><div>
        <h2>KI</h2>
        <p className="muted small">Sucht die besten Stellen, prüft Untertitel und schreibt Titel und Skripte. Ein Abo reicht.</p>
      </div></div>
      {error && <div className="banner error">{error}</div>}
      {!d && !error && <p className="muted small">Prüfe, was eingerichtet ist …</p>}
      {d?.abos.map((a) => {
        const on = d.anbieter === a.id;
        return (
          <div key={a.id} className="twitch-login">
            <div className="row-between">
              <span><strong>{TEXT[a.id][0]}</strong><span className="muted small block">{TEXT[a.id][1]}</span></span>
              {on ? <span className="chip-soft"><Check size={13} />Ausgewählt</span> : <button className="btn sm" onClick={() => choose(a.id)}>Verwenden</button>}
            </div>
            <div className="row-between">
              <span className={`small ${a.logged_in ? "muted" : on ? "warn-text" : "muted"}`}>{a.logged_in ? "Angemeldet" : a.installed ? "Installiert, aber noch nicht mit dem Abo angemeldet" : "Noch nicht eingerichtet"}</span>
              {!a.logged_in && <button className="btn sm ghost" onClick={() => setup(a.id)}><LogIn size={13} />{a.installed ? "Anmelden" : "Installieren und anmelden"}</button>}
            </div>
            {cmd[a.id] && !a.logged_in && <p className="small">Im Terminal ausführen: <code>{cmd[a.id]}</code></p>}
          </div>
        );
      })}
    </section>
  );
}
