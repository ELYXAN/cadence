import { useState } from "react";
import { Check, Scissors } from "lucide-react";
import { ask } from "../ask.js";
import { sourceUrl } from "../api.js";
import { frameUrl } from "./Masks.jsx";
import { EnergyMeter } from "./Status.jsx";

const at = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Freigabe vor dem Schneiden: jede gefundene Stelle im Original ansehen und wählen. Erst danach arbeitet die KI daran. */
export default function ClipPick({ job, clips, onDone }) {
  const [picked, setPicked] = useState([]);
  const [playing, setPlaying] = useState(null);
  const [busy, setBusy] = useState(false);
  const ids = clips.map((c) => c.id).filter((id) => picked.includes(id));
  const all = ids.length === clips.length;
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const send = async (list) => { setBusy(true); try { await onDone(list); } finally { setBusy(false); } };

  return (
    <section className="pick">
      <div className="pick-head">
        <h2>Welche Stellen sollen Shorts werden?</h2>
        {clips.length > 1 && <button className="btn sm" onClick={() => setPicked(all ? [] : clips.map((c) => c.id))}>{all ? "Auswahl aufheben" : "Alle auswählen"}</button>}
      </div>
      {clips.map((c) => {
        const on = ids.includes(c.id);
        return (
          <article key={c.id} className={`pick-row ${on ? "on" : ""}`}>
            <div className="pick-media">
              {playing === c.id ? <Part src={sourceUrl(job.id)} start={c.start} end={c.end} />
                : <button className="poster" aria-label={`„${c.title}“ ansehen`} onClick={() => setPlaying(c.id)}>
                  <img src={frameUrl(job.video, c.start + 2)} alt="" loading="lazy" />
                  <span className="play-btn"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z" /></svg></span>
                </button>}
            </div>
            <div className="pick-text">
              <strong>{c.title}</strong>
              <div className="pick-facts"><b>Wertung {c.score}</b><span>{Math.round(c.end - c.start)} s</span><span>ab {at(c.start)}</span><EnergyMeter value={c.energie} text /></div>
              {c.reason && <p>{c.reason}</p>}
              <button className={`btn sm ${on ? "approve" : ""}`} aria-pressed={on} onClick={() => toggle(c.id)}>{on ? <><Check size={14} />Wird geschnitten</> : <><Scissors size={14} />Auswählen</>}</button>
            </div>
          </article>
        );
      })}
      <div className="pick-foot">
        <span className="muted small">Nicht Ausgewähltes landet unter „Verworfen“ und lässt sich zurückholen.</span>
        <button className="btn" disabled={busy} onClick={async () => { if (await ask({ title: "Alle Stellen verwerfen?", text: "Du findest sie danach unter „Verworfen“ und kannst sie zurückholen.", ok: "Alle verwerfen", danger: true })) send([]); }}>Keine davon</button>
        <button className="btn primary" disabled={!ids.length || busy} onClick={() => send(ids)}><Scissors size={15} />{ids.length > 1 ? `${ids.length} Shorts schneiden` : "Short schneiden"}</button>
      </div>
    </section>
  );
}

/** Nur der Ausschnitt aus dem Original, am Ende hält er an. */
function Part({ src, start, end }) {
  return <video src={`${src}#t=${start}`} controls autoPlay playsInline
    onPlay={(e) => { if (e.currentTarget.currentTime >= end - 0.1) e.currentTarget.currentTime = start; }}
    onTimeUpdate={(e) => { if (e.currentTarget.currentTime >= end && !e.currentTarget.paused) e.currentTarget.pause(); }} />;
}
