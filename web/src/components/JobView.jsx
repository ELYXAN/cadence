import { useCallback, useEffect, useMemo, useState } from "react";
import { AudioLines, Bot, Check, ChevronDown, ChevronRight, Clapperboard, FileText, Film, Layers, Palette, PanelsTopLeft, Play, RefreshCw, RotateCcw, Scissors, Sparkles, Trash2, Wand2 } from "lucide-react";
import { STILE } from "../umfang.js";
import StyleSwitch, { useStyles, styleLabel } from "./StyleSwitch.jsx";
import { api, sourceUrl } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import ClipCard from "./ClipCard.jsx";
import { studioUrl } from "./ClipStudio.jsx";
import PublishDialog from "./PublishDialog.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { JobBadge, Progress, isRunning } from "./Status.jsx";

const FILTERS = [
  { id: "alle", label: "Alle", match: () => true },
  { id: "offen", label: "Zu prüfen", match: (c) => c.status === "gerendert" || c.status === "vorgeschlagen" },
  { id: "freigegeben", label: "Freigegeben", match: (c) => c.status === "freigegeben" },
  { id: "verworfen", label: "Verworfen", match: (c) => c.status === "verworfen" },
];

const LAYOUT_NAMES = { face: "Podcast / Interview", gaming: "Gaming mit Facecam", center: "Talking Head", fit: "Ganzes Bild" };

const STEPS = [
  { id: "transkribiert", label: "Transkript", icon: FileText },
  { id: "sucht clips", label: "Ton & KI-Auswahl", icon: Bot },
  { id: "rendert", label: "Schnitt & Untertitel", icon: Scissors },
  { id: "fertig", label: "Fertig", icon: Check },
];

function stepIndex(job) {
  if (job.status === "fertig") return 4;
  const i = STEPS.findIndex((s) => s.id === job.status);
  return i < 0 ? 0 : i;
}

