import { useEffect, useRef, useState } from "react";
import { Film, Rocket, Radio, Smartphone, UploadCloud, Link2 } from "lucide-react";
import { api, uploadFile } from "../api.js";
import VideoPreview from "./VideoPreview.jsx";
import YouTubeDownload from "./YouTubeDownload.jsx";
import { Fold, Toggle } from "./Panel.jsx";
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

function ShortsForm({ config, onCreated }) {
  const d = config.defaults;
  const [source, setSource] = useSessionState("newjob:source", "upload");
  const [video, setVideo] = useSessionState("newjob:video", "");
  const [minScore, setMinScore] = useState(() => savedMinScore(d.min_score));
  const [whisper, setWhisper] = useState(d.whisper);
  const [upload, setUpload] = useState(null);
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

  const uploading = !!upload && !upload.done;
  const doUpload = async (file) => {
    if (!file || uploading) return;
    setError(null);
    setVideo("");
    setUpload({ file, name: file.name, progress: 0 });
    try {
      const res = await uploadFile(file, (p) => setUpload((u) => ({ ...u, progress: p })));
      setUpload((u) => ({ ...u, progress: 1, done: true }));
      setVideo(res.path);
    } catch (e) {
      setUpload(null);
      setError(e.message);
    }
  };

  // Überall auf der Seite ablegen: Neben dem Feld losgelassen, würde der Browser sonst das Video öffnen und die App verlassen
  const drop = useRef(null);
  drop.current = (file) => { if (file && !uploading) { setSource("upload"); doUpload(file); } };
  useEffect(() => {
    const isFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    const over = (e) => { if (isFile(e)) { e.preventDefault(); setDragOver(true); } };
    const leave = (e) => { if (!e.relatedTarget) setDragOver(false); };
    const done = (e) => { if (isFile(e)) { e.preventDefault(); setDragOver(false); drop.current(e.dataTransfer.files[0]); } };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", done);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", done); };
  }, []);

  const submit = async (path = video) => {
    setError(null);
    setBusy(true);
    try {
      const job = await api.createJob({
        // Schritt 1: nur die besten Stellen finden. Startformat „Facecam oben, Spiel unten“; Maske, Untertitel,
        // Schnitt und Extras stellst du danach im Clip-Studio mit Live-Vorschau ein.
        video: path, layout: mask ? "mask" : "gaming", mask_id: mask || null, automatik: auto, min_score: minScore, whisper, auto_render: false,
        analysis_track: tracks.length > 1 ? trackValue(analysisTrack) : null,
        render_track: tracks.length > 1 ? trackValue(renderTrack) : null,
      });
      clearSessionState("newjob:");
      onCreated(job);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const fileName = video ? video.split(/[\\/]/).pop() : "";

  return (
    <div className="new-job">
        <div className="segmented wide">
          <button className={!["twitch", "youtube"].includes(source) ? "active" : ""} onClick={() => setSource("upload")}><UploadCloud size={15} />Hochladen</button>
          <button className={source === "twitch" ? "active" : ""} onClick={() => setSource("twitch")}><Radio size={15} />Von Twitch</button>
          <button className={source === "youtube" ? "active" : ""} onClick={() => setSource("youtube")}><Link2 size={15} />YouTube-Link</button>
        </div>
        {source === "twitch" ? (
          <TwitchImport onDone={(path) => { setVideo(path); submit(path); }} />
        ) : source === "youtube" ? (
          <YouTubeDownload onDone={setVideo} />
        ) : (
          <>
            <input ref={fileInput} type="file" accept="video/*,.mkv,.flv,.ts,.m4v,.avi" hidden onChange={(e) => { doUpload(e.target.files[0]); e.target.value = ""; }} />
            {upload || video ? (
              <VideoPreview file={upload?.file} name={upload?.name || fileName} path={video} over={dragOver} progress={uploading ? upload.progress : null} onChange={() => fileInput.current?.click()} />
            ) : (
              <button type="button" className={`dropzone ${dragOver ? "over" : ""}`} onClick={() => fileInput.current?.click()}>
                <span className="drop-icon"><UploadCloud size={26} /></span>
                <strong>{dragOver ? "Jetzt loslassen" : "Video hierher ziehen oder klicken"}</strong>
                <span className="muted small">Es bleibt auf deinem PC.</span>
              </button>
            )}
          </>
        )}
        {video && ["twitch", "youtube"].includes(source) && <VideoPreview name={fileName} path={video} />}
        <MinScore value={minScore} onChange={setMinScore} />
        {masks.length > 0 && (
          <label className="field"><span>Layout</span>
            <select value={mask} onChange={(e) => pickMask(e.target.value)}>
              {masks.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              <option value="">Ohne Vorlage, Facecam automatisch suchen</option>
            </select>
          </label>
        )}
        <div className="auto-mode">
          <Toggle label="Auto-Modus" checked={auto} onChange={pickAuto} />
          <span className="muted small">{auto ? "Cadence schneidet, setzt Caption, Untertitel, Texte und Zooms und rendert. Du siehst dir die fertigen Shorts nur noch an und gibst sie frei."
            : "Aus: Cadence sucht die Stellen, den Rest machst du im Clip-Studio."}</span>
        </div>
        <button className="btn primary lg block" disabled={!video || busy} onClick={() => submit()}>
          <Rocket size={18} />{busy ? "Starte …" : uploading ? "Video wird geladen …" : auto ? "Fertige Shorts erstellen" : "Beste Stellen finden"}
        </button>
        {error && <div className="banner error">{error}</div>}
        <Fold label="Mehr Einstellungen">
          <div className="form-grid">
            <label className="field">
              <span>Spracherkennung</span>
              <select value={whisper} onChange={(e) => setWhisper(e.target.value)}>
                {config.whisper_models.map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
          </div>
          {tracks.length > 1 && (
            <div className="form-grid">
              <label className="field">
                <span>Spur für Transkript & Analyse</span>
                <select value={analysisTrack} onChange={(e) => setAnalysisTrack(e.target.value)}>
                  <option value="auto">Automatisch erkennen</option>
                  {tracks.map((t) => <option key={t.track} value={t.track}>Spur {t.track + 1}{t.title ? ` – ${t.title}` : ""}</option>)}
                  <option value="standard">Standardspur (Spur 1)</option>
                </select>
              </label>
              <label className="field">
                <span>Ton im fertigen Video</span>
                <select value={renderTrack} onChange={(e) => setRenderTrack(e.target.value)}>
                  <option value="auto">Automatisch erkennen</option>
                  {tracks.map((t) => <option key={t.track} value={t.track}>Spur {t.track + 1}{t.title ? ` – ${t.title}` : ""}</option>)}
                  <option value="mix">Alle Spuren mischen</option>
                </select>
              </label>
            </div>
          )}
          <p className="muted small">Die Stellen sucht {config.ki} mit deinem Abo. <a className="link inline" href="#/einstellungen?bereich=ki">Ändern</a></p>
        </Fold>
    </div>
  );
}
