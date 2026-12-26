import { useEffect, useState } from "react";
import { Download, Link2, Loader2 } from "lucide-react";
import { api } from "../api.js";
import { forget, isLoading, startDownload, useDownloads } from "../downloads.js";
import { useSessionState } from "../persist.js";
import DownloadState from "./DownloadState.jsx";

const fmtDur = (s) => {
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

/** YouTube-Link einfügen → Vorschau → Download in den Upload-Ordner → Video wird ausgewählt (downloads.js, läuft ohne diese Seite weiter). */
export default function YouTubeDownload() {
  const [url, setUrl] = useSessionState("newjob:yt-url", "");
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [quality, setQuality] = useSessionState("newjob:yt-quality", "1440");
  const [rights, setRights] = useSessionState("newjob:yt-rights", false);
  const dl = useDownloads().items.find((d) => d.art === "youtube");
  const running = isLoading(dl);

  // Vorschau laden, sobald ein Link eingefügt wurde
  useEffect(() => {
    setInfo(null);
    setError(null);
    if (!/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url.trim())) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        setInfo(await api.ytInfo(url.trim()));
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [url]);

  const start = async () => {
    setError(null);
    try {
      await startDownload("youtube", url.trim(), quality, rights);
    } catch (e) {
      setError(e.message);
    }
  };

  if (running) return <div className="yt-download"><DownloadState dl={dl} hint="Du kannst woanders weiterarbeiten." /></div>;
  const failed = dl?.status === "fehler" ? dl.error : null;

  return (
    <div className="yt-download">
      <div className="yt-input">
        <Link2 size={16} />
        <input placeholder="YouTube-Link einfügen, z. B. https://youtu.be/…" value={url}
          onChange={(e) => { setUrl(e.target.value); forget("youtube"); }} />
        {loading && <Loader2 size={16} className="spin" />}
      </div>
      {(error || failed) && <div className="banner error">{error || failed}</div>}
      {info && (
        <div className="yt-preview">
          {info.thumbnail && <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" />}
          <div className="yt-meta">
            <strong>{info.title}</strong>
            <span className="muted small">{info.channel} · {fmtDur(info.duration)}{info.max_height ? ` · bis ${info.max_height}p` : ""}</span>
            <label className="field compact"><span>Qualität</span>
              <select value={quality} onChange={(e) => setQuality(e.target.value)}>
                <option value="1080">1080p (schneller)</option>
                <option value="1440">1440p (empfohlen für Gaming mit Facecam)</option>
                <option value="best">Beste verfügbare</option>
              </select></label>
            <label className="switch-row compact">
              <input type="checkbox" className="switch" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              <span><strong>Ich habe die Rechte an diesem Video</strong><span className="muted small block">Eigenes Video oder Erlaubnis des Rechteinhabers</span></span>
            </label>
            {dl?.status === "fertig" ? <span className="muted small">Heruntergeladen und ausgewählt</span> : (
              <button className="btn primary sm" disabled={!rights} onClick={start}><Download size={15} />Herunterladen</button>
            )}
          </div>
        </div>
      )}
      {!info && !error && (
        <p className="muted small">Das Video wird in den Upload-Ordner von Cadence (data\uploads) geladen und danach automatisch ausgewählt.</p>
      )}
    </div>
  );
}
