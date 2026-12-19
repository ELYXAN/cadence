import { useEffect, useRef, useState } from "react";
import { AudioLines, ChevronDown, ChevronRight, FileVideo, HardDrive, Plus, Rocket, Settings2, UploadCloud, Link2, Zap } from "lucide-react";
import { api, formatSize, uploadFile } from "../api.js";
import FileBrowser from "./FileBrowser.jsx";
import YouTubeDownload from "./YouTubeDownload.jsx";
import { ANIMATIONS } from "./ShortsSettings.jsx";
import { MaskIcon } from "./Masks.jsx";
import { clearSessionState, useSessionState } from "../persist.js";

const LAYOUT_ICONS = {
  face: (
    <svg viewBox="0 0 36 64"><rect x="1" y="1" width="34" height="62" rx="5" /><circle cx="18" cy="26" r="7" /><path d="M6 52c2-9 22-9 24 0" /></svg>
  ),
  gaming: (
    <svg viewBox="0 0 36 64"><rect x="1" y="1" width="34" height="62" rx="5" /><line x1="1" y1="22" x2="35" y2="22" /><circle cx="18" cy="11" r="4" /><rect x="7" y="32" width="22" height="16" rx="2" /></svg>
  ),
  center: (
    <svg viewBox="0 0 36 64"><rect x="1" y="1" width="34" height="62" rx="5" /><circle cx="18" cy="30" r="6" /><path d="M8 50c2-7 18-7 20 0" /></svg>
  ),
  fit: (
    <svg viewBox="0 0 36 64"><rect x="1" y="1" width="34" height="62" rx="5" /><rect x="4" y="23" width="28" height="18" rx="1.5" /></svg>
  ),
};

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

