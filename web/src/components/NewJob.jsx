import { useEffect, useRef, useState } from "react";
import { AudioLines, ChevronDown, ChevronRight, Film, FileVideo, HardDrive, Rocket, Settings2, Radio, Smartphone, UploadCloud, Link2 } from "lucide-react";
import { api, formatSize, uploadFile } from "../api.js";
import FileBrowser from "./FileBrowser.jsx";
import YouTubeDownload from "./YouTubeDownload.jsx";
import TwitchImport from "./TwitchImport.jsx";
import { clearSessionState, useSessionState } from "../persist.js";
import { LongFormIdea } from "./Projects.jsx";

function Section({ n, title, icon: Icon, children, aside }) {
  return (
    <section className="card form-section">
      <div className="form-section-head">
        <span className="step-num">{n}</span>
        <h2>{title}</h2>
        {Icon && <Icon size={16} className="muted" />}
        {aside && <span className="push">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

// „Neu erstellen“: ein Einstieg für beide Formate – Shorts aus einem langen Video oder ein Long-Form-Video aus einer Idee.
const KINDS = [
  { id: "shorts", icon: Smartphone, title: "Shorts aus einem langen Video", text: "Video von der Platte, hochladen, Twitch-Stream oder YouTube-Link. Cadence transkribiert, findet die besten Stellen und schneidet Hochformat-Clips." },
  { id: "long", icon: Film, title: "Long-Form-Video", text: "Von der Idee zum fertig geschnittenen YouTube-Video: Skript schreiben lassen, selbst aufnehmen oder die KI-Stimme sprechen lassen." },
];

export default function NewJob({ config, query, onCreated }) {
  const kind = query?.art === "long" ? "long" : "shorts";
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Neu erstellen</h1>
        <p className="muted">Was soll entstehen? Danach geht es im Clip-Studio bzw. in der Projektansicht weiter bis zur Veröffentlichung.</p>
      </header>
      <div className="kind-cards">
        {KINDS.map(({ id, icon: Icon, title, text }) => (
          <a key={id} className={`kind-card ${kind === id ? "on" : ""}`} href={`#/neu?art=${id}`}>
            <span className="kind-icon"><Icon size={20} /></span>
            <span><strong>{title}</strong><span className="muted small block">{text}</span></span>
          </a>
        ))}
      </div>
      {kind === "long" ? <LongFormIdea /> : <ShortsForm config={config} onCreated={onCreated} />}
    </div>
  );
}

function ShortsForm({ config, onCreated }) {
  const d = config.defaults;
  const [source, setSource] = useSessionState("newjob:source", "pc");
  const [video, setVideo] = useSessionState("newjob:video", "");
  const [backend, setBackend] = useSessionState("newjob:backend", d.backend);
  useEffect(() => { if (!config.backends.some((b) => b.id === backend)) setBackend(d.backend); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [count, setCount] = useSessionState("newjob:count", d.count);
  const [whisper, setWhisper] = useState(d.whisper);
  const [advanced, setAdvanced] = useState(false);
  const [upload, setUpload] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const [tracks, setTracks] = useState([]);
  const [analysisTrack, setAnalysisTrack] = useState("auto");
  const [renderTrack, setRenderTrack] = useState("auto");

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

  const doUpload = async (file) => {
    if (!file) return;
    setError(null);
    setUpload({ name: file.name, size: file.size, progress: 0 });
    try {
      const res = await uploadFile(file, (p) => setUpload((u) => ({ ...u, progress: p })));
      setUpload((u) => ({ ...u, progress: 1, done: true }));
      setVideo(res.path);
    } catch (e) {
      setUpload(null);
      setError(e.message);
    }
  };

  const submit = async (path = video) => {
    setError(null);
    setBusy(true);
    try {
      const job = await api.createJob({
        // Schritt 1: nur die besten Stellen finden. Startformat „Facecam oben, Spiel unten“; Maske, Untertitel,
        // Schnitt und Extras stellst du danach im Clip-Studio mit Live-Vorschau ein.
        video: path, layout: "gaming", backend, count: Number(count), whisper, auto_render: false,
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
    <>

      <Section n={1} title="Video auswählen">
        <div className="segmented wide">
          <button className={source === "pc" ? "active" : ""} onClick={() => setSource("pc")}><HardDrive size={15} />Von diesem PC</button>
          <button className={source === "upload" ? "active" : ""} onClick={() => setSource("upload")}><UploadCloud size={15} />Hochladen</button>
          <button className={source === "twitch" ? "active" : ""} onClick={() => setSource("twitch")}><Radio size={15} />Von Twitch</button>
          <button className={source === "youtube" ? "active" : ""} onClick={() => setSource("youtube")}><Link2 size={15} />YouTube-Link</button>
        </div>
        {source === "pc" ? (
          <>
            <FileBrowser selected={video} onSelect={setVideo} />
            <input
              className="path-input"
              placeholder="… oder Pfad einfügen, z. B. D:\Videos\folge12.mp4"
              value={video}
              onChange={(e) => setVideo(e.target.value.trim().replace(/^"(.*)"$/, "$1"))}
            />
          </>
        ) : source === "twitch" ? (
          <TwitchImport onDone={(path) => { setVideo(path); submit(path); }} />
        ) : source === "youtube" ? (
          <YouTubeDownload onDone={setVideo} />
        ) : (
          <div
            className={`dropzone ${dragOver ? "over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); doUpload(e.dataTransfer.files[0]); }}
            onClick={() => fileInput.current?.click()}
          >
            <input ref={fileInput} type="file" accept="video/*" hidden onChange={(e) => doUpload(e.target.files[0])} />
            {upload ? (
              <div className="upload-state">
                <div className="row-between"><strong className="ellipsis">{upload.name}</strong><span className="muted">{formatSize(upload.size)}</span></div>
                <div className="progress"><div className="bar" style={{ width: `${Math.round(upload.progress * 100)}%` }} /></div>
                <div className="muted small">{upload.done ? "Hochgeladen" : `${Math.round(upload.progress * 100)} %`}</div>
              </div>
            ) : (
              <>
                <span className="drop-icon"><UploadCloud size={26} /></span>
                <strong>Video hierher ziehen oder klicken</strong>
                <span className="muted small">Bei großen Dateien ist „Von diesem PC“ schneller – dann wird nichts kopiert.</span>
              </>
            )}
          </div>
        )}
        {video && (
          <div className="chosen">
            <FileVideo size={18} />
            <strong title={video} className="ellipsis">{fileName}</strong>
            {tracks.length > 0 && <span className="chip-soft"><AudioLines size={13} />{tracks.length} Tonspur{tracks.length > 1 ? "en" : ""}</span>}
          </div>
        )}
        {tracks.length > 1 && (
          <div className="track-pick">
            <p className="muted small">
              Mehrere Tonspuren gefunden (z. B. OBS: Mischung, Mikrofon, Spiel). Transkript und Tonauswertung laufen am besten auf der reinen Mikrofonspur, ins Video gehört die Mischung.
            </p>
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
          </div>
        )}
      </Section>

      <Section n={2} title="Clip-Suche" icon={Settings2}>
        <div className="form-grid">
          <label className="field">
            <span>KI für die Clip-Auswahl</span>
            <select value={backend} onChange={(e) => setBackend(e.target.value)}>
              {config.backends.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                  {b.available === false ? " – kein API-Key gesetzt" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Anzahl Clips</span>
            <div className="range">
              <input type="range" min="1" max="20" value={count} onChange={(e) => setCount(e.target.value)} />
              <strong className="range-value">{count}</strong>
            </div>
          </label>
        </div>
        <p className="muted small">Die KI sucht nur die besten Stellen (Startformat: Facecam oben, Spiel unten). Maske, Untertitel, Jump-Cuts,
          B-Roll und Extras stellst du danach im <strong>Clip-Studio</strong> ein – mit Live-Vorschau, bevor gerendert wird.</p>
        <button className="link" onClick={() => setAdvanced(!advanced)}>
          {advanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Erweitert
        </button>
        {advanced && (
          <div className="form-grid">
            <label className="field">
              <span>Whisper-Modell</span>
              <select value={whisper} onChange={(e) => setWhisper(e.target.value)}>
                {config.whisper_models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
        )}
      </Section>

      {error && <div className="banner error">{error}</div>}
      <div className="submit-bar">
        <span className="muted small">{video ? `Bereit: ${fileName}` : "Wähle zuerst ein Video aus."}</span>
        <button className="btn primary lg" disabled={!video || busy} onClick={() => submit()}>
          <Rocket size={18} />{busy ? "Starte …" : "Beste Stellen finden"}
        </button>
      </div>
    </>
  );
}
