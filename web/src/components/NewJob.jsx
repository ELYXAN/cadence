import { useEffect, useRef, useState } from "react";
import { Film, Plus, Rocket, Radio, Smartphone, UploadCloud, Link2 } from "lucide-react";
import { api, uploadFile } from "../api.js";
import VideoPreview from "./VideoPreview.jsx";
import YouTubeDownload from "./YouTubeDownload.jsx";
import { Toggle } from "./Panel.jsx";
import MinScore, { savedMinScore } from "./MinScore.jsx";
import TwitchImport from "./TwitchImport.jsx";
import { clearSessionState, useSessionState } from "../persist.js";
import { LongFormIdea } from "./Projects.jsx";
import { LONGFORM } from "../umfang.js";

// „Neu erstellen“: ein Einstieg für beide Formate – Shorts aus einem langen Video oder ein Long-Form-Video aus einer Idee.
const KINDS = [
  { id: "shorts", icon: Smartphone, title: "Shorts aus einem langen Video", text: "Video hochladen, Twitch-Stream oder YouTube-Link. Cadence transkribiert, findet die besten Stellen und schneidet Hochformat-Clips." },
  { id: "long", icon: Film, title: "Long-Form-Video", text: "Von der Idee zum fertig geschnittenen YouTube-Video: Skript schreiben lassen, selbst aufnehmen oder die KI-Stimme sprechen lassen." },
];

const baseName = (path) => path.split(/[\\/]/).pop();

export default function NewJob({ config, query, onCreated }) {
  const kind = LONGFORM && query?.art === "long" ? "long" : "shorts";
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>{LONGFORM ? "Neu erstellen" : "Neue Shorts"}</h1>
        <p className="muted">{LONGFORM ? "Was soll entstehen? Danach geht es im Clip-Studio bzw. in der Projektansicht weiter bis zur Veröffentlichung."
          : "Aus einem langen Video die besten Stellen holen."}</p>
      </header>
      {LONGFORM && <div className="kind-cards">
        {KINDS.map(({ id, icon: Icon, title, text }) => (
          <a key={id} className={`kind-card ${kind === id ? "on" : ""}`} href={`#/neu?art=${id}`}>
            <span className="kind-icon"><Icon size={20} /></span>
            <span><strong>{title}</strong><span className="muted small block">{text}</span></span>
          </a>
        ))}
      </div>}
      {LONGFORM && kind === "long" ? <LongFormIdea /> : <ShortsForm config={config} onCreated={onCreated} />}
    </div>
  );
}

const WHISPER = { "large-v3-turbo": "Schnell und genau (empfohlen)", "large-v3": "Am genauesten, dauert länger", medium: "Weniger genau, für schwächere PCs", small: "Am schnellsten, ungenau" };
const shown = ({ file, name, path, progress, error }) => ({ file, name, path, progress: progress ?? null, error, waiting: !path && !error && progress == null });

