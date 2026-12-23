import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Clapperboard, Download, Eye, Film, LayoutTemplate, Loader2, Minus,
  Plus, RefreshCw, RotateCcw, Scissors, Send, SlidersHorizontal, Sparkles, Subtitles, Type, Undo2, X,
} from "lucide-react";
import { api, fileUrl, formatTime, mediaUrl, parseTime, sourceUrl } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import BrollPanel from "./BrollPanel.jsx";
import CaptionStep from "./CaptionStep.jsx";
import { CorrectionPanel, HookControls } from "./ClipTools.jsx";
import LivePreview from "./LivePreview.jsx";
import Scope from "./Scope.jsx";
import { MaskIcon } from "./Masks.jsx";
import PublishDialog from "./PublishDialog.jsx";
import { ANIMATIONS } from "./ShortsSettings.jsx";
import SourcePreview from "./SourcePreview.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { ClipBadge, EnergyMeter, PlatformIcon, PostBadge, Progress, isRunning } from "./Status.jsx";
import { rememberClip } from "./StudioEntry.jsx";

// Clip-Studio: ein Clip auf einer ganzen Seite. Links die Clips des Jobs, Mitte die Live-Vorschau (LivePreview –
// so sieht der fertige Short aus, mit Playhead), rechts geführte Schritte. Gerendert wird erst im letzten Schritt.
// Maske, Untertitel-Look, Schnitt und Extras gelten fürs ganze Video, ein Clip kann abweichen (cadence/look.py).
// decisions/2026-12-19-clip-studio-live

export const studioUrl = (jobId, clipId, step) => `/job/${encodeURIComponent(jobId)}/clip/${clipId}${step ? `?schritt=${step}` : ""}`;

const STEPS = [
  { id: "zuschnitt", label: "Zuschnitt", icon: Scissors, hint: "Start, Ende und Einstieg" },
  { id: "layout", label: "Layout", icon: LayoutTemplate, hint: "Maske: wie das Bild ins Hochformat kommt" },
  { id: "untertitel", label: "Untertitel", icon: Subtitles, hint: "KI-Prüfung, Look, Schlüsselwörter" },
  { id: "caption", label: "Caption & Titel", icon: Type, hint: "Aufhänger im Bild ab der ersten Sekunde, dazu der Titel" },
  { id: "broll", label: "B-Roll", icon: Film, hint: "Szenen einblenden" },
  { id: "feinschliff", label: "Feinschliff", icon: SlidersHorizontal, hint: "Jump-Cuts, Zooms, Balken, Socials" },
  { id: "posten", label: "Posten & Rendern", icon: Send, hint: "Texte prüfen, rendern, freigeben" },
];
const STEP_IDS = STEPS.map((s) => s.id);
const FONTS = ["Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black", "Arial Black", "Impact", "Segoe UI Black", "Bahnschrift", "Verdana"];
const isOpen = (c) => c.status === "gerendert" || c.status === "vorgeschlagen";

const fields = (c) => ({
  emphasis: (c.emphasis || []).join(", "), title: c.title || "", description: c.description || "",
  hashtags: (c.hashtags || []).join(" "), start: formatTime(c.start), end: formatTime(c.end),
});

/** Felder eines Clips mit Autospeichern beim Verlassen; tippt man gerade, überschreiben Serverdaten nichts. */
function useClipFields(job, clip, onSaved) {
  const [draft, setDraft] = useState(() => fields(clip));
  const [dirty, setDirty] = useState({});
  const [saveState, setSaveState] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    const fresh = fields(clip);
    setDraft((d) => Object.fromEntries(Object.keys(fresh).map((k) => [k, dirty[k] ? d[k] : fresh[k]])));
  }, [clip]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = () => {
    setSaveState("saved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaveState(null), 1600);
  };
  const save = async (patch, ok) => {
    setSaveState("saving");
    try {
      await api.updateClip(job.id, clip.id, patch);
      setDirty((d) => { const n = { ...d }; Object.keys(patch).forEach((k) => delete n[k]); return n; });
      flash();
      if (ok) toast(ok);
      onSaved();
    } catch (e) {
      setSaveState(null);
      toast(e.message, "bad");
    }
  };
  const edit = (k, v) => { setDraft((d) => ({ ...d, [k]: v })); setDirty((d) => ({ ...d, [k]: true })); };
  const saveField = (k) => {
    if (!dirty[k]) return;
    if (k === "start" || k === "end") {
      const v = parseTime(draft[k]);
      if (Number.isNaN(v)) return toast("Zeit bitte als m:ss.s oder in Sekunden angeben.", "bad");
      return save({ [k]: v });
    }
    return save({ [k]: draft[k] });
  };
  const nudge = (k, delta) => {
    const v = Math.max(0, Math.round((clip[k] + delta) * 10) / 10);
    setDraft((d) => ({ ...d, [k]: formatTime(v) }));
    save({ [k]: v });
  };
  return { draft, edit, save, saveField, nudge, saveState, setSaveState, flash };
}