export default function NewJob({ config, onCreated }) {
  const d = config.defaults;
  const [source, setSource] = useSessionState("newjob:source", "pc");
  const [video, setVideo] = useSessionState("newjob:video", "");
  const [layout, setLayout] = useSessionState("newjob:layout", d.layout);
  const [backend, setBackend] = useSessionState("newjob:backend", d.backend);
  const [count, setCount] = useSessionState("newjob:count", d.count);
  const [whisper, setWhisper] = useState(d.whisper);
  const [autoRender, setAutoRender] = useSessionState("newjob:autoRender", d.auto_render);
  const [advanced, setAdvanced] = useState(false);
  const [facecam, setFacecam] = useState("");
  const [upload, setUpload] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const [tracks, setTracks] = useState([]);
  const [analysisTrack, setAnalysisTrack] = useState("auto");
  const [renderTrack, setRenderTrack] = useState("auto");
  const [styles, setStyles] = useState({ styles: [] });
  const [styleId, setStyleId] = useSessionState("newjob:style", "standard");
  const [masks, setMasks] = useState([]);
  const [maskId, setMaskId] = useSessionState("newjob:mask", null);
  const [retention, setRetention] = useState({ hook_text: false, teaser: false, jumpcuts: true, progress_bar: false, motion: false, socials: false, animation: "" });
  useEffect(() => {
    api.styles().then(setStyles).catch(() => {});
    api.masks().then(setMasks).catch(() => {});
    api.accounts().then((a) => setRetention((r) => ({ ...r, ...Object.fromEntries(["hook_text", "teaser", "jumpcuts", "progress_bar", "motion"].map((k) => [k, a.settings.shorts[k]])), socials: a.settings.shorts.socials_on, hasSocials: Object.values(a.settings.shorts.socials).some((v) => v.trim()) }))).catch(() => {});
  }, []);
  const toggle = (k) => setRetention((r) => ({ ...r, [k]: !r[k] }));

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

  const submit = async () => {
    setError(null);
    let fc = null;
    if (layout === "gaming" && facecam.trim()) {
      fc = facecam.split(",").map((x) => parseFloat(x.trim()));
      if (fc.length !== 4 || fc.some((v) => Number.isNaN(v) || v < 0 || v > 1)) {
        setError("Facecam-Bereich bitte als x,y,Breite,Höhe mit Werten zwischen 0 und 1 angeben.");
        return;
      }
    }
    setBusy(true);
    try {
      const job = await api.createJob({
        video, layout, backend, count: Number(count), whisper, auto_render: autoRender, facecam: fc,
        mask_id: layout === "mask" ? maskId : null,
        analysis_track: tracks.length > 1 ? trackValue(analysisTrack) : null,
        render_track: tracks.length > 1 ? trackValue(renderTrack) : null,
        style_id: styleId,
        shorts_opts: { ...retention, hasSocials: undefined },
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
    <div className="page narrow">
      <header className="page-head">
        <h1>Neues Video</h1>
        <p className="muted">Wähle ein langes Video und den Stil. Cadence transkribiert, findet die besten Stellen und schneidet daraus Shorts.</p>
      </header>

      <Section n={1} title="Video auswählen">
        <div className="segmented wide">
          <button className={source === "pc" ? "active" : ""} onClick={() => setSource("pc")}><HardDrive size={15} />Von diesem PC</button>
          <button className={source === "upload" ? "active" : ""} onClick={() => setSource("upload")}><UploadCloud size={15} />Hochladen</button>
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

      <Section n={2} title="Layout">
        <div className="layout-grid">
          {config.layouts.map((l) => (
            <button key={l.id} className={`layout-option ${layout === l.id ? "active" : ""}`} onClick={() => setLayout(l.id)}>
              <span className="layout-icon">{LAYOUT_ICONS[l.id]}</span>
              <span className="layout-label">{l.label}</span>
              <span className="muted small">{l.hint}</span>
            </button>
          ))}
          <div className="layout-group-label">Eigene Masken</div>
          {masks.map((m) => (
            <button key={m.id} className={`layout-option ${layout === "mask" && maskId === m.id ? "active" : ""}`} onClick={() => { setLayout("mask"); setMaskId(m.id); }} title={m.notiz || m.name}>
              <span className="layout-icon"><MaskIcon mask={m} /></span>
              <span className="layout-label">{m.name}</span>
              <span className="muted small">{m.layers.filter((l) => l.type === "crop").length} Ausschnitte</span>
            </button>
          ))}
          <a className="layout-option add" href="#/masken"><Plus size={18} /><span className="layout-label">Maske bauen</span><span className="muted small">im Masken-Editor</span></a>
        </div>
      </Section>

      <Section n={3} title="Einstellungen" icon={Settings2}>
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
            <span>Stil</span>
            <select value={styleId} onChange={(e) => setStyleId(e.target.value)}>
              <option value="standard">Standard{styles.defaults?.shorts ? ` (${styles.styles.find((x) => x.id === styles.defaults.shorts)?.name || ""})` : " (keiner)"}</option>
              {styles.styles.filter((x) => (x.profile || Object.keys(x.aspekte || {}).length || x.schnitt_manuell) && x.format !== "long").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="keiner">Kein Stilprofil</option>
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
        <div className="retention-box">
          <div className="retention-head"><Zap size={15} /><strong>Retention</strong><span className="muted small">damit niemand weiterwischt</span></div>
          <div className="retention-grid">
            {[
              ["motion", "Motion Graphics", "Kernaussage groß über unscharfem Bild, Zähler-Karte, Wörter umkreisen – von der KI vorgeschlagen, im Storyboard änderbar"],
              ["hook_text", "Hook-Text automatisch", "Aus: Hook-Text pro Clip im Storyboard selbst setzen"],
              ["teaser", "Einstieg automatisch", "Aus: Einstieg (Satz vorneweg) pro Clip im Storyboard selbst wählen"],
              ["jumpcuts", "Jump-Cuts", "Nur echte Sprechpausen herausschneiden"],
              ["progress_bar", "Fortschrittsbalken", "Zeigt, wie viel noch kommt"],
              ["socials", "Socials am Ende", retention.hasSocials ? "Deine Kanäle einblenden (Konten → Shorts)" : "Erst unter Konten → Shorts eintragen"],
            ].map(([k, label, hint]) => (
              <label key={k} className="switch-row compact">
                <input type="checkbox" className="switch" checked={!!retention[k]} onChange={() => toggle(k)} />
                <span><strong>{label}</strong><span className="muted small block">{hint}</span></span>
              </label>
            ))}
          </div>
          <label className="field"><span>Untertitel-Animation</span>
            <select value={retention.animation} onChange={(e) => setRetention({ ...retention, animation: e.target.value })}>
              <option value="">Standard (Konten → Shorts)</option>
              {ANIMATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
        </div>
        <label className="switch-row">
          <input type="checkbox" className="switch" checked={!autoRender} onChange={(e) => setAutoRender(!e.target.checked)} />
          <span>
            <strong>Erst Storyboard, dann rendern</strong>
            <span className="muted small block">Empfohlen: Nach den KI-Vorschlägen siehst du pro Clip, wie geschnitten wird (Einstellungen, Schnitte, Zooms, Hook) und renderst nur, was passt. Aus: alle Clips sofort rendern.</span>
          </span>
        </label>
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
            {layout === "gaming" && (
              <label className="field">
                <span>Facecam-Bereich (optional)</span>
                <input placeholder="automatisch – oder x,y,b,h z. B. 0.74,0,0.26,0.3" value={facecam} onChange={(e) => setFacecam(e.target.value)} />
              </label>
            )}
          </div>
        )}
      </Section>

      {error && <div className="banner error">{error}</div>}
      <div className="submit-bar">
        <span className="muted small">{video ? `Bereit: ${fileName}` : "Wähle zuerst ein Video aus."}</span>
        <button className="btn primary lg" disabled={!video || busy} onClick={submit}>
          <Rocket size={18} />{busy ? "Starte …" : "Cadence starten"}
        </button>
      </div>
    </div>
  );
}