function ShortsForm({ config, onCreated }) {
  const d = config.defaults;
  const [source, setSource] = useSessionState("newjob:source", "upload");
  const [saved, setSaved] = useSessionState("newjob:videos", []); // fertig übernommene Dateien, überstehen einen Seitenwechsel
  const [items, setItems] = useState(() => saved.map((path) => ({ id: path, path, name: baseName(path) })));
  const [minScore, setMinScore] = useState(() => savedMinScore(d.min_score));
  const [whisper, setWhisper] = useState(d.whisper);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const [tracks, setTracks] = useState([]);
  const [analysisTrack, setAnalysisTrack] = useState("auto");
  const [renderTrack, setRenderTrack] = useState("auto");

  // Auto-Modus und Layout merkt sich der Browser für das nächste Video; ohne eigene Wahl gilt die erste Vorlage
  const [auto, setAuto] = useState(() => localStorage.getItem("cadence.auto") === "1");
  const [masks, setMasks] = useState([]);
  const [maskId, setMaskId] = useState(() => localStorage.getItem("cadence.autoMaske"));
  useEffect(() => { api.masks().then(setMasks).catch(() => {}); }, []);
  const mask = maskId === "" ? "" : (masks.find((m) => m.id === maskId) || masks[0])?.id || "";
  const pickAuto = (on) => { setAuto(on); localStorage.setItem("cadence.auto", on ? "1" : "0"); };
  const pickMask = (id) => { setMaskId(id); localStorage.setItem("cadence.autoMaske", id); };

  const [ask, setAsk] = useState(() => localStorage.getItem("cadence.autoFragen") !== "0");
  const pickAsk = (on) => { setAsk(on); localStorage.setItem("cadence.autoFragen", on ? "1" : "0"); };

  const ready = items.filter((i) => i.path), pending = items.some((i) => !i.path && !i.error);
  useEffect(() => { setSaved(items.filter((i) => i.path).map((i) => i.path)); }, [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const video = items.length === 1 ? items[0].path || "" : ""; // Spurwahl nur bei einem Video, sonst erkennt Cadence sie selbst

  // Tonspuren der gewählten Datei abfragen (OBS-Aufnahmen haben oft mehrere)
  useEffect(() => {
    setTracks([]);
    setAnalysisTrack("auto");
    setRenderTrack("auto");
    if (!video) return;
    const t = setTimeout(() => api.probe(video).then((r) => setTracks(r.tracks || [])).catch(() => setTracks([])), 300);
    return () => clearTimeout(t);
  }, [video]);
  const trackValue = (v) => (v === "auto" || v === "mix" ? v : v === "standard" ? null : Number(v));

  // Nacheinander übernehmen, gleichzeitig würde die Festplatte nur hin- und herspringen
  const chain = useRef(Promise.resolve());
  const patch = (id, data) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...data } : i)));
  const addFiles = (files) => {
    setError(null);
    const known = new Set(items.map((i) => i.key));
    const fresh = [...files].map((file) => ({ id: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`, key: `${file.name}|${file.size}`, file, name: file.name, stop: new AbortController() }))
      .filter((i) => !known.has(i.key) && known.add(i.key));
    setItems((list) => [...list, ...fresh]);
    for (const i of fresh) {
      chain.current = chain.current.then(async () => {
        if (i.stop.signal.aborted) return;
        patch(i.id, { progress: 0 });
        try {
          const { path } = await uploadFile(i.file, (progress) => patch(i.id, { progress }), i.stop.signal);
          patch(i.id, { path, progress: null });
        } catch (e) { patch(i.id, { error: e.message, progress: null }); }
      });
    }
  };
  const addPath = (path) => setItems((list) => (list.some((i) => i.path === path) ? list : [...list, { id: path, path, name: baseName(path) }]));
  const remove = (i) => { i.stop?.abort(); setItems((list) => list.filter((x) => x.id !== i.id)); };

  // Überall auf der Seite ablegen: Neben dem Feld losgelassen, würde der Browser sonst das Video öffnen und die App verlassen
  const drop = useRef(null);
  drop.current = (files) => { if (files.length) { setSource("upload"); addFiles(files); } };
  useEffect(() => {
    const isFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    const over = (e) => { if (isFile(e)) { e.preventDefault(); setDragOver(true); } };
    const leave = (e) => { if (!e.relatedTarget) setDragOver(false); };
    const done = (e) => { if (isFile(e)) { e.preventDefault(); setDragOver(false); drop.current(e.dataTransfer.files); } };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", done);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", done); };
  }, []);

  const submit = async (paths = ready.map((i) => i.path)) => {
    setError(null);
    setBusy(true);
    const made = [];
    try {
      for (const path of paths) {
        made.push([path, await api.createJob({
          // Schritt 1: nur die besten Stellen finden. Startformat „Facecam oben, Spiel unten“; Maske, Untertitel,
          // Schnitt und Extras stellst du danach im Clip-Studio mit Live-Vorschau ein.
          video: path, layout: mask ? "mask" : "gaming", mask_id: mask || null, automatik: auto, freigabe: ask, min_score: minScore, whisper, auto_render: false,
          analysis_track: path !== video ? "auto" : tracks.length > 1 ? trackValue(analysisTrack) : null,
          render_track: path !== video ? "auto" : tracks.length > 1 ? trackValue(renderTrack) : null,
        })]);
      }
      clearSessionState("newjob:");
      onCreated(made.map(([, job]) => job));
    } catch (e) {
      const done = made.map(([path]) => path); // schon gestartete nicht noch einmal anlegen
      setItems((list) => list.filter((i) => !done.includes(i.path)));
      setError(done.length ? `${done.length} von ${paths.length} Videos gestartet. ${e.message}` : e.message);
    } finally {
      setBusy(false);
    }
  };

  const list = (
    items.length === 1 ? <VideoPreview {...shown(items[0])} over={dragOver} onRemove={() => remove(items[0])} />
      : <div className="vp-list">{items.map((i) => <VideoPreview key={i.id} {...shown(i)} compact onRemove={() => remove(i)} />)}</div>
  );

  return (
    <div className="new-job">
        <div className="segmented wide">
          <button className={!["twitch", "youtube"].includes(source) ? "active" : ""} onClick={() => setSource("upload")}><UploadCloud size={15} />Hochladen</button>
          <button className={source === "twitch" ? "active" : ""} onClick={() => setSource("twitch")}><Radio size={15} />Von Twitch</button>
          <button className={source === "youtube" ? "active" : ""} onClick={() => setSource("youtube")}><Link2 size={15} />YouTube-Link</button>
        </div>
        {source === "twitch" ? (
          <TwitchImport onDone={(path) => submit([path])} />
        ) : source === "youtube" ? (
          <><YouTubeDownload onDone={addPath} />{items.length > 0 && list}</>
        ) : (
          <>
            <input ref={fileInput} type="file" accept="video/*,.mkv,.flv,.ts,.m4v,.avi" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            {items.length > 0 ? (
              <>
                {list}
                <button type="button" className={`vp-more ${dragOver ? "over" : ""}`} onClick={() => fileInput.current?.click()}><Plus size={15} />{dragOver ? "Jetzt loslassen" : "Weitere Videos hinzufügen"}</button>
              </>
            ) : (
              <button type="button" className={`dropzone ${dragOver ? "over" : ""}`} onClick={() => fileInput.current?.click()}>
                <span className="drop-icon"><UploadCloud size={26} /></span>
                <strong>{dragOver ? "Jetzt loslassen" : "Videos hierher ziehen oder klicken"}</strong>
                <span className="muted small">Eins oder mehrere auf einmal. Sie bleiben auf deinem PC.</span>
              </button>
            )}
          </>
        )}
        <MinScore value={minScore} onChange={setMinScore} />
        <div className="form-grid">
          {masks.length > 0 && (
            <label className="field"><span>Layout</span>
              <select value={mask} onChange={(e) => pickMask(e.target.value)}>
                {masks.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                <option value="">Ohne Vorlage, Facecam automatisch suchen</option>
              </select>
            </label>
          )}
          <label className="field"><span>Spracherkennung</span>
            <select value={whisper} onChange={(e) => setWhisper(e.target.value)}>
              {config.whisper_models.map((m) => <option key={m} value={m}>{WHISPER[m] || m}</option>)}
            </select>
          </label>
          {tracks.length > 1 && <>
            <label className="field"><span>Tonspur zum Zuhören</span>
              <select value={analysisTrack} onChange={(e) => setAnalysisTrack(e.target.value)}>
                <option value="auto">Automatisch erkennen</option>
                {tracks.map((t) => <option key={t.track} value={t.track}>Spur {t.track + 1}{t.title ? ` – ${t.title}` : ""}</option>)}
                <option value="standard">Standardspur (Spur 1)</option>
              </select>
            </label>
            <label className="field"><span>Ton im fertigen Video</span>
              <select value={renderTrack} onChange={(e) => setRenderTrack(e.target.value)}>
                <option value="auto">Automatisch erkennen</option>
                {tracks.map((t) => <option key={t.track} value={t.track}>Spur {t.track + 1}{t.title ? ` – ${t.title}` : ""}</option>)}
                <option value="mix">Alle Spuren mischen</option>
              </select>
            </label>
          </>}
        </div>
        <div className="auto-mode">
          <Toggle label="Auto-Modus" checked={auto} onChange={pickAuto} />
          <span className="muted small">{auto ? "Cadence schneidet, setzt Caption, Untertitel und Zooms und rendert die Shorts fertig."
            : "Aus: Cadence sucht die Stellen, den Rest machst du im Clip-Studio."}</span>
          {auto && <Toggle label="Vor dem Schneiden fragen, welche Stellen passen" checked={ask} onChange={pickAsk} />}
        </div>
        <button className="btn primary lg block" disabled={!ready.length || pending || busy} onClick={() => submit()}>
          <Rocket size={18} />{busy ? "Starte …" : pending ? "Wird übernommen …" : ready.length > 1 ? `${ready.length} Videos starten` : auto && !ask ? "Fertige Shorts erstellen" : "Beste Stellen finden"}
        </button>
        {error && <div className="banner error">{error}</div>}
        <p className="muted small">Die Stellen sucht {config.ki} mit deinem Abo. <a className="link inline" href="#/einstellungen?bereich=ki">Ändern</a></p>
    </div>
  );
}