export default function ClipStudio({ jobId, clipId, query, onChange }) {
  const [job, setJob] = useState(null);
  const [posts, setPosts] = useState([]);
  const [error, setError] = useState(null);
  const [step, setStep] = useState(STEP_IDS.includes(query?.schritt) ? query.schritt : "zuschnitt");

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
  useEffect(() => rememberClip(jobId, clipId), [jobId, clipId]);
  useEffect(() => { if (STEP_IDS.includes(query?.schritt)) setStep(query.schritt); }, [query?.schritt]);
  useEffect(() => {
    const url = `#${studioUrl(jobId, clipId, step)}`;
    if (window.location.hash !== url) window.history.replaceState(null, "", url);
  }, [jobId, clipId, step]);

  if (error && !job) return <div className="page"><div className="banner error">{error}</div></div>;
  if (!job) return <div className="page"><div className="skeleton hero-skeleton" /></div>;
  const clips = job.clips || [];
  const clip = clips.find((c) => String(c.id) === String(clipId));
  if (!clip) return <div className="page"><div className="banner error">Clip {clipId} gibt es in diesem Job nicht. <a className="link" href={`#/job/${encodeURIComponent(job.id)}`}>Zum Job</a></div></div>;

  return <StudioInner key={clip.id} job={job} clip={clip} clips={clips} posts={posts} running={running}
    step={step} setStep={setStep} reload={async () => { await load(); onChange?.(); }} />;
}

