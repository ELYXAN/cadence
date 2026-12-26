import { useCallback, useEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import StyleSwitch, { useStyles, styleLabel } from "./StyleSwitch.jsx";
import { AudioLines, Check, ChevronDown, ChevronRight, Clapperboard, Copy, Download, FileText, Film, Lightbulb, Loader2, Mic, MonitorPlay, Music, Plus, RefreshCw, Rocket, Scissors, ScanEye, Smartphone, Trash2, Video, Wand2, X } from "lucide-react";
import { ask } from "../ask.js";
import { api } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";
import { ProjectBadge, projectRunning, voiceOptions } from "./Projects.jsx";
import { Progress } from "./Status.jsx";
import { ScriptFeedback } from "./Feedback.jsx";
import Szenen, { buildPreview } from "./Szenen.jsx";

const STEPS = [
  { id: "idee", label: "Idee", icon: Lightbulb },
  { id: "skript", label: "Skript", icon: FileText },
  { id: "material", label: "Szenen & Material", icon: Mic },
  { id: "schnitt", label: "Vorschau & Schnitt", icon: Scissors },
  { id: "fertig", label: "Fertig", icon: Check },
];

function stepOf(p) {
  if (p.output && p.status === "fertig") return 4;
  if (["vorschau", "stimme", "transkribiert", "schneidet", "rendert"].includes(p.status)) return 3;
  if (p.script) return p.scenes?.length || p.material?.recordings?.length || p.material?.mode !== "aufnahme" ? 2 : 1;
  return 0;
}

const wordCount = (script) =>
  !script ? 0 : [script.hook || "", ...script.kapitel.flatMap((c) => c.abschnitte.map((a) => a.text))].join(" ").split(/\s+/).filter(Boolean).length;

export default function ProjectView({ projectId, query = {} }) {
  const [p, setP] = useState(null);
  const [script, setScript] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [voices, setVoices] = useState({ voices: [] });
  const [showLog, setShowLog] = useState(false);
  const saveTimer = useRef(null);
  const [tab, setTab] = useState(query.tab || "skript");

  const load = useCallback(async () => {
    try {
      const d = await api.project(projectId);
      setP(d);
      setScript((cur) => (dirty && cur ? cur : d.script));
    } catch (e) {
      toast(e.message, "bad");
    }
  }, [projectId, dirty]);

  const running = p && projectRunning(p.status);
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 1500 : 6000);
    return () => clearInterval(t);
  }, [load, running]);
  useEffect(() => { api.voices().then(setVoices).catch(() => {}); }, []);
  const styleData = useStyles();
  const [styleOpen, setStyleOpen] = useState(false);

  // Skript automatisch speichern (1,2 s nach der letzten Änderung)
  const editScript = (fn) => {
    setScript((s) => {
      const next = structuredClone(s);
      fn(next);
      return next;
    });
    setDirty(true);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setScript((s) => {
        api.updateProject(projectId, { script: s }).then(() => { setDirty(false); }).catch((e) => toast(e.message, "bad"));
        return s;
      });
    }, 1200);
  };

  const setMaterial = async (patch) => {
    try {
      const d = await api.updateProject(projectId, { material: patch });
      setP((cur) => ({ ...cur, material: d.material }));
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const act = async (fn, ok, frage) => {
    if (frage && !(await ask(frage))) return;
    try {
      await fn();
      if (ok) toast(ok);
      load();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  if (!p) return <div className="page"><div className="skeleton hero-skeleton" /></div>;
  const step = stepOf(p);
  const m = p.material;
  const words = wordCount(script);

  return (
    <div className="page">
      <nav className="crumbs"><a href="#/videos?tab=long">Videos</a> <ChevronRight size={14} /> <span>Projekt</span></nav>
      {styleOpen && (
        <StyleSwitch kind="long" current={p.style_id} styles={styleData}
          hint="Wirkt beim nächsten Skript („Neu schreiben“) und beim Produzieren (Untertitel)."
          onClose={() => setStyleOpen(false)}
          onApply={async (styleId) => { await act(() => api.updateProject(projectId, { style_id: styleId }), "Stil gespeichert"); setStyleOpen(false); }} />
      )}
      <header className="job-hero">
        <div className="job-hero-main">
          <h1>{p.title}</h1>
          <div className="meta-chips">
            <span className="meta-chip"><Lightbulb size={13} />{p.idea.length > 80 ? `${p.idea.slice(0, 80)}…` : p.idea}</span>
            <span className="meta-chip"><Clapperboard size={13} />Ziel {p.target_minutes} min</span>
            <button className="meta-chip chip-btn" onClick={() => setStyleOpen(true)} disabled={running} title="Stil dieses Projekts ansehen oder wechseln">
              <Palette size={13} />Stil: {styleLabel(p.style_id, styleData, "long")}<ChevronDown size={12} />
            </button>
            {script && <span className="meta-chip"><FileText size={13} />{words} Wörter ≈ {(words / 140).toFixed(1)} min</span>}
          </div>
        </div>
        <div className="job-actions">
          <button className="icon-btn danger" title="Projekt löschen" disabled={running}
            onClick={() => act(async () => { await api.deleteProject(projectId); go("/longform"); }, "Projekt gelöscht", { title: "Projekt löschen?", text: "Skript und Video werden gelöscht, deine Aufnahmen bleiben erhalten.", ok: "Löschen", danger: true })}>
            <Trash2 size={16} />
          </button>
        </div>
      </header>

      <section className={`card progress-card ${p.status === "fehler" ? "has-error" : ""}`}>
        <div className="stepper five">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const state = p.status === "fehler" && i === step ? "error" : i < step || (i === 4 && step === 4) ? "done" : i === step && running ? "active" : "";
            return (
              <div key={s.id} className={`step ${state}`}>
                <span className="step-icon">{state === "done" ? <Check size={14} /> : <Icon size={14} />}</span>
                <span className="step-label">{s.label}</span>
              </div>
            );
          })}
        </div>
        <div className="progress-row">
          <ProjectBadge status={p.status} />
          <span className="stage">{p.stage}</span>
          {p.queue_busy && p.status === "wartet" && <span className="muted small">wartet auf ein anderes Projekt</span>}
          <button className="link push" onClick={() => setShowLog(!showLog)}>Protokoll {showLog ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
        </div>
        {running && <Progress value={p.progress} />}
        {p.error && <div className="error-text">{p.error}</div>}
        {showLog && <pre className="log">{(p.log || []).join("\n") || "Noch keine Einträge."}</pre>}
      </section>

      {script && !running && <NextStep p={p} dirty={dirty} onBuild={() => buildPreview(p, act)} />}

      {p.output && <OutputCard p={p} onShorts={(layout) => act(async () => { const j = await api.shortsFromProject(projectId, layout); go(`/job/${encodeURIComponent(j.id)}`); }, "Shorts-Job gestartet")} />}

      {!script ? (
        <div className="empty"><Loader2 size={26} className="spin" /><div>Die KI schreibt das Skript …</div></div>
      ) : (
        <div className="project-grid">
          <div className="project-main">
          <div className="segmented">
            <button className={tab === "skript" ? "active" : ""} onClick={() => setTab("skript")}><FileText size={15} />Skript</button>
            <button className={tab === "szenen" ? "active" : ""} onClick={() => setTab("szenen")}><Clapperboard size={15} />Szenen{p.scenes?.length > 0 && <span className="count">{p.scenes.length}</span>}</button>
          </div>
          {tab === "szenen" ? <Szenen p={p} running={running} dirty={dirty} act={act} onChange={load} /> : (
          <section className="card script-card">
            <div className="form-section-head">
              <span className="step-num">2</span><h2>Skript</h2>
              <span className="muted small push">{dirty ? "Speichert …" : "Änderungen werden automatisch gespeichert"}</span>
              <button className="btn ghost sm" disabled={running} onClick={() => act(() => api.regenerateScript(projectId), "Skript wird neu geschrieben", "Skript komplett neu schreiben lassen? Deine Änderungen gehen verloren.")}><Wand2 size={14} />Neu schreiben</button>
            </div>
            <Notes key={p.id} p={p} questions={script.offene_fragen || []} running={running} onSave={(notes) => api.updateProject(projectId, { notes }).then(load).catch((e) => toast(e.message, "bad"))} />
            <ScriptFeedback p={p} running={running} dirty={dirty} onSent={load} />
            <label className="field"><span>Titel</span>
              <input className="title-field" value={script.titel} onChange={(e) => editScript((s) => { s.titel = e.target.value; })} /></label>
            <label className="field"><span>Hook – die ersten Sätze</span>
              <textarea rows={2} value={script.hook} onChange={(e) => editScript((s) => { s.hook = e.target.value; })} /></label>
            {script.kapitel.map((ch, ci) => (
              <div key={ci} className="chapter">
                <div className="chapter-head">
                  <span className="chapter-num">{ci + 1}</span>
                  <input value={ch.titel} onChange={(e) => editScript((s) => { s.kapitel[ci].titel = e.target.value; })} />
                  <button className="icon-btn sm" title="Kapitel entfernen" onClick={() => editScript((s) => { s.kapitel.splice(ci, 1); })}><X size={14} /></button>
                </div>
                {ch.abschnitte.map((sec, si) => (
                  <div key={si} className="section-edit">
                    <textarea rows={Math.min(8, Math.max(2, Math.ceil(sec.text.length / 90)))} value={sec.text}
                      onChange={(e) => editScript((s) => { s.kapitel[ci].abschnitte[si].text = e.target.value; })} />
                    {sec.bild && <div className="broll-hint"><Video size={12} /> {sec.bild}</div>}
                  </div>
                ))}
                <button className="link small" onClick={() => editScript((s) => { s.kapitel[ci].abschnitte.push({ text: "", bild: "" }); })}><Plus size={13} />Abschnitt</button>
              </div>
            ))}
            <button className="btn sm" onClick={() => editScript((s) => { s.kapitel.push({ titel: "Neues Kapitel", abschnitte: [{ text: "", bild: "" }] }); })}><Plus size={14} />Kapitel</button>
            <TeleprompterHint script={script} />
          </section>
          )}
          </div>

          <aside className="material-col">
            <section className="card form-section">
              <div className="form-section-head"><span className="step-num">3</span><h2>Material</h2></div>
              <div className="segmented wide">
                <button className={m.mode === "aufnahme" ? "active" : ""} onClick={() => setMaterial({ mode: "aufnahme" })}><Mic size={15} />Aufnahme</button>
                <button className={m.mode === "stimme" ? "active" : ""} onClick={() => setMaterial({ mode: "stimme" })}><AudioLines size={15} />KI-Stimme</button>
                <button className={m.mode === "probe" ? "active" : ""} onClick={() => setMaterial({ mode: "probe" })}><ScanEye size={15} />Probe</button>
              </div>

              {m.mode === "aufnahme" ? (
                <>
                  <p className="muted small">Nimm das Skript auf – Versprecher sind egal: Setz einfach neu an, der letzte Take gewinnt. Mehrere Dateien werden in Reihenfolge verwendet.</p>
                  <FilePicker files={m.recordings} onChange={(recordings) => setMaterial({ recordings })} label="Aufnahme hinzufügen" />
                  <label className="field"><span>Schnitt</span>
                    <select value={m.cut_mode} onChange={(e) => setMaterial({ cut_mode: e.target.value })}>
                      <option value="skript">Nach Skript – nur Skriptsätze, beste Takes</option>
                      <option value="frei">Frei – alles Gesprochene, Pausen & Wiederholungen raus</option>
                    </select></label>
                </>
              ) : m.mode === "probe" ? (
                <p className="muted small">Probeschnitt ohne Stimme: Die Zeiten sind geschätzt, fehlendes Material erscheint als Texttafel. So prüfst du Bild und Tempo, bevor etwas aufgenommen ist.</p>
              ) : (
                <>
                  <p className="muted small">Die KI-Stimme spricht das Skript. Mit einem Stimmklon klingt es wie du.</p>
                  <label className="field"><span>Stimme</span>
                    <select value={m.voice_id || ""} onChange={(e) => setMaterial({ voice_id: e.target.value || null })}>
                      <option value="">Stimme wählen …</option>
                      {(voiceOptions(voices).elOwn.length > 0 || voiceOptions(voices).elAcc.length > 0) && (
                        <optgroup label="ElevenLabs">
                          {voiceOptions(voices).elOwn.map((v) => <option key={v.id} value={v.id}>{v.name} (Klon)</option>)}
                          {voiceOptions(voices).elAcc.map((v) => <option key={v.voice_id} value={`el:${v.voice_id}`}>{v.name}</option>)}
                        </optgroup>
                      )}
                    </select></label>
                  {String(m.voice_id || "").startsWith("el:") || voiceOptions(voices).elOwn.some((v) => v.id === m.voice_id) ? (
                    <p className="muted small">ElevenLabs verbraucht ca. {wordCount(script) * 7} Zeichen für dieses Skript{voices.elevenlabs?.character_limit ? ` (noch ${(voices.elevenlabs.character_limit - voices.elevenlabs.character_count).toLocaleString("de-DE")} frei)` : ""}.</p>
                  ) : null}
                  {voices.elevenlabs && !voices.elevenlabs.configured && <a className="link small" href="#/einstellungen?bereich=ki-stimme">Zuerst ElevenLabs verbinden →</a>}
                  {voices.elevenlabs?.configured && !voices.voices.length && <a className="link small" href="#/einstellungen?bereich=stimmen">Eigene Stimme klonen →</a>}
                </>
              )}

              <div className="field">
                <span>Gameplay / B-Roll <em className="muted">· eigene Videos, die KI kann sie den Szenen zuordnen</em></span>
                <FilePicker files={m.broll} onChange={(broll) => setMaterial({ broll })} label="Video hinzufügen" />
              </div>

              <div className="field">
                <span>Musik <em className="muted">· läuft leise unter der Stimme, in Pausen lauter</em></span>
                {!m.music && <label className="switch-row"><input type="checkbox" className="switch" checked={m.auto_music ?? true} onChange={(e) => setMaterial({ auto_music: e.target.checked })} /><span>KI sucht kurze Stücke auf YouTube, passend zu jeder Stelle</span></label>}
                <FilePicker files={m.music ? [m.music] : []} onChange={(f) => setMaterial({ music: f[f.length - 1] || null })} label={m.music ? "Andere Musik" : "Eigene Musik fürs ganze Video"} icon={Music} />
                {(m.music || (m.auto_music ?? true)) && <MusicVolume key={`${m.music}${m.music_volume}`} value={m.music_volume ?? 0.12} onSave={(music_volume) => setMaterial({ music_volume })} />}
              </div>

              {m.mode === "aufnahme" && <label className="switch-row"><input type="checkbox" className="switch" checked={m.zooms ?? true} onChange={(e) => setMaterial({ zooms: e.target.checked })} /><span>Leichte Zooms im Kamerabild</span></label>}
              <label className="switch-row"><input type="checkbox" className="switch" checked={m.subtitles} onChange={(e) => setMaterial({ subtitles: e.target.checked })} /><span>Untertitel einbrennen</span></label>
              <label className="switch-row"><input type="checkbox" className="switch" checked={m.chapter_titles} onChange={(e) => setMaterial({ chapter_titles: e.target.checked })} /><span>Kapitel einblenden</span></label>
              <label className="switch-row"><input type="checkbox" className="switch" checked={m.graphics ?? true} onChange={(e) => setMaterial({ graphics: e.target.checked })} /><span>Animierte Grafiken</span></label>
            </section>

            <button className="btn primary lg block" disabled={running || (m.mode === "aufnahme" && !m.recordings.length) || (m.mode === "stimme" && !m.voice_id)} onClick={() => act(() => api.produceProject(projectId), "Produktion gestartet")}>
              {running ? <Loader2 size={18} className="spin" /> : p.output ? <RefreshCw size={18} /> : <Rocket size={18} />}
              {m.mode === "probe" ? "Probeschnitt rendern" : p.output ? "Neu produzieren" : "Video produzieren"}
            </button>
            {!p.scenes?.length && <p className="muted small">Noch kein Szenenplan: Ohne ihn laufen die Gameplay-Videos einfach der Reihe nach. <button className="link small inline" onClick={() => setTab("szenen")}>Zu den Szenen</button></p>}
            {p.output?.missing_visuals > 0 && <div className="hint warn-hint"><strong>{p.output.missing_visuals} Szenen ohne Material</strong> im letzten Video.</div>}
            {p.output?.missing?.length > 0 && (
              <div className="hint warn-hint">
                <strong>{p.output.missing.length} Skriptsätze nicht in der Aufnahme gefunden</strong> (übersprungen):
                <ul>{p.output.missing.slice(0, 6).map((s) => <li key={s}>{s}</li>)}</ul>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

/** Was ist als Nächstes dran? Skript freigeben → Vorschau mit Feedback → Stimme → rendern. */
function NextStep({ p, dirty, onBuild }) {
  const m = p.material;
  const ready = p.scenes?.length > 0 && !p.scenes_stale && p.scenes.some((s) => s.file);
  const sound = m.mode === "aufnahme" ? m.recordings.length > 0 : m.mode === "stimme" ? !!m.voice_id : true;
  if (p.output && ready && p.status === "fertig") return null;
  return (
    <section className="card next-step">
      <div className="grow">
        <strong>{!ready ? "1. Skript prüfen, dann die Vorschau bauen lassen" : "2. Vorschau ansehen und Feedback geben"}</strong>
        <p className="muted small">{!ready
          ? p.scenes_stale ? "Das Skript hat sich geändert. Beim Bauen bleibt das Material von Szenen mit gleichem Text erhalten." : "Die KI plant die Szenen, sucht das Material und prüft ihre Auswahl. Gerendert wird erst, wenn dir die Vorschau gefällt."
          : sound ? "Im Studio schreibst du auf, was dich stört, und die KI ändert es. Wenn alles passt, renderst du dort das Video."
            : m.mode === "aufnahme" ? "Die Zeiten sind noch geschätzt. Sprich das Skript ein, wenn dir alles gefällt, und füg die Aufnahme unter „Material“ hinzu." : "Die Zeiten sind noch geschätzt. Wähl unter „Material“ eine ElevenLabs-Stimme, bevor du renderst."}</p>
      </div>
      {ready ? <a className="btn primary" href={`#/projekt/${p.id}/studio`}><MonitorPlay size={16} />Vorschau öffnen</a>
        : <button className="btn primary" disabled={dirty} onClick={onBuild}><Wand2 size={16} />Skript passt, Vorschau bauen</button>}
    </section>
  );
}

/** Rückfragen der KI + Notizen: echte Erlebnisse fürs nächste Skript. */
function Notes({ p, questions, running, onSave }) {
  const [text, setText] = useState(p.notes || "");
  return (
    <details className="notes" open={questions.length > 0 && !p.notes}>
      <summary>Notizen fürs Skript{questions.length > 0 && <span className="muted small"> · {questions.length} Fragen der KI</span>}</summary>
      {questions.length > 0 && <ul className="small">{questions.map((q) => <li key={q}>{q}</li>)}</ul>}
      <textarea rows={4} value={text} disabled={running} placeholder="Stichpunkte reichen: Spielstunden, schwerster Boss, wie es sich angefühlt hat …"
        onChange={(e) => setText(e.target.value)} onBlur={() => text !== (p.notes || "") && onSave(text)} />
      <span className="muted small">Fließt ein, wenn du „Neu schreiben“ klickst. Die KI erfindet keine Erlebnisse dazu.</span>
    </details>
  );
}

function MusicVolume({ value, onSave }) {
  const [v, setV] = useState(value);
  return (
    <div className="range"><input type="range" min="0.02" max="0.5" step="0.01" value={v} aria-label="Lautstärke der Musik" onChange={(e) => setV(+e.target.value)}
      onPointerUp={() => onSave(v)} onKeyUp={() => onSave(v)} /><strong className="range-value">{Math.round(v * 100)}%</strong></div>
  );
}

function FilePicker({ files, onChange, label, icon: Icon = Film }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="file-picker">
      {files.map((f, i) => (
        <div key={f} className="picked">
          <Icon size={15} />
          <span className="ellipsis" title={f}>{i + 1}. {f.split(/[\\/]/).pop()}</span>
          <button className="icon-btn sm" onClick={() => onChange(files.filter((x) => x !== f))}><X size={13} /></button>
        </div>
      ))}
      {open ? (
        <>
          <FileBrowser selected={null} multi={files} audio onSelect={(path) => { if (!files.includes(path)) onChange([...files, path]); }} />
          <button className="btn sm" onClick={() => setOpen(false)}><Check size={14} />Fertig</button>
        </>
      ) : (
        <button className="btn sm" onClick={() => setOpen(true)}><Plus size={14} />{label}</button>
      )}
    </div>
  );
}

function TeleprompterHint({ script }) {
  const text = [script.hook, ...script.kapitel.flatMap((c) => [`\n## ${c.titel}\n`, ...c.abschnitte.map((a) => a.text)])].join("\n\n");
  return (
    <div className="teleprompter">
      <span className="muted small">Zum Aufnehmen: Skript als Text kopieren (z. B. für einen Teleprompter).</span>
      <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(text); toast("Skript kopiert"); }}><Copy size={14} />Kopieren</button>
    </div>
  );
}

function OutputCard({ p, onShorts }) {
  const o = p.output;
  const src = `/api/projects/${p.id}/files/video.mp4?v=${o.rendered_at}`;
  return (
    <section className="card output-card">
      <video src={src} controls preload="metadata" poster={`/api/projects/${p.id}/files/thumbnail.jpg?v=${o.rendered_at}`} />
      <div className="output-info">
        <div className="eyebrow"><Check size={13} />{o.probe ? "Probeschnitt" : "Fertiges Video"} · {Math.floor(o.duration / 60)}:{String(Math.round(o.duration % 60)).padStart(2, "0")} min</div>
        <h2>{o.title}</h2>
        <div className="field"><span>Kapitel (für die YouTube-Beschreibung)</span>
          <pre className="chapters">{o.chapters.join("\n")}</pre></div>
        <div className="field"><span>Beschreibung</span><pre className="chapters desc">{o.description}</pre></div>
        {o.thumbnail_text && <div className="muted small">Vorschaubild-Text: <strong>{o.thumbnail_text}</strong></div>}
        {o.sources?.length > 0 && <div className="field"><span>Fremdes Material in diesem Video</span><pre className="chapters desc">{o.sources.join("\n")}</pre></div>}
        <div className="job-actions">
          {p.scenes?.length > 0 && <a className="btn" href={`#/projekt/${p.id}/studio`}><MonitorPlay size={16} />Im Studio öffnen</a>}
          <a className="btn primary" href={`/api/projects/${p.id}/files/video.mp4?download=true`}><Download size={16} />Video herunterladen</a>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(`${o.title}\n\n${o.description}`); toast("Titel und Beschreibung kopiert"); }}><Copy size={16} />Texte kopieren</button>
          {!o.probe && <button className="btn" onClick={() => onShorts("face")}><Smartphone size={16} />Shorts daraus machen</button>}
        </div>
      </div>
    </section>
  );
}