export default function JobView({ jobId, onChange }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState("alle");
  const [showLog, setShowLog] = useState(false);
  const [posts, setPosts] = useState([]);
  const [publishing, setPublishing] = useState(null);

  const load = useCallback(async () => {
    try {
      const [j, p] = await Promise.all([api.job(jobId), api.posts(jobId)]);
      setJob(j);
      setPosts(p);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [jobId]);

  const running = job && isRunning(job.status);
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 1500 : 5000);
    return () => clearInterval(t);
  }, [load, running]);

  const act = async (fn, { confirm: confirmText, ok } = {}) => {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      await fn();
      if (ok) toast(ok);
      await load();
      onChange?.();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const styleData = useStyles();
  const [styleOpen, setStyleOpen] = useState(false);
  const clips = job?.clips || [];
  const visible = useMemo(() => clips.filter(FILTERS.find((f) => f.id === filter).match), [clips, filter]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, clips.filter(f.match).length])), [clips]);

  if (error && !job) return <div className="page"><div className="banner error">{error}</div></div>;
  if (!job) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  const changed = clips.filter((c) => c.veraendert && c.status !== "verworfen").map((c) => c.id);
  const canAct = !running;
  const step = stepIndex(job);
  const trackInfo = Number.isInteger(job.analysis_track)
    ? `Analyse Spur ${job.analysis_track + 1} · Ton ${job.render_track === "mix" ? "gemischt" : Number.isInteger(job.render_track) ? `Spur ${job.render_track + 1}` : "Standard"}`
    : null;

  return (
    <div className="page">
      <nav className="crumbs">
        <a href="#/videos">Videos</a> <ChevronRight size={14} /> <a href="#/videos?tab=shorts">Shorts</a> <ChevronRight size={14} /> <span>Video</span>
      </nav>

      <header className="job-hero">
        <a className="job-hero-thumb" href={sourceUrl(job.id)} target="_blank" rel="noreferrer" title="Originalvideo öffnen">
          <img src={thumbUrl(job.id)} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
          <span className="play"><Play size={18} fill="currentColor" /></span>
        </a>
        <div className="job-hero-main">
          <h1 title={job.name}>{job.name}</h1>
          <div className="meta-chips">
            <span className="meta-chip" title={job.layout === "mask" ? "Eigene Maske (Kopie beim Anlegen des Jobs)" : undefined}><Layers size={13} />{job.layout === "mask" ? `Maske: ${job.mask?.name || "?"}` : LAYOUT_NAMES[job.layout] || job.layout}</span>
            <span className="meta-chip"><Bot size={13} />KI-Abo</span>
            <span className="meta-chip"><Clapperboard size={13} />{running && !clips.length ? "Clips" : `${clips.length} ${clips.length === 1 ? "Clip" : "Clips"}`}{job.min_score != null && ` ab Wertung ${job.min_score}`}</span>
            {trackInfo && <span className="meta-chip"><AudioLines size={13} />{trackInfo}</span>}
            {(STILE || !["", "keiner", "standard"].includes(job.style_id || "")) && <button className="meta-chip chip-btn" onClick={() => setStyleOpen(true)} disabled={running && job.status !== "wartet"} title="Stil dieses Jobs ansehen oder wechseln">
              <Palette size={13} />Stil: {styleLabel(job.style_id, styleData, "shorts")}<ChevronDown size={12} />
            </button>}
          </div>
        </div>
        <div className="job-actions">
          {clips.length > 0 && (() => {
            const first = clips.find((c) => c.status === "gerendert" || c.status === "vorgeschlagen") || clips[0];
            const openN = clips.filter((c) => c.status === "gerendert" || c.status === "vorgeschlagen").length;
            return (
              <button className="btn primary" onClick={() => go(studioUrl(job.id, first.id))} title="Clips nacheinander im Clip-Studio bearbeiten und freigeben">
                <PanelsTopLeft size={16} />{openN > 0 ? `Im Studio prüfen (${openN})` : "Im Studio öffnen"}
              </button>
            );
          })()}
          {(job.status === "fehler" || job.status === "unterbrochen") && (
            <button className="btn primary" onClick={() => act(() => api.restart(job.id), { ok: "Job wird fortgesetzt" })}><RotateCcw size={16} />Fortsetzen</button>
          )}
          {canAct && changed.length > 0 && (
            <button className="btn" onClick={() => act(() => api.render(job.id, changed), { ok: "Rendern gestartet" })}>
              <RefreshCw size={16} />{changed.length} geänderte neu rendern
            </button>
          )}
          {canAct && job.status !== "unbekannt" && (
            <button className="btn ghost" onClick={() => act(() => api.resuggest(job.id), { confirm: "Alle bisherigen Clips verwerfen und die KI neue Vorschläge machen lassen?", ok: "Neue Vorschläge werden erstellt" })}>
              <Wand2 size={16} />Neue Vorschläge
            </button>
          )}
          <button
            className="icon-btn danger"
            title="Job löschen"
            disabled={running && job.queue_position === 0}
            onClick={() => act(async () => { await api.deleteJob(job.id); go("/"); }, { confirm: `Job „${job.name}“ mit allen gerenderten Clips löschen? Das Originalvideo bleibt erhalten.`, ok: "Job gelöscht" })}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </header>
      {styleOpen && (
        <StyleSwitch
          kind="shorts"
          current={job.style_id}
          styles={styleData}
          hasClips={clips.length > 0}
          rendered={clips.filter((c) => c.datei).map((c) => c.id)}
          approved={clips.some((c) => c.status === "freigegeben")}
          onClose={() => setStyleOpen(false)}
          onApply={async (styleId, then) => {
            await act(async () => {
              await api.setJobStyle(job.id, styleId);
              if (then === "render") await api.render(job.id, clips.filter((c) => c.datei).map((c) => c.id));
              if (then === "suggest") await api.resuggest(job.id);
            }, { ok: then === "render" ? "Stil gewechselt – Clips werden neu gerendert" : then === "suggest" ? "Stil gewechselt – neue Vorschläge werden erstellt" : "Stil gespeichert" });
            setStyleOpen(false);
          }}
        />
      )}

      <section className={`card progress-card ${job.status === "fehler" ? "has-error" : ""}`}>
        <div className="stepper">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const state = job.status === "fehler" && i === step ? "error" : i < step ? "done" : i === step && running ? "active" : i === step && step === 4 ? "done" : "";
            return (
              <div key={s.id} className={`step ${state}`}>
                <span className="step-icon">{state === "done" ? <Check size={14} /> : <Icon size={14} />}</span>
                <span className="step-label">{s.label}</span>
              </div>
            );
          })}
        </div>
        <div className="progress-row">
          <JobBadge status={job.status} />
          <span className="stage">{job.stage}</span>
          {job.status === "wartet" && job.queue_position > 1 && <span className="muted small">Platz {job.queue_position} in der Warteschlange</span>}
          <button className="link push" onClick={() => setShowLog(!showLog)}>
            Protokoll {showLog ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>
        {running && <Progress value={job.progress} />}
        {job.error && <div className="error-text">{job.error}</div>}
        {showLog && <pre className="log">{job.log.join("\n") || "Noch keine Einträge."}</pre>}
      </section>

      {clips.length > 0 ? (
        <>
          {job.duration > 0 && <ClipTimeline duration={job.duration} clips={clips} onOpen={(id) => go(studioUrl(job.id, id))} />}
          <div className="toolbar">
            <div className="segmented">
              {FILTERS.map((f) => (
                <button key={f.id} className={filter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>
                  {f.label} <span className="count">{counts[f.id]}</span>
                </button>
              ))}
            </div>
            <span className="muted small">Sortiert nach KI-Score · Klick auf einen Clip öffnet das Studio</span>
          </div>
          <div className="clip-grid">
            {visible.map((c) => (
              <ClipCard
                key={c.id}
                job={job}
                clip={c}
                posts={posts.filter((p) => p.clip_id === c.id)}
                onOpen={(tab) => go(studioUrl(job.id, c.id, tab))}
                onPublish={() => setPublishing(c)}
                onStatus={(status, msg) => act(() => api.updateClip(job.id, c.id, { status }), { ok: msg })}
              />
            ))}
          </div>
          {visible.length === 0 && <div className="empty">Keine Clips in dieser Ansicht.</div>}
          {canAct && <Reserve job={job} act={act} />}
        </>
      ) : (
        <div className="empty">
          <Sparkles size={26} />
          {running ? "Die Clips erscheinen hier, sobald die KI ihre Vorschläge gemacht hat."
            : job.status === "fertig" && job.min_score != null
              ? <><strong>Keine Stelle erreicht Wertung {job.min_score}.</strong><span className="muted small">{job.reserve?.length ? "Schwächere Stellen kannst du dir trotzdem ansehen." : "Auch darunter hat die KI nichts Brauchbares gefunden."}</span></>
              : "Noch keine Clips."}
          {canAct && <Reserve job={job} act={act} />}
        </div>
      )}

      {publishing && (
        <PublishDialog
          job={job}
          clip={publishing}
          existing={posts.filter((p) => p.clip_id === publishing.id)}
          onClose={() => setPublishing(null)}
          onDone={() => { setPublishing(null); toast("Veröffentlichung eingeplant"); load(); }}
        />
      )}
    </div>
  );
}