function StudioInner({ job, clip, clips, posts, running, step, setStep, reload }) {
  const f = useClipFields(job, clip, reload);
  const [pv, setPv] = useState(null);
  const [pvError, setPvError] = useState(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [corrV, setCorrV] = useState(0);
  const [showRendered, setShowRendered] = useState(false);
  const [preview, setPreview] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const clipPosts = posts.filter((p) => p.clip_id === clip.id && p.status !== "abgebrochen");

  // Vorschau-Daten neu holen, sobald sich etwas Sichtbares ändert (Schnitt, Texte, Look, Maske, Korrekturen)
  const sig = JSON.stringify([clip.start, clip.end, clip.teaser, clip.teaser_aus, clip.teaser_manuell, clip.hook_text,
    clip.broll, clip.emphasis, clip.look, job.look, job.mask?.id, job.mask?.name, job.style_id, corrV]);
  useEffect(() => {
    let alive = true;
    setPvBusy(true);
    const t = setTimeout(() => {
      api.preview(job.id, clip.id)
        .then((d) => { if (alive) { setPv(d); setPvError(null); } })
        .catch((e) => alive && setPvError(e.message))
        .finally(() => alive && setPvBusy(false));
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const idx = clips.findIndex((c) => c.id === clip.id);
  const prev = clips[idx - 1];
  const next = clips[idx + 1];
  const nextOpen = useMemo(() => clips.slice(idx + 1).find(isOpen) || clips.slice(0, idx).find(isOpen), [clips, idx]);
  const open = (c, s = "zuschnitt") => go(studioUrl(job.id, c.id, s));
  const si = STEP_IDS.indexOf(step);

  const act = async (fn, ok, then) => {
    try {
      await fn();
      if (ok) toast(ok);
      await reload();
      then?.();
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const setStatus = (status, ok, advance) => act(() => api.updateClip(job.id, clip.id, { status }), ok, advance && nextOpen ? () => open(nextOpen) : undefined);
  const render = () => act(() => api.render(job.id, [clip.id]), clip.datei ? "Clip wird neu gerendert" : "Clip wird gerendert – die KI prüft vorher noch die Untertitel, falls nötig");

  /** Look speichern: fürs ganze Video (Abweichung dieses Clips für dieselben Werte wird entfernt) oder nur für den Clip. */
  const saveLook = async (scope, part, patch, ok) => {
    f.setSaveState("saving");
    try {
      if (scope === "clip") await api.setClipLook(job.id, clip.id, { [part]: patch });
      else {
        await api.setJobLook(job.id, { [part]: patch });
        const own = (clip.look?.[part]) || {};
        const clear = Object.fromEntries(Object.keys(patch).filter((k) => k in own).map((k) => [k, null]));
        if (Object.keys(clear).length) await api.setClipLook(job.id, clip.id, { [part]: clear });
      }
      f.flash();
      if (ok) toast(ok);
      await reload();
    } catch (e) {
      f.setSaveState(null);
      toast(e.message, "bad");
    }
  };

  const approved = clip.status === "freigegeben";
  const rejected = clip.status === "verworfen";
  const resetTo = clip.datei ? "gerendert" : "vorgeschlagen";
  const renderingThis = running && job.status === "rendert";
  const canApprove = clip.datei && !clip.veraendert;
  const center = step === "posten" && showRendered && clip.datei;

  return (
    <div className="studio">
      <header className="studio-head">
        <a className="icon-btn" href={`#/job/${encodeURIComponent(job.id)}`} title="Zurück zum Video"><ArrowLeft size={16} /></a>
        <nav className="crumbs studio-crumbs">
          <a href="#/videos">Videos</a><ChevronRight size={13} />
          <a href={`#/job/${encodeURIComponent(job.id)}`} className="ellipsis" title={job.name}>{job.name}</a><ChevronRight size={13} />
          <span>Clip {idx + 1} von {clips.length}</span>
        </nav>
        <span className={`save-state ${f.saveState || ""}`}>{f.saveState === "saving" ? "Speichert …" : f.saveState === "saved" ? <><Check size={13} /> Gespeichert</> : ""}</span>
        <div className="studio-nav">
          <button className="icon-btn" disabled={!prev} onClick={() => open(prev, step)} title="Vorheriger Clip"><ChevronLeft size={16} /></button>
          <button className="icon-btn" disabled={!next} onClick={() => open(next, step)} title="Nächster Clip"><ChevronRight size={16} /></button>
        </div>
      </header>

      <div className="studio-body">
        <aside className="studio-clips">
          <div className="studio-col-label">Clips <span className="muted">{clips.filter((c) => c.status === "freigegeben").length} frei · {clips.filter(isOpen).length} offen</span></div>
          {clips.map((c, i) => (
            <button key={c.id} className={`studio-clip ${c.id === clip.id ? "on" : ""} ${c.status}`} onClick={() => open(c, step)}>
              <span className="studio-clip-thumb">
                {c.datei ? <img src={`${thumbUrl(job.id, c.id)}&v=${c.rendered_at || 0}`} alt="" loading="lazy" /> : <Clapperboard size={14} />}
              </span>
              <span className="studio-clip-text">
                <span className="studio-clip-title">{i + 1}. {c.title}</span>
                <span className="muted small">{Math.round(c.end - c.start)} s · Score {c.score ?? "–"}{c.veraendert ? " · geändert" : ""}</span>
              </span>
              <span className={`status-dot ${c.status === "freigegeben" ? "ok" : c.status === "verworfen" ? "" : c.datei ? "busy" : "warn"}`} title={c.status} />
            </button>
          ))}
        </aside>

        <section className="studio-center">
          <div className="studio-title-row">
            <div className="studio-title">
              <h1 title={clip.title}>{clip.title}</h1>
              <div className="meta-chips">
                <ClipBadge status={clip.status} />
                <span className="muted small">{formatTime(clip.start)}–{formatTime(clip.end)} im Original · Score {clip.score ?? "–"}</span>
                <EnergyMeter ton={clip.ton} compact />
              </div>
            </div>
            {step === "posten" && clip.datei && (
              <div className="segmented">
                <button className={!showRendered ? "active" : ""} onClick={() => setShowRendered(false)}><Eye size={14} />Live-Vorschau</button>
                <button className={showRendered ? "active" : ""} onClick={() => setShowRendered(true)}><Film size={14} />Gerendert</button>
              </div>
            )}
          </div>
          {running && (
            <div className="studio-running">
              <Loader2 size={14} className="spin" /><span className="small">{job.stage || job.status}</span>
              <Progress value={job.progress} slim />
            </div>
          )}
          {pvError && <div className="banner error">{pvError}</div>}
          <div className="studio-stage">
            {center ? (
              <div className="studio-video">
                <video key={`${clip.datei}-${clip.rendered_at || ""}`} src={fileUrl(job.id, clip.datei, `?v=${clip.rendered_at || 0}`)} controls playsInline preload="metadata" />
                {clip.veraendert && <div className="banner warn small">Seit dem Rendern geändert – das Video zeigt noch den alten Stand.</div>}
              </div>
            ) : pv ? (
              <LivePreview jobId={job.id} data={pv} sourceUrl={sourceUrl(job.id)} mediaUrl={mediaUrl}>
                {pvBusy && <div className="lp-busy"><Loader2 size={12} className="spin" />aktualisiert …</div>}
              </LivePreview>
            ) : !pvError && (
              <div className="sb-loading"><Loader2 size={18} className="spin" />Vorschau wird vorbereitet …</div>
            )}
          </div>
        </section>

        <aside className="studio-tools">
          <div className="studio-steps">
            {STEPS.map((s, i) => (
              <button key={s.id} className={`studio-step ${step === s.id ? "active" : ""} ${i < si ? "done" : ""}`} onClick={() => setStep(s.id)} title={s.hint}>
                <span className="studio-step-n">{i < si ? <Check size={11} /> : i + 1}</span>
                <span className="studio-step-label">{s.label}</span>
              </button>
            ))}
          </div>
          <div className="studio-tool-body">
            <div className="studio-step-head">
              <strong>{si + 1}. {STEPS[si].label}</strong>
              <span className="muted small">{STEPS[si].hint}</span>
            </div>

            {step === "zuschnitt" && (
              <>
                <TrimBar clip={clip} locked={running} onSave={(start, end) => f.save({ start, end }, "Zuschnitt gespeichert")} />
                <div className="field">
                  <span>Start / Ende im Original <em>– {Math.round(clip.end - clip.start)} s</em></span>
                  <div className="time-row">
                    {["start", "end"].map((k) => (
                      <div key={k} className="time-input">
                        <span className="time-label">{k === "start" ? "Start" : "Ende"}</span>
                        <button className="icon-btn sm" disabled={running} onClick={() => f.nudge(k, -0.5)} title="−0,5 s"><Minus size={14} /></button>
                        <input value={f.draft[k]} disabled={running} onChange={(e) => f.edit(k, e.target.value)} onBlur={() => f.saveField(k)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                        <button className="icon-btn sm" disabled={running} onClick={() => f.nudge(k, 0.5)} title="+0,5 s"><Plus size={14} /></button>
                      </div>
                    ))}
                  </div>
                  <button className="btn sm ghost self-start" onClick={() => setPreview(true)}><Eye size={14} />Im Original ansehen</button>
                </div>
                {pv && <HookControls job={job} clip={clip} data={pv} locked={running} save={(patch, ok) => f.save(patch, ok)} />}
                {(clip.hook || clip.reason) && (
                  <div className="ai-note">
                    {clip.hook && <div className="hook">„{clip.hook}“</div>}
                    {clip.reason && <div className="reason">{clip.reason}</div>}
                  </div>
                )}
              </>
            )}

            {step === "layout" && pv && <LayoutStep job={job} clip={clip} pv={pv} reload={reload} flash={f.flash} />}

            {step === "untertitel" && pv && (
              <>
                <CorrectionPanel job={job} clip={clip} locked={running} autoCheck onChanged={() => { reload(); setCorrV((n) => n + 1); }} />
                <label className="field"><span>Schlüsselwörter <em>– werden größer und farbig, mit Komma trennen</em></span>
                  <input value={f.draft.emphasis} onChange={(e) => f.edit("emphasis", e.target.value)} onBlur={() => f.saveField("emphasis")} /></label>
                <SubtitleLook pv={pv} clip={clip} saveLook={saveLook} />
              </>
            )}

            {step === "caption" && pv && (
              <CaptionStep job={job} clip={clip} pv={pv} save={f.save} saveLook={saveLook} reload={reload} />
            )}

            {step === "broll" && pv && (
              <BrollPanel job={job} clip={clip} pieces={pv.pieces} total={pv.total} locked={running} onSaved={reload} />
            )}

            {step === "feinschliff" && pv && <FinishStep pv={pv} clip={clip} saveLook={saveLook} />}

            {step === "posten" && (
              <>
                <label className="field"><span>Titel</span>
                  <input className="title-field" value={f.draft.title} onChange={(e) => f.edit("title", e.target.value)} onBlur={() => f.saveField("title")} /></label>
                <label className="field"><span>Beschreibung</span>
                  <textarea rows={4} value={f.draft.description} onChange={(e) => f.edit("description", e.target.value)} onBlur={() => f.saveField("description")} /></label>
                <label className="field"><span>Hashtags</span>
                  <input value={f.draft.hashtags} onChange={(e) => f.edit("hashtags", e.target.value)} onBlur={() => f.saveField("hashtags")} placeholder="#tag #tag" /></label>
                {pv && <Summary pv={pv} clip={clip} goto={setStep} />}
                <div className="render-box">
                  {!clip.datei ? <span className="small">Alles passt? Dann rendern – danach siehst du hier das fertige Video.</span>
                    : clip.veraendert ? <span className="small warn-text">Seit dem letzten Rendern geändert – neu rendern, um es zu übernehmen.</span>
                      : <span className="small ok-text">Gerendert und aktuell.</span>}
                  <button className={`btn ${!clip.datei || clip.veraendert ? "primary" : ""}`} disabled={running || rejected} onClick={render}>
                    {renderingThis ? <Loader2 size={15} className="spin" /> : clip.datei ? <RefreshCw size={15} /> : <Sparkles size={15} />}
                    {renderingThis ? "Rendert …" : clip.datei ? "Neu rendern" : "Jetzt rendern"}
                  </button>
                </div>
                <div className="field"><span>Veröffentlichungen</span>
                  {clipPosts.length === 0 ? <span className="muted small">{approved ? "Noch nicht eingeplant." : "Nach dem Rendern freigeben, dann einplanen."}</span> : (
                    <div className="post-chips">
                      {clipPosts.map((p) => (
                        <a key={p.id} className="post-chip" href={p.url || "#/plan"} target={p.url ? "_blank" : undefined} rel="noreferrer" title={p.error || ""}>
                          <PlatformIcon platform={p.platform} size={20} />
                          <span>{new Date(p.scheduled_at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                          <PostBadge post={p} />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                {clip.datei && <a className="btn sm ghost self-start" href={fileUrl(job.id, clip.datei, "?download=true")}><Download size={14} />Download</a>}
              </>
            )}
          </div>
        </aside>
      </div>

      <footer className="studio-foot">
        <button className="btn ghost" disabled={si === 0} onClick={() => setStep(STEP_IDS[si - 1])}><ChevronLeft size={15} />Zurück</button>
        {!rejected && step !== "posten" && <button className="btn ghost danger" onClick={() => setStatus("verworfen", "Clip verworfen", true)}><X size={15} />Clip verwerfen</button>}
        <span className="push" />
        {rejected ? (
          <button className="btn" onClick={() => setStatus(resetTo, "Clip wiederhergestellt")}><Undo2 size={15} />Wiederherstellen</button>
        ) : step !== "posten" ? (
          <button className="btn primary" onClick={() => setStep(STEP_IDS[si + 1])}>Weiter: {STEPS[si + 1].label}<ChevronRight size={15} /></button>
        ) : approved ? (
          <>
            <button className="btn ghost" onClick={() => setStatus(resetTo, "Freigabe zurückgenommen")}><RotateCcw size={15} />Freigabe zurücknehmen</button>
            <button className="btn primary" onClick={() => setPublishing(true)}><Send size={15} />Veröffentlichen</button>
          </>
        ) : (
          <>
            <button className="btn ghost danger" onClick={() => setStatus("verworfen", "Clip verworfen", true)}><X size={15} />Verwerfen</button>
            <button className="btn approve" disabled={!canApprove} title={!clip.datei ? "Erst rendern" : clip.veraendert ? "Geändert – erst neu rendern" : ""}
              onClick={() => setStatus("freigegeben", nextOpen ? "Freigegeben – weiter zum nächsten Clip" : "Clip freigegeben", true)}>
              <Check size={15} />{nextOpen ? "Freigeben & nächster Clip" : "Freigeben"}
            </button>
          </>
        )}
      </footer>

      {preview && <SourcePreview job={job} clip={clip} onClose={() => setPreview(false)} />}
      {publishing && (
        <PublishDialog job={job} clip={clip} existing={clipPosts} onClose={() => setPublishing(false)}
          onDone={() => { setPublishing(false); toast("Veröffentlichung eingeplant"); reload(); }} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Schritt 1: Zuschnitt auf der Quell-Zeitachse

function TrimBar({ clip, locked, onSave }) {
  const ref = useRef(null);
  const [sel, setSel] = useState([clip.start, clip.end]);
  useEffect(() => setSel([clip.start, clip.end]), [clip.start, clip.end]);
  const pad = Math.max(15, (clip.end - clip.start) * 0.4);
  const a0 = Math.max(0, clip.start - pad), a1 = clip.end + pad;
  const pct = (x) => `${((x - a0) / (a1 - a0)) * 100}%`;
  const down = (which) => (e) => {
    if (locked) return;
    e.preventDefault();
    e.stopPropagation();
    const r = ref.current.getBoundingClientRect();
    const t0 = a0 + ((e.clientX - r.left) / r.width) * (a1 - a0);
    const s0 = [...sel];
    let cur = s0;
    const move = (ev) => {
      const tt = a0 + ((ev.clientX - r.left) / r.width) * (a1 - a0);
      const d = tt - t0;
      if (which === "l") cur = [Math.min(Math.max(a0, s0[0] + d), s0[1] - 3), s0[1]];
      else if (which === "r") cur = [s0[0], Math.max(Math.min(a1, s0[1] + d), s0[0] + 3)];
      else cur = [Math.max(a0, s0[0] + d), Math.max(a0, s0[0] + d) + (s0[1] - s0[0])];
      cur = cur.map((x) => Math.round(x * 10) / 10);
      setSel(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (cur[0] !== clip.start || cur[1] !== clip.end) onSave(cur[0], cur[1]);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="field">
      <span>Ausschnitt aus dem Original <em>– Ränder ziehen; die Vorschau zeigt sofort den neuen Schnitt</em></span>
      <div className="trim" ref={ref}>
        <div className="trim-sel" style={{ left: pct(sel[0]), width: `calc(${pct(sel[1])} - ${pct(sel[0])})` }} onPointerDown={down("m")}>
          <span className="trim-grip l" onPointerDown={down("l")} />
          <span className="trim-len">{Math.round(sel[1] - sel[0])} s</span>
          <span className="trim-grip r" onPointerDown={down("r")} />
        </div>
      </div>
      <div className="trim-scale"><span>{formatTime(a0)}</span><span>{formatTime(sel[0])} – {formatTime(sel[1])}</span><span>{formatTime(a1)}</span></div>
    </div>
  );
}

// ---------------------------------------------------------------- Schritt 2: Layout (Maske)

const PRESETS = [
  { id: "auto", name: "Facecam oben, Spiel unten", hint: "automatisch erkannt" },
  { id: "fit", name: "Ganzes Bild", hint: "unscharfer Hintergrund" },
  { id: "center", name: "Mitte, bildfüllend", hint: "ohne Facecam-Aufteilung" },
];
const PRESET_ICON = {
  auto: { layers: [{ type: "crop", dst: [0, 0, 1, 0.3333] }, { type: "crop", dst: [0, 0.3333, 1, 0.6667] }] },
  fit: { layers: [{ type: "crop", dst: [0, 0.3, 1, 0.4] }] },
  center: { layers: [{ type: "crop", dst: [0, 0, 1, 1] }] },
};

function LayoutStep({ job, clip, pv, reload, flash }) {
  const [masks, setMasks] = useState([]);
  const own = pv.scopes?.mask;
  const [scope, setScope] = useState(own ? "clip" : "video");
  const [busy, setBusy] = useState(null);
  useEffect(() => { api.masks().then(setMasks).catch(() => {}); }, []);
  const current = pv.look.mask || {};
  const choose = async (body, key) => {
    setBusy(key);
    try {
      if (scope === "clip") await api.setClipMask(job.id, clip.id, body);
      else {
        await api.setJobMask(job.id, body);
        if (own) await api.setClipMask(job.id, clip.id, { reset: true });
      }
      flash();
      toast(scope === "clip" ? "Maske nur für diesen Clip gesetzt" : "Maske für alle Clips gesetzt");
      await reload();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };
  const isCurrent = (m) => (m.id ? current.id === m.id : !current.id && current.name?.startsWith(m.name));
  return (
    <>
      <Scope scope={scope} setScope={setScope} own={own} onReset={() => choose({ reset: true }, "reset")} />
      <div className="field"><span>Startformate</span>
        <div className="mask-pick">
          {PRESETS.map((p) => (
            <button key={p.id} className={`mask-opt ${!current.id && (current.name || "").toLowerCase().startsWith(p.name.split(",")[0].toLowerCase()) ? "on" : ""}`} onClick={() => choose({ preset: p.id }, p.id)} disabled={!!busy}>
              <MaskIcon mask={PRESET_ICON[p.id]} size={40} />
              <span><strong>{p.name}</strong><span className="muted small block">{busy === p.id ? "wird erkannt …" : p.hint}</span></span>
            </button>
          ))}
        </div>
      </div>
      <div className="field"><span>Eigene Masken</span>
        <div className="mask-pick">
          {masks.map((m) => (
            <button key={m.id} className={`mask-opt ${isCurrent(m) ? "on" : ""}`} onClick={() => choose({ mask_id: m.id }, m.id)} disabled={!!busy} title={m.notiz || m.name}>
              <MaskIcon mask={m} size={40} />
              <span><strong>{m.name}</strong><span className="muted small block">{busy === m.id ? "wird übernommen …" : `${m.layers.filter((l) => l.type === "crop").length} Ausschnitte`}</span></span>
            </button>
          ))}
          <a className="mask-opt add" href="#/masken"><Plus size={18} /><span><strong>Maske bauen</strong><span className="muted small block">im Masken-Editor</span></span></a>
        </div>
      </div>
      {current.id && (
        <p className="muted small">Aktuell: <strong>{current.name}</strong> (Kopie im Video). Änderst du die Maske im <a className="link inline" href={`#/masken/${current.id}`}>Masken-Editor</a>, wähle sie hier danach erneut aus.</p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Schritt 3: Untertitel-Look

function SubtitleLook({ pv, clip, saveLook }) {
  const ownKeys = pv.scopes?.subtitles || [];
  const [scope, setScope] = useState(ownKeys.length ? "clip" : "video");
  const s = pv.look.subtitles || {};
  const set = (patch) => saveLook(scope, "subtitles", patch);
  const generic = !["bunt", "clean"].includes(s.animation);
  const [y, setY] = useState(s.y ?? 0.7);
  useEffect(() => setY(s.y ?? 0.7), [s.y]);
  return (
    <div className="look-box">
      <div className="row-between"><strong className="small">Look der Untertitel</strong></div>
      <Scope scope={scope} setScope={setScope} own={ownKeys.length > 0} onReset={() => saveLook("clip", "subtitles", Object.fromEntries(ownKeys.map((k) => [k, null])), "Wieder wie das Video")} />
      <label className="field"><span>Vorlage</span>
        <select value={s.animation || "bunt"} onChange={(e) => set({ animation: e.target.value })}>
          {ANIMATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></label>
      <div className="look-grid">
        <label className="field"><span>Schrift</span>
          <select value={s.font || "Montserrat Black"} onChange={(e) => set({ font: e.target.value })}>
            {FONTS.map((x) => <option key={x}>{x}</option>)}
          </select></label>
        <label className="field"><span>Größe</span>
          <div className="segmented wide">
            {[["klein", "Klein"], ["mittel", "Mittel"], ["gross", "Groß"]].map(([v, l]) => (
              <button key={v} className={(s.size || "mittel") === v ? "active" : ""} onClick={() => set({ size: v })}>{l}</button>
            ))}
          </div></label>
        <label className="field"><span>Wörter pro Einblendung <em>{s.words || (s.animation === "clean" ? 2 : 3)}</em></span>
          <input type="range" min="1" max="6" value={s.words || (s.animation === "clean" ? 2 : 3)} onChange={(e) => set({ words: +e.target.value })} /></label>
        <label className="field"><span>Position <em>{Math.round(y * 100)} % von oben</em></span>
          <input type="range" min="5" max="95" value={Math.round(y * 100)} onChange={(e) => setY(+e.target.value / 100)}
            onPointerUp={() => set({ y })} onKeyUp={() => set({ y })} /></label>
        {s.animation !== "bunt" && (
          <label className="field"><span>{s.animation === "clean" ? "Farbe Schlüsselwort" : "Farbe aktives Wort"}</span>
            <input type="color" value={s.highlight || (s.animation === "clean" ? "#FFD21F" : "#FFE500")} onChange={(e) => set({ highlight: e.target.value })} /></label>
        )}
        {generic && (
          <label className="field"><span>Farbe Betonung</span>
            <input type="color" value={s.emphasis_color || "#FF3B5C"} onChange={(e) => set({ emphasis_color: e.target.value })} /></label>
        )}
        {generic && (
          <label className="switch-row compact">
            <input type="checkbox" className="switch" checked={!!s.uppercase} onChange={(e) => set({ uppercase: e.target.checked })} />
            <span><strong>Großbuchstaben</strong></span>
          </label>
        )}
      </div>
      {s.animation === "bunt" && <p className="muted small">„Bunt“: das aktive Wort ploppt farbig auf, die Farbe wechselt von Wort zu Wort.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Schritt 5: Feinschliff

function FinishStep({ pv, clip, saveLook }) {
  const own = [...(pv.scopes?.cut || []), ...(pv.scopes?.opts || [])];
  const [scope, setScope] = useState(own.length ? "clip" : "video");
  const { cut, opts } = pv.look;
  const level = opts.jumpcuts ? cut.jumpcuts : "aus";
  const setJump = async (v) => {
    if (v === "aus") await saveLook(scope, "opts", { jumpcuts: false });
    else {
      await saveLook(scope, "cut", { jumpcuts: v });
      if (!opts.jumpcuts) await saveLook(scope, "opts", { jumpcuts: true });
    }
  };
  const [strength, setStrength] = useState(cut.zoom_staerke || 8);
  useEffect(() => setStrength(cut.zoom_staerke || 8), [cut.zoom_staerke]);
  const reset = async () => {
    const c = pv.scopes?.cut || [], o = pv.scopes?.opts || [];
    if (c.length) await saveLook("clip", "cut", Object.fromEntries(c.map((k) => [k, null])));
    if (o.length) await saveLook("clip", "opts", Object.fromEntries(o.map((k) => [k, null])), "Wieder wie das Video");
  };
  return (
    <>
      <Scope scope={scope} setScope={setScope} own={own.length > 0} onReset={reset} />
      <div className="field"><span>Jump-Cuts <em>– schneidet nur echte Sprechpausen heraus</em></span>
        <div className="segmented wide">
          {[["aus", "Aus"], ["sanft", "Sanft"], ["normal", "Normal"], ["stark", "Stark"]].map(([v, l]) => (
            <button key={v} className={level === v ? "active" : ""} onClick={() => setJump(v)}>{l}</button>
          ))}
        </div>
        {pv.removed?.length > 0 && <span className="muted small">{pv.removed.length} Pausen entfernt ({pv.removed.reduce((a, r) => a + r.end - r.start, 0).toFixed(1).replace(".", ",")} s)</span>}
      </div>
      <div className="field"><span>Punch-in-Zooms <em>– kurzes Heranzoomen für Tempo</em></span>
        <div className="segmented wide">
          {[[0, "Aus"], [3, "alle 3 s"], [5, "alle 5 s"], [8, "alle 8 s"]].map(([v, l]) => (
            <button key={v} className={(cut.zoom_alle || 0) === v ? "active" : ""} onClick={() => saveLook(scope, "cut", { zoom_alle: v })}>{l}</button>
          ))}
        </div>
        {cut.zoom_alle > 0 && (
          <label className="field"><span>Stärke <em>{strength} %</em></span>
            <input type="range" min="3" max="25" value={strength} onChange={(e) => setStrength(+e.target.value)}
              onPointerUp={() => saveLook(scope, "cut", { zoom_staerke: strength })} onKeyUp={() => saveLook(scope, "cut", { zoom_staerke: strength })} /></label>
        )}
      </div>
      <label className="switch-row compact">
        <input type="checkbox" className="switch" checked={!!opts.progress_bar} onChange={(e) => saveLook(scope, "opts", { progress_bar: e.target.checked })} />
        <span><strong>Fortschrittsbalken</strong><span className="muted small block">zeigt unten, wie viel noch kommt</span></span>
      </label>
      <label className="switch-row compact">
        <input type="checkbox" className="switch" checked={!!opts.socials} onChange={(e) => saveLook(scope, "opts", { socials: e.target.checked })} />
        <span><strong>Socials am Ende</strong><span className="muted small block">Kanäle unter <a className="link inline" href="#/einstellungen?bereich=shorts">Einstellungen → Shorts-Standards</a></span></span>
      </label>
      {opts.socials && (
        <div className="segmented wide">
          <button className={opts.socials_mode !== "outro" ? "active" : ""} onClick={() => saveLook(scope, "opts", { socials_mode: "overlay" })}>Über die letzten Sekunden</button>
          <button className={opts.socials_mode === "outro" ? "active" : ""} onClick={() => saveLook(scope, "opts", { socials_mode: "outro" })}>Kurzer Abspann danach</button>
        </div>
      )}
      {opts.socials && !pv.socials && <p className="muted small warn-text">Noch keine Kanäle eingetragen – deshalb erscheint nichts.</p>}
    </>
  );
}

// ---------------------------------------------------------------- Schritt 6: Zusammenfassung

function Summary({ pv, clip, goto }) {
  const s = pv.look.subtitles || {};
  const anim = (ANIMATIONS.find(([v]) => v === s.animation) || [s.animation, s.animation])[1].split(" – ")[0];
  const rows = [
    ["zuschnitt", "Zuschnitt", `${Math.round(clip.end - clip.start)} s Original → ${Math.round(pv.total)} s Short${pv.pieces[0]?.src === "teaser" ? " · mit Einstieg" : ""}`],
    ["layout", "Layout", pv.look.mask?.name || "–"],
    ["untertitel", "Untertitel", `${anim}, ${s.font || "Montserrat Black"}`],
    ["caption", "Caption", pv.caption ? (clip.hook_text || "").replace(/\*/g, "") : "keine"],
    ["broll", "B-Roll", pv.broll.length ? `${pv.broll.length} Einblendung${pv.broll.length > 1 ? "en" : ""}` : "keine"],
    ["feinschliff", "Feinschliff", [pv.look.opts.jumpcuts ? `Jump-Cuts ${pv.look.cut.jumpcuts}` : "ohne Jump-Cuts", pv.look.cut.zoom_alle ? `Zoom alle ${pv.look.cut.zoom_alle} s` : null, pv.progress_bar ? "Balken" : null, pv.socials ? "Socials" : null].filter(Boolean).join(" · ")],
  ];
  return (
    <div className="summary">
      {rows.map(([id, label, text]) => (
        <button key={id} className="summary-row" onClick={() => goto(id)} title="Zu diesem Schritt">
          <span className="muted small">{label}</span><span className="small">{text}</span><ChevronRight size={13} className="muted" />
        </button>
      ))}
    </div>
  );
}
