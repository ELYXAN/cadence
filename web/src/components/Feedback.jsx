import { useEffect, useState } from "react";
import { CircleAlert, Loader2, MapPin, MessageSquarePlus, Music, Send, Undo2, X } from "lucide-react";
import { RefreshCw } from "lucide-react";
import { ask } from "../ask.js";
import { api } from "../api.js";
import { toast } from "../toast.js";

// Feedback-Schleife vor dem Rendern (Backend: cadence/feedback.py): Anmerkungen sammeln, die KI setzt sie um, wieder ansehen.

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; } };
const write = (key, v) => { try { if (v.length) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch { /* nur Komfort */ } };

/** Anmerkungen zur Vorschau im Long-Form-Studio. where() → {t, id, nr} der aktuellen Stelle. */
export default function VideoFeedback({ p, running, music = [], where, onJump, onSent }) {
  const key = `cadence:feedback:${p.id}`;
  const [notes, setNotes] = useState(() => read(key));
  const [text, setText] = useState("");
  const [here, setHere] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => write(key, notes), [key, notes]);

  const make = () => {
    const w = here ? where() : null;
    return { text: text.trim(), szene: w?.id || null, sekunde: w ? Math.round(w.t * 10) / 10 : null };
  };
  const add = () => { if (text.trim()) { setNotes([...notes, make()]); setText(""); } };
  const send = async () => {
    const all = text.trim() ? [...notes, make()] : notes;
    setBusy(true);
    try {
      await api.projectFeedback(p.id, "video", all);
      setNotes([]);
      setText("");
      toast("Die KI setzt dein Feedback um");
      onSent();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const count = notes.length + (text.trim() ? 1 : 0);
  const nr = (id) => p.scenes.findIndex((s) => s.id === id) + 1;
  const doubts = p.scenes.map((s, i) => ({ s, i })).filter(({ s }) => s.hinweis);
  return (
    <>
      <p className="muted small">Schau dir die Vorschau an, halt an, wo dich etwas stört, und schreib es auf. Die KI ändert dann alles in einem Rutsch, noch vor dem Rendern.</p>
      <div className="studio-box">
        <textarea rows={3} value={text} disabled={running} placeholder="z. B. „Hier lieber den Kampf gegen die Tigervorhut zeigen“ oder „Der Satz ist zu lang“" aria-label="Anmerkung"
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } }} />
        <div className="row-between">
          <label className="fb-here small"><input type="checkbox" checked={here} onChange={(e) => setHere(e.target.checked)} /> zur aktuellen Stelle</label>
          <button className="btn sm" disabled={running || !text.trim()} onClick={add} title="Strg+Enter"><MessageSquarePlus size={13} />Merken</button>
        </div>
      </div>
      {notes.map((n, i) => (
        <div key={i} className="fb-note">
          {n.szene && nr(n.szene) > 0 ? <button className="btn ghost sm" onClick={() => onJump(n.szene, n.sekunde)} title="Zu dieser Stelle"><MapPin size={12} />{clock(n.sekunde)}</button> : <span className="muted small">Allgemein</span>}
          <span className="small grow">{n.text}</span>
          <button className="icon-btn sm" title="Anmerkung löschen" onClick={() => setNotes(notes.filter((_, k) => k !== i))}><X size={13} /></button>
        </div>
      ))}
      <button className="btn primary fb-send" disabled={running || busy || !count || p.scenes_stale} onClick={send}>
        {running || busy ? <Loader2 size={14} className="spin" /> : <Send size={14} />}{running ? p.stage : count > 1 ? `${count} Anmerkungen umsetzen` : "Feedback umsetzen"}</button>
      <span className="muted small">Braucht eine Szene ein anderes Bild, lädt Cadence dafür einen neuen YouTube-Abschnitt.</span>
      {p.scenes_stale && <div className="hint warn-hint">Das Skript wurde geändert. Lass zuerst im Projekt die Vorschau neu bauen.</div>}
      {doubts.length > 0 && (
        <div className="studio-box">
          <strong className="small">Hier ist sich die KI selbst unsicher</strong>
          {doubts.map(({ s, i }) => <button key={s.id} className="fb-doubt" onClick={() => onJump(s.id)}><CircleAlert size={13} /><span><b>Szene {i + 1}:</b> {s.hinweis}</span></button>)}
        </div>
      )}
      {music.length > 0 && (
        <div className="studio-box">
          <strong className="small">Musik</strong>
          {music.map((x) => ({ x, c: p.musik.find((c) => c.id === x.id) })).filter(({ c }) => c).map(({ x, c }) => (
            <div key={x.id} className="fb-song">
              <button className="btn ghost sm" title="Zu dieser Stelle" onClick={() => onJump(c.szenen.find((id) => nr(id) > 0), x.t0)}><Music size={12} />{clock(x.t0)}</button>
              <span className="small grow"><a href={c.quelle_url} target="_blank" rel="noreferrer">{c.quelle_titel}</a>
                <span className="muted"> · {c.stimmung}</span>{!c.frei && <b className="fb-unclear"> · Freigabe unklar, vor dem Veröffentlichen prüfen</b>}</span>
              <button className="icon-btn sm" disabled={running} title="Anderes Stück suchen lassen" onClick={() => setNotes([...notes, { text: "Hier bitte andere Musik", szene: c.szenen.find((id) => nr(id) > 0), sekunde: x.t0 }])}><RefreshCw size={12} /></button>
              <button className="icon-btn sm" disabled={running} title="Musik an dieser Stelle entfernen" onClick={() => api.removeMusic(p.id, c.id).then(onSent, (e) => toast(e.message, "bad"))}><X size={13} /></button>
            </div>
          ))}
        </div>
      )}
      <Rounds p={p} area="video" running={running} onUndone={onSent} />
    </>
  );
}

