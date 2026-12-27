import { useCallback, useEffect, useRef, useState } from "react";
import { FolderOutput, HardDrive, Loader2, RotateCw, Trash2, Undo2, Unplug, X } from "lucide-react";
import { api } from "../api.js";
import { ask } from "../ask.js";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";

export const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(".", ",")} GB` : `${Math.max(b > 0 ? 1 : 0, Math.round(b / 1e6))} MB`);

/** Einstellungen → Speicher: wo die Daten liegen, was Platz braucht, Umzug auf eine andere Festplatte (cadence/speicher.py). */
export default function Speicher() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [pick, setPick] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => api.speicher().then((x) => { if (x.kategorien) setS(x); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const run = async (what, fn, ok) => {
    setBusy(what);
    setError(null);
    try { await fn(); if (ok) toast(ok); await load(); } catch (e) { setError(e.message); }
    setBusy(null);
  };
  const removeVideo = async (v) => {
    const used = v.jobs.length > 0;
    if (await ask({ title: "Video löschen?", ok: "Löschen", danger: true,
      text: used ? `„${v.name}“ gehört zu ${v.jobs.length === 1 ? "einem Projekt" : `${v.jobs.length} Projekten`}. Fertige Shorts bleiben erhalten, neu schneiden oder rendern geht danach nicht mehr.` : `„${v.name}“ wird von keinem Projekt benutzt.` }))
      run(v.datei, () => api.speicherVideoLoeschen(v.datei), "Video gelöscht");
  };
  const cleanup = async () => {
    if (await ask({ title: "Alte Kopien löschen?", ok: "Löschen", danger: true, text: `Alles liegt schon am neuen Ort. In ${s.alt.pfad} werden ${gb(s.alt.bytes)} frei.` }))
      run("alt", api.speicherAufraeumen, "Alter Ordner aufgeräumt");
  };

  if (!s) return <section className="card account-card">{error ? <div className="banner error">{error}</div> : <p className="muted small"><Loader2 size={13} className="spin" /> Speicher wird gezählt …</p>}</section>;
  const kinds = s.kategorien.filter((k) => k.bytes > 500_000);
  const used = kinds.reduce((n, k) => n + k.bytes, 0);
  const videos = all ? s.videos : s.videos.slice(0, 6);
  return (<>
    <section className="card account-card">
      <div className="account-head"><HardDrive size={20} /><div>
        <h2>Speicherort</h2>
        <p className="muted small path-line" title={s.pfad}>{s.pfad}</p>
      </div>
      {!pick && <button className="btn push" disabled={s.test || !!busy} onClick={() => setPick(true)}><FolderOutput size={15} />Ort ändern</button>}</div>
      {error && <div className="banner error">{error}</div>}
      {pick ? <Umzug s={s} onClose={() => setPick(false)} /> : (
        <div className="store">
          <div className="store-sum"><strong>{gb(used)}</strong><span className="muted small">{s.frei != null && `${gb(s.frei)} frei von ${gb(s.gesamt)}`}</span></div>
          {used > 0 && <div className="store-bar">{kinds.map((k) => <i key={k.id} className={k.id} style={{ flexGrow: k.bytes }} title={`${k.name}: ${gb(k.bytes)}`} />)}</div>}
          <ul className="store-kinds">{kinds.map((k) => <li key={k.id}><i className={k.id} />{k.name}<span>{gb(k.bytes)}</span></li>)}</ul>
          {s.standard && s.ausserhalb.length > 0 && <p className="muted small">Dazu auf der Systemfestplatte: {s.ausserhalb.map((x) => `${x.name} ${gb(x.bytes)}`).join(", ")}.</p>}
        </div>
      )}
    </section>

    {s.alt && <section className="card account-card">
      <div className="row-between">
        <div><h2>Am alten Ort liegen noch {gb(s.alt.bytes)}</h2><p className="muted small path-line">{s.alt.pfad}</p></div>
        <button className="btn danger" disabled={!!busy} onClick={cleanup}>{busy === "alt" ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}Alte Kopien löschen</button>
      </div>
      <p className="muted small">Sieh vorher kurz nach, ob deine Videos und Shorts alle da sind.</p>
    </section>}

    {s.videos.length > 0 && <section className="card account-card">
      <div className="account-head"><div><h2>Importierte Videos</h2><p className="muted small">Die größten zuerst</p></div></div>
      <ul className="store-videos">
        {videos.map((v) => (
          <li key={v.datei}>
            <div><span className="ellipsis" title={v.name}>{v.name}</span>
              <span className="muted small ellipsis">{v.halb ? "Unvollständiger Download" : v.jobs.length ? `Benutzt in ${v.jobs.length === 1 ? "1 Projekt" : `${v.jobs.length} Projekten`}` : "Nicht benutzt"}</span></div>
            <span className="store-size">{gb(v.bytes)}</span>
            <button className="icon-btn sm danger" title="Video löschen" disabled={!!busy} onClick={() => removeVideo(v)}>{busy === v.datei ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}</button>
          </li>
        ))}
      </ul>
      {s.videos.length > 6 && <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setAll(!all)}>{all ? "Weniger zeigen" : `Alle ${s.videos.length} zeigen`}</button>}
    </section>}
  </>);
}

/** Ordner wählen, prüfen lassen, umziehen. Danach übernimmt SpeicherSperre den Bildschirm. */
function Umzug({ s, onClose }) {
  const [folder, setFolder] = useState(null); // null = noch keiner, "" = Standardordner
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);
  const last = useRef(0);
  const check = async (path) => {
    const nr = ++last.current;
    setFolder(path);
    setPlan(null);
    setError(null);
    try { const p = await api.speicherPruefen(path || null); if (nr === last.current) setPlan(p); } catch (e) { if (nr === last.current) setError(e.message); }
  };
  const start = async () => {
    setStarting(true);
    setError(null);
    try { await api.speicherUmziehen(folder || null); window.dispatchEvent(new Event("speicher-gesperrt")); } catch (e) { setError(e.message); setStarting(false); }
  };
  const problem = error || plan?.fehler;
  return (
    <div className="store-move">
      <p className="muted small">Wähle die Festplatte oder einen Ordner. Cadence legt dort „Cadence“ an und nimmt alle Videos, Shorts und die Spracherkennung mit. Zugangsdaten und Einstellungen bleiben auf diesem PC.</p>
      <FileBrowser folders onFolder={check} />
      {!s.standard && <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => check("")}><Undo2 size={14} />Zurück in den Standardordner</button>}
      {folder !== null && !plan && !error && <p className="muted small"><Loader2 size={12} className="spin" /> Ordner wird geprüft …</p>}
      {problem && <div className="banner error">{problem}</div>}
      {plan && !plan.fehler && (
        <div className="store-plan">
          <div><span className="muted small">{plan.vorhanden ? "Hier liegen schon Cadence-Daten" : "Neuer Speicherort"}</span><strong className="path-line">{plan.ziel}</strong></div>
          <span className="muted small">{plan.vorhanden ? "Cadence benutzt sie ab jetzt." : `${gb(plan.bedarf)} umziehen, ${gb(plan.frei)} frei`}</span>
        </div>
      )}
      {plan && !plan.fehler && plan.hinweis && <div className="hint warn-hint">{plan.hinweis}</div>}
      {plan && !plan.fehler && s.busy.length > 0 && <p className="muted small">Noch nicht möglich: {s.busy.join(", ")}.</p>}
      <div className="row-between">
        <button className="btn ghost" disabled={starting} onClick={onClose}>Abbrechen</button>
        <button className="btn primary" disabled={!plan || !!plan.fehler || starting || s.busy.length > 0} onClick={start}>
          {starting ? <Loader2 size={15} className="spin" /> : <FolderOutput size={15} />}{plan?.vorhanden ? "Diese Daten benutzen" : "Jetzt umziehen"}
        </button>
      </div>
    </div>
  );
}

/** Liegt über der ganzen App, solange der Umzug läuft oder die Festplatte fehlt. */
export function SpeicherSperre() {
  const [s, setS] = useState(null);
  const [on, setOn] = useState(false);
  const [pick, setPick] = useState(false);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [gone, setGone] = useState(false);
  const restart = useRef(false);
  useEffect(() => {
    const lock = () => setOn(true);
    window.addEventListener("speicher-gesperrt", lock);
    return () => window.removeEventListener("speicher-gesperrt", lock);
  }, []);
  useEffect(() => {
    if (!on) return undefined;
    const look = async () => {
      try {
        const x = await api.speicherKurz();
        setGone(false);
        if (x.umzug.status === "neustart") restart.current = true;
        else if (restart.current || (!x.fehlt && !x.umzug.status)) return window.location.reload(); // neuer Server oder Festplatte wieder da
        setS(x);
      } catch { setGone(true); }
      return undefined;
    };
    look();
    const t = setInterval(look, 1000);
    return () => clearInterval(t);
  }, [on]);
  if (!on || !s) return null;

  const { umzug } = s;
  const act = async (fn) => { setError(null); try { setS(await fn()); } catch (e) { setError(e.message); } };
  const check = (path) => { setPlan(null); setError(null); api.speicherPruefen(path).then((p) => setPlan({ ...p, ordner: path })).catch((e) => setError(e.message)); };
  const pct = umzug.gesamt ? Math.min(100, Math.floor((umzug.fertig / umzug.gesamt) * 100)) : 0;
  let body;
  if (umzug.status === "neustart" || gone) body = umzug.neustart === "hand"
    ? <><h2>Fertig, jetzt Cadence neu starten</h2><p className="muted">Beende Cadence und starte es wieder. Diese Seite lädt sich dann selbst neu.</p></>
    : <><h2><Loader2 size={18} className="spin" /> Cadence startet neu …</h2><p className="muted">Das dauert ein paar Sekunden.</p></>;
  else if (umzug.status === "läuft") body = <>
    <h2>Cadence zieht um</h2>
    <p className="muted path-line">{umzug.ziel}</p>
    <div className="progress"><div className="bar" style={{ width: `${pct}%` }} /></div>
    <p className="muted small">{umzug.phase === "Kopieren" ? `${pct} % · ${gb(umzug.fertig)} von ${gb(umzug.gesamt)}` : `${umzug.phase} …`}</p>
    <p className="muted small">Lass den PC an und die Festplatte angeschlossen. Geplante Posts warten so lange.</p>
    {umzug.phase === "Kopieren" && <button className="btn ghost" onClick={() => act(api.speicherAbbrechen)}><X size={15} />Umzug abbrechen</button>}
  </>;
  else if (umzug.status === "fehler" && !s.fehlt) body = <>
    <h2>Umzug abgebrochen</h2>
    <div className="banner error">{umzug.error}</div>
    <button className="btn primary" onClick={() => window.location.reload()}>Weiter mit Cadence</button>
  </>;
  else body = <>
    <h2><Unplug size={18} /> Die Festplatte mit deinen Videos fehlt</h2>
    <p className="muted path-line">{s.pfad}</p>
    <p className="muted">Schließ sie an, dann geht es von selbst weiter. Geplante Posts warten so lange.</p>
    {s.anderswo && <button className="btn primary" onClick={() => act(api.speicherNeustart)}><RotateCw size={15} />Gefunden unter {s.anderswo}, weiter</button>}
    {pick && <FileBrowser folders onFolder={check} />}
    {plan && (plan.fehler || !plan.vorhanden) && <p className="muted small">Hier liegen keine Cadence-Daten.</p>}
    {plan?.vorhanden && !plan.fehler && <button className="btn primary" onClick={() => act(() => api.speicherUmziehen(plan.ordner))}>{plan.ziel} benutzen</button>}
    <div className="row-gap">
      {!pick && <button className="btn sm ghost" onClick={() => setPick(true)}>Liegt woanders</button>}
      <button className="btn sm ghost" onClick={async () => { if (await ask({ title: "Ohne diese Festplatte weitermachen?", ok: "Weitermachen", danger: true, text: "Cadence nimmt wieder den Standardordner auf diesem PC. Videos, Shorts und Termine von der Festplatte sind dann nicht zu sehen, dort aber noch vorhanden." })) act(api.speicherStandard); }}>Ohne sie weitermachen</button>
    </div>
  </>;
  return <div className="store-lock"><section className="card">{body}{error && <div className="banner error">{error}</div>}</section></div>;
}
