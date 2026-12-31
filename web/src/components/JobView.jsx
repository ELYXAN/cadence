import { useCallback, useEffect, useState } from "react";
import { Download, FileText, Palette, PanelsTopLeft, Play, RefreshCw, RotateCcw, Sparkles, Trash2, Wand2 } from "lucide-react";
import { ask } from "../ask.js";
import { STILE } from "../umfang.js";
import StyleSwitch, { useStyles, styleLabel } from "./StyleSwitch.jsx";
import { api, jobDownload, sourceUrl } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import ClipCard from "./ClipCard.jsx";
import { studioUrl } from "./ClipStudio.jsx";
import ClipPick from "./ClipPick.jsx";
import { cancelJobs } from "../cancel.js";
import JobHero from "./JobHero.jsx";
import LogText from "./LogText.jsx";
import PublishDialog from "./PublishDialog.jsx";
import { Menu } from "./Panel.jsx";
import { isRunning } from "./Status.jsx";

const FILTERS = [
  { id: "alle", label: "Alle", match: () => true },
  { id: "offen", label: "Zu prüfen", match: (c) => c.status === "gerendert" || c.status === "vorgeschlagen" },
  { id: "freigegeben", label: "Freigegeben", match: (c) => c.status === "freigegeben" },
  { id: "verworfen", label: "Verworfen", match: (c) => c.status === "verworfen" },
];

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

  const act = async (fn, { confirm: frage, ok } = {}) => {
    if (frage && !(await ask(frage))) return;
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
  // Verworfenes steht nur unter „Verworfen“, außer es gibt nichts anderes
  const filtered = (id) => { const kept = clips.filter((c) => c.status !== "verworfen"); return id === "alle" ? (kept.length ? kept : clips) : clips.filter(FILTERS.find((f) => f.id === id).match); };
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, filtered(f.id).length]));

  if (error && !job) return <div className="page"><div className="banner error">{error}</div></div>;
  if (!job) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  const changed = clips.filter((c) => c.veraendert && c.status !== "verworfen").map((c) => c.id);
  const finished = clips.filter((c) => c.datei && c.status !== "verworfen").length;
  const canAct = !running;
  const toPick = canAct && job.auswahl ? clips.filter((c) => c.status === "vorgeschlagen" && !c.datei) : [];
  const picking = toPick.length > 0;
  const others = picking ? clips.filter((c) => !toPick.includes(c)) : clips;
  const open = clips.filter(FILTERS[1].match);
  const unfinished = clips.filter((c) => !["verworfen", "freigegeben"].includes(c.status) && (!c.datei || c.veraendert)).map((c) => c.id);
  const tabs = FILTERS.filter((f) => f.id === "alle" || (counts[f.id] > 0 && (f.id === "verworfen" ? counts[f.id] < clips.length : counts[f.id] < counts.alle)));
  const failed = job.status === "fehler" || job.status === "unterbrochen";
  const shownFilter = tabs.some((f) => f.id === filter) ? filter : "alle";
  const visible = filtered(shownFilter);

  return (
    <div className="page">
      <JobHero job={job} onCancel={async () => { if (await cancelJobs([job])) { load(); onChange?.(); } }}>
        <Menu items={[
          { label: "Originalvideo ansehen", icon: Play, href: sourceUrl(job.id), external: true },
          canAct && !picking && unfinished.length > 0 && { label: unfinished.length === 1 ? "Clip automatisch fertigstellen" : `${unfinished.length} Clips automatisch fertigstellen`, icon: Sparkles, onClick: () => act(() => api.automate(job.id, unfinished), { ok: "Auto-Modus läuft" }) },
          canAct && changed.length > 0 && { label: changed.length === 1 ? "Geänderten Clip neu rendern" : `${changed.length} geänderte Clips neu rendern`, icon: RefreshCw, onClick: () => act(() => api.render(job.id, changed), { ok: "Rendern gestartet" }) },
          canAct && job.status !== "unbekannt" && { label: "Neue Vorschläge holen", icon: Wand2, onClick: () => act(() => api.resuggest(job.id), { confirm: { title: "Neue Vorschläge holen?", text: "Alle bisherigen Clips dieses Videos werden gelöscht, auch fertig gerenderte. Danach sucht die KI von vorn.", ok: "Neue Vorschläge holen", danger: true }, ok: "Neue Vorschläge werden erstellt" }) },
          (STILE || !["", "keiner", "standard"].includes(job.style_id || "")) && { label: `Stil: ${styleLabel(job.style_id, styleData, "shorts")}`, icon: Palette, disabled: running && job.status !== "wartet", onClick: () => setStyleOpen(true) },
          { label: showLog ? "Protokoll ausblenden" : "Protokoll", icon: FileText, onClick: () => setShowLog(!showLog) },
          { label: "Video und Clips löschen", icon: Trash2, danger: true, disabled: running && job.queue_position === 0,
            onClick: () => act(async () => { await api.deleteJob(job.id); go("/videos"); }, { confirm: { title: "Video und Clips löschen?", text: `„${job.name}“ wird mit allen gerenderten Clips gelöscht. Das Originalvideo bleibt erhalten.`, ok: "Löschen", danger: true }, ok: "Gelöscht" }) },
        ]} />
        {finished > 0 && <a className="btn" href={jobDownload(job.id)} title="Alle fertigen Shorts als ZIP-Datei"><Download size={16} />{finished === 1 ? "Short herunterladen" : `Alle ${finished} herunterladen`}</a>}
        {failed ? <button className="btn primary" onClick={() => act(() => api.restart(job.id), { ok: "Geht weiter" })}><RotateCcw size={16} />Fortsetzen</button>
          : !picking && clips.length > 0 && <button className="btn primary" onClick={() => go(studioUrl(job.id, (open[0] || clips[0]).id))}><PanelsTopLeft size={16} />{open.length > 0 && !unfinished.length ? (open.length > 1 ? `${open.length} Shorts ansehen` : "Short ansehen") : open.length > 1 ? `${open.length} Clips bearbeiten` : open.length ? "Clip bearbeiten" : "Clip-Studio öffnen"}</button>}
      </JobHero>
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

      {showLog && <pre className="log">{job.log.length ? job.log.map((l, i) => <div key={i}><LogText text={l} /></div>) : "Noch keine Einträge."}</pre>}

      {picking && <ClipPick job={job} clips={toPick} onDone={(ids) => act(() => api.chooseClips(job.id, ids), { ok: ids.length ? "Die KI schneidet jetzt" : "Alle Stellen verworfen" })} />}
      {picking && !others.length ? <Reserve job={job} act={act} /> : clips.length > 0 ? (
        <>
          {tabs.length > 1 && <div className="segmented job-filter">
            {tabs.map((f) => <button key={f.id} className={shownFilter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>{f.label} <span className="count">{counts[f.id]}</span></button>)}
          </div>}
          <div className="clip-grid">
            {visible.filter((c) => !toPick.includes(c)).map((c) => (
              <ClipCard
                key={c.id}
                job={job}
                clip={c}
                locked={running}
                posts={posts.filter((p) => p.clip_id === c.id)}
                onOpen={() => go(studioUrl(job.id, c.id))}
                onPublish={() => setPublishing(c)}
                onStatus={(status, msg) => act(() => api.updateClip(job.id, c.id, { status }), { ok: msg })}
              />
            ))}
          </div>
          {canAct && <Reserve job={job} act={act} />}
        </>
      ) : (
        <div className="empty">
          <Sparkles size={26} />
          {running ? "Deine Clips erscheinen hier von selbst."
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
          onChanged={load}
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
      <span className="muted small">{scores.length === 1 ? "1 schwächere Stelle" : `${scores.length} schwächere Stellen`} gefunden</span>
      <select value={min} aria-label="Mindestwertung senken" onChange={(e) => setPick(Number(e.target.value))}>
        {steps.map((s) => <option key={s} value={s}>ab Wertung {s}</option>)}
      </select>
      <button className="btn sm" onClick={() => act(() => api.takeReserve(job.id, min), { ok: n === 1 ? "1 Clip dazugenommen" : `${n} Clips dazugenommen` })}>{n === 1 ? "1 Clip" : `${n} Clips`} dazunehmen</button>
    </div>
  );
}