/** Bisherige Runden mit Antwort der KI; die letzte lässt sich zurücknehmen. */
function Rounds({ p, area, running, onUndone }) {
  const all = p.feedback || [];
  const list = all.filter((r) => r.bereich === area).slice(-5).reverse();
  if (!list.length) return null;
  const undo = async () => {
    if (!(await ask({ title: "Letzte Feedback-Runde zurücknehmen?", text: "Was du danach von Hand geändert hast, geht dabei auch verloren.", ok: "Zurücknehmen", danger: true }))) return;
    try { await api.undoFeedback(p.id); toast("Zurückgenommen"); onUndone(); } catch (e) { toast(e.message, "bad"); }
  };
  return (
    <div className="fb-rounds">
      {list.map((r) => (
        <div key={r.zeit} className={`fb-round ${r.zurueck ? "undone" : ""}`}>
          <ul className="small muted">{r.punkte.map((x, i) => <li key={i}>{x}</li>)}</ul>
          {r.antwort && <p className="small">{r.antwort}</p>}
          <div className="row-between small muted"><span>{r.zurueck ? "Zurückgenommen" : r.szenen?.length ? `Geändert: Szene ${r.szenen.join(", ")}`  : r.musik ? "Musik geändert" : area === "skript" ? "Skript überarbeitet" : "Keine Szene geändert"}</span>
            {r === all[all.length - 1] && p.vor_feedback && <button className="link small" disabled={running} onClick={undo}><Undo2 size={12} />Zurücknehmen</button>}</div>
        </div>
      ))}
    </div>
  );
}

/** Feedback zum Skript: erster Stopp, bevor Material und Stimme entstehen. */
export function ScriptFeedback({ p, running, dirty, onSent }) {
  const [text, setText] = useState("");
  const send = async () => {
    try {
      await api.projectFeedback(p.id, "skript", [{ text }]);
      setText("");
      toast("Die KI überarbeitet das Skript");
      onSent();
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="studio-box">
      <strong className="small">Passt etwas nicht?</strong>
      <textarea rows={2} value={text} disabled={running} aria-label="Feedback zum Skript" placeholder="z. B. „Der Anfang ist zu lahm“ oder „Kapitel 3 kürzer, dafür mehr zu den Bossen“" onChange={(e) => setText(e.target.value)} />
      <div className="row-between"><span className="muted small">Die KI ändert nur, was du schreibst. Du kannst den Text auch direkt bearbeiten.</span>
        <button className="btn sm" disabled={running || dirty || !text.trim()} onClick={send}><Send size={13} />Überarbeiten lassen</button></div>
      <Rounds p={p} area="skript" running={running} onUndone={onSent} />
    </div>
  );
}