/** Stellen unter der Mindestwertung nachträglich dazunehmen (schon gefunden, die KI sucht nicht neu). */
function Reserve({ job, act }) {
  const scores = job.reserve || [];
  const steps = [...new Set(scores.map((s) => Math.floor(s / 5) * 5))];
  const [pick, setPick] = useState(null);
  if (!steps.length) return null;
  const min = steps.includes(pick) ? pick : steps[0];
  const n = scores.filter((s) => s >= min).length;
  return (
    <div className="reserve">
      <span className="muted small">{scores.length === 1 ? "1 weitere Stelle liegt" : `${scores.length} weitere Stellen liegen`} unter deiner Mindestwertung (beste: {scores[0]}).</span>
      <select value={min} aria-label="Mindestwertung senken" onChange={(e) => setPick(Number(e.target.value))}>
        {steps.map((s) => <option key={s} value={s}>ab {s}</option>)}
      </select>
      <button className="btn sm" onClick={() => act(() => api.takeReserve(job.id, min), { ok: n === 1 ? "1 Clip dazugenommen" : `${n} Clips dazugenommen` })}>{n === 1 ? "1 Clip" : `${n} Clips`} dazunehmen</button>
    </div>
  );
}

/** Wo im Video liegen die Clips? Zeigt Lücken sofort (z. B. wenn ein Teil des Videos leer ausging). */
function ClipTimeline({ duration, clips, onOpen }) {
  const fmtMin = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const ticks = Array.from({ length: 5 }, (_, i) => (duration * i) / 4);
  return (
    <div className="clip-timeline">
      <div className="ct-head"><span className="small">Lage der Clips im Video</span><span className="muted small">{fmtMin(duration)} min</span></div>
      <div className="ct-track">
        {clips.map((c) => (
          <button key={c.id} className={`ct-clip ${c.status}`} title={`${c.title} – ${fmtMin(c.start)}–${fmtMin(c.end)}`}
            style={{ left: `${(c.start / duration) * 100}%`, width: `max(4px, ${((c.end - c.start) / duration) * 100}%)` }}
            onClick={() => onOpen(c.id)} />
        ))}
      </div>
      <div className="ct-scale">{ticks.map((t, i) => <span key={i}>{fmtMin(t)}</span>)}</div>
    </div>
  );
}
