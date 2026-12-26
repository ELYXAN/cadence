import { useEffect, useState } from "react";
import { ArrowLeft, AudioLines, Check, Clapperboard, Loader2, ScissorsLineDashed, Search, X } from "lucide-react";
import { formatDuration } from "./VideoPreview.jsx";
import { isRunning } from "./Status.jsx";

// Teilschritte je Schritt, Namen wie in jobs.py (_teil). Was ein Lauf überspringt, fällt weg
const TEILE = {
  hoeren: [["tonspuren", "Tonspuren prüfen"], ["transkript", "Sprache in Text umwandeln"]],
  finden: [["ton", "Lacher und laute Stellen"], ["lesen", "KI liest das Gespräch"], ["vergleichen", "Kandidaten vergleichen"], ["layout", "Layout einrichten"]],
  schneiden: [["kamera", "Kamera-Ausschnitt prüfen"], ["aehms", "Ähms entfernen"], ["einstieg", "Hook prüfen"], ["kuerzen", "Zähe Stellen kürzen"], ["zooms", "Zooms und Bildplätze setzen"]],
  rendern: [["untertitel", "Untertitel prüfen"], ["video", "Video rendern"], ["kontrolle", "Letzter Blick der KI"]],
};

const STEPS = {
  hoeren: { label: "Zuhören", icon: AudioLines },
  finden: { label: "Stellen finden", icon: Search },
  schneiden: { label: "Schneiden", icon: ScissorsLineDashed },
  rendern: { label: "Rendern", icon: Clapperboard },
};

/** Aktueller Schritt und wie weit er ist (0–1). Die Anteile entsprechen jobs.py: Zuhören und Finden je die Hälfte, im Auto-Modus Schneiden bis 60 %. */
function position(job) {
  const p = job.progress || 0;
  const steps = job.lauf?.schritte || (job.status === "rendert" ? ["rendern"] : ["hoeren", "finden"]);
  if (job.status === "wartet") return { steps, now: -1, part: 0 };
  const [id, part] = job.status === "transkribiert" ? ["hoeren", p / 0.5]
    : job.status === "sucht clips" ? ["finden", (p - 0.5) / 0.5]
    : !steps.includes("schneiden") ? ["rendern", p]
    : p < 0.6 ? ["schneiden", p / 0.6] : ["rendern", (p - 0.6) / 0.4];
  return { steps, now: steps.indexOf(id), part: Math.max(0, Math.min(1, part)) };
}

/** Für die Seitenleiste, dieselben Zahlen wie auf der Video-Seite: aktueller Schritt, sein Stand und je Schritt ein Balken (0–1). */
export function brief(job) {
  const { steps, now, part } = position(job);
  return { label: STEPS[steps[now]]?.label || job.stage, part, bars: steps.map((_, i) => (i < now ? 1 : i === now ? part : 0)) };
}

const dauer = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")} min` : `${Math.max(1, Math.round(s))} s`);

function Teile({ id, state, lauf }) {
  const data = lauf?.teile || {};
  const list = TEILE[id];
  const last = list.findLastIndex(([k]) => data[k]);
  return (
    <ul className="jh-teile">
      {list.map(([k, label], i) => {
        const t = data[k], on = lauf?.teil === k && state === "active";
        if (!t && (state === "done" || i < last)) return null;
        const done = t && !on && t.fertig >= t.gesamt;
        return <li key={k} className={on ? "on" : done ? "ok" : ""}>
          {on ? <Loader2 size={12} className="spin" /> : done ? <Check size={12} /> : <i />}<span>{label}</span>
          {t?.gesamt > 1 && !done ? <em>{Math.min(t.fertig + (on ? 1 : 0), t.gesamt)}/{t.gesamt}</em> : done && <em>{dauer(t.dauer)}</em>}
        </li>;
      })}
    </ul>
  );
}

function Elapsed({ since }) {
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor(now - since));
  return <span className="jh-time" title="Läuft seit">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

/** Kopf der Video-Seite: Standbild, Titel, Eckdaten; während der Arbeit dazu die Schritte mit Fortschritt. */
export default function JobHero({ job, onCancel, children }) {
  const running = isRunning(job.status);
  const failed = job.status === "fehler" || job.status === "unterbrochen";
  const { steps, now, part } = position(job);
  const waiting = job.status === "wartet";
  const n = job.clips?.length || 0;
  const facts = [
    job.duration > 0 && formatDuration(job.duration),
    n > 0 && (n === 1 ? "1 Clip" : `${n} Clips`),
    job.mask?.name && `Layout: ${job.mask.name}`,
    job.created && new Date(job.created).toLocaleDateString("de-DE", { day: "numeric", month: "long" }),
  ].filter(Boolean);

  return (
    <header className={`jh ${running ? "running" : ""} ${failed ? "failed" : ""}`}>
      <div className="jh-back" aria-hidden><img src={`/api/jobs/${encodeURIComponent(job.id)}/thumb`} alt="" /></div>
      <div className="jh-top">
        <a className="icon-btn" href="#/videos" title="Zurück zu den Videos"><ArrowLeft size={16} /></a>
        <div className="jh-thumb"><img src={`/api/jobs/${encodeURIComponent(job.id)}/thumb`} alt="" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /></div>
        <div className="jh-text">
          <h1 title={job.name}>{job.name}</h1>
          <div className="jh-facts">{job.automatik && <span className="jh-auto">Auto-Modus</span>}{facts.map((f) => <span key={f}>{f}</span>)}</div>
        </div>
        <div className="jh-actions">{children}</div>
      </div>
      {running && (
        <div className="jh-run" role="status">
          <ol className="jh-steps">
            {steps.map((id, i) => {
              const { label, icon: Icon } = STEPS[id];
              const state = i < now ? "done" : i === now ? "active" : "";
              return (
                <li key={id} className={state}>
                  <span className="jh-step"><Icon size={15} />{label}{state === "done" && <Check size={14} className="jh-check" />}{state === "active" && <b>{Math.round(part * 100)} %</b>}</span>
                  <span className="jh-bar"><i style={{ width: `${state === "done" ? 100 : state === "active" ? Math.max(2, part * 100) : 0}%` }} /></span>
                  <Teile id={id} state={state} lauf={job.lauf} />
                </li>
              );
            })}
          </ol>
          <div className="jh-stage"><span>{waiting && job.queue_position > 1 ? `Platz ${job.queue_position} in der Warteschlange` : job.stage}</span>{!waiting && job.lauf?.seit && <Elapsed since={job.lauf.seit} />}
            <button className="btn sm" onClick={onCancel} disabled={job.stage === "Wird abgebrochen"}><X size={14} />Abbrechen</button></div>
        </div>
      )}
      {failed && <div className="jh-run"><strong>{job.stage}</strong>{job.error && <div className="error-text">{job.error}</div>}</div>}
    </header>
  );
}
