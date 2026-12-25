import { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Download, KeyRound, Loader2, RefreshCw, RotateCw } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

const gb = (b) => `${(b / 1e9).toFixed(1).replace(".", ",")} GB`;
/** Release-Text: Abschnitte zu Installation und Prüfsumme braucht hier niemand, **fett** wird fett. */
const Notes = ({ text }) => {
  const parts = text.replace(/\r/g, "").split(/\n(?=\*\*Installieren|SHA-256)/)[0].trim().replace(/^- /gm, "• ").split(/\*\*(.+?)\*\*/);
  return <div className="update-notes">{parts.map((p, i) => (i % 2 ? <strong key={i}>{p}</strong> : p))}</div>;
};

/** Einstellungen → Updates: suchen, laden, einspielen. Danach startet Cadence neu und die Seite lädt sich selbst. */
export default function Updates() {
  const [u, setU] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(null); // Zeitpunkt, ab dem auf den Neustart gewartet wird
  const [late, setLate] = useState(false);
  const loading = u?.download.status === "läuft";
  const from = useRef(null);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { setU(await fn()); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  useEffect(() => { run(() => api.update()); }, []);
  useEffect(() => {
    if (installing) return undefined;
    const t = setInterval(() => api.update().then(setU).catch(() => {}), loading ? 1000 : 5000);
    return () => clearInterval(t);
  }, [loading, installing]);

  // Nach dem Einspielen: erst muss der alte Server weg sein, dann der neue antworten
  useEffect(() => {
    if (!installing) return undefined;
    let gone = false;
    const t = setInterval(async () => {
      if (Date.now() - installing > 10 * 60_000) setLate(true);
      try {
        const now = await api.update();
        if (now.version !== from.current) window.location.reload();
        else if (gone) { setInstalling(null); setU(now); setError("Das Update wurde nicht eingespielt. Cadence läuft mit der bisherigen Version weiter."); }
      } catch { gone = true; }
    }, 2000);
    return () => clearInterval(t);
  }, [installing]);

  const install = async () => {
    setError(null);
    from.current = u.version;
    try { await api.updateInstall(); setInstalling(Date.now()); } catch (e) { setError(e.message); }
  };

  if (installing) return (
    <section className="card account-card">
      <div className="account-head"><Loader2 size={20} className="spin" /><div>
        <h2>Update wird eingespielt</h2>
        <p className="muted small">Das dauert ein paar Minuten. Cadence startet danach von selbst neu, und diese Seite lädt sich neu. PC bitte anlassen.</p>
      </div></div>
      {late && <div className="banner error">Das dauert ungewöhnlich lange. Starte Cadence über das Startmenü.</div>}
    </section>
  );

  const next = u?.new, ready = next && u.ready === next.version;
  return (
    <section className="card account-card">
      <div className="account-head"><ArrowUpCircle size={20} /><div>
        <h2>{next ? `Cadence ${next.version} ist da` : "Updates"}</h2>
        <p className="muted small">{u ? `Installiert: ${u.version}` : "Lade …"}{u && !next && !u.error && " · Du hast die neueste Version."}</p>
      </div></div>
      {(error || u?.error) && <div className="banner error">{error || u.error}</div>}
      {next?.notes && <Notes text={next.notes} />}
      {next && !u.installed && <p className="muted small">Das hier ist die Entwicklerversion. Neues holst du per „git pull“.</p>}
      {next && u.installed && loading && (
        <div className="upload-state">
          <div className="progress"><div className="bar" style={{ width: `${Math.round(u.download.progress * 100)}%` }} /></div>
          <div className="muted small">{Math.round(u.download.progress * 100)} % von {gb(next.size)} · Du kannst solange weiterarbeiten.</div>
        </div>
      )}
      {u?.download.status === "fehler" && !ready && <div className="banner error">{u.download.error}</div>}
      {ready && <p className="muted small">{u.busy.length ? `Noch nicht möglich: ${u.busy.join(", ")}.` : "Fertig geladen. Beim Einspielen startet Cadence neu, deine Videos und Einstellungen bleiben erhalten."}</p>}
      <div className="row-between">
        <button className="btn sm ghost" disabled={busy || loading} onClick={() => run(() => api.update(true))}>{busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}Nach Updates suchen</button>
        {next && u.installed && !loading && (ready
          ? <button className="btn primary" disabled={u.busy.length > 0} onClick={install}><RotateCw size={15} />Einspielen und neu starten</button>
          : <button className="btn primary" disabled={busy} onClick={() => run(api.updateDownload)}><Download size={15} />Update laden{next.size ? ` (${gb(next.size)})` : ""}</button>)}
      </div>
      {u && (u.need_token || u.has_token) && <Token has={u.has_token && !u.need_token} onSaved={(x) => { setU(x); setError(null); }} />}
    </section>
  );
}

function Token({ has, onSaved }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState(null);
  const save = async (value) => {
    setError(null);
    try { onSaved(await api.updateToken(value)); setToken(""); toast(value ? "Schlüssel gespeichert" : "Schlüssel entfernt"); } catch (e) { setError(e.message); }
  };
  if (has) return <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => save("")}><KeyRound size={13} />Update-Schlüssel entfernen</button>;
  return (
    <form className="yt-download" onSubmit={(e) => { e.preventDefault(); save(token); }}>
      <p className="muted small">Den Update-Schlüssel bekommst du von dem, der dir Cadence gegeben hat. Du brauchst ihn nur einmal, er bleibt auf diesem PC.</p>
      <div className="yt-input"><KeyRound size={16} />
        <input type="password" autoComplete="off" placeholder="Update-Schlüssel" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="btn sm primary" disabled={!token.trim()}>Speichern</button></div>
      {error && <div className="banner error">{error}</div>}
    </form>
  );
}
