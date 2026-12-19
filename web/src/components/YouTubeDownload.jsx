import { useEffect, useRef, useState } from "react";
import { Download, Link2, Loader2 } from "lucide-react";
import { api } from "../api.js";
import { useSessionState } from "../persist.js";

const fmtDur = (s) => {
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

/** YouTube-Link einfügen → Vorschau → Download in den Upload-Ordner → Video wird ausgewählt. */
export default function YouTubeDownload({ onDone }) {
  const [url, setUrl] = useSessionState("newjob:yt-url", "");
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [quality, setQuality] = useSessionState("newjob:yt-quality", "1440");
  const [rights, setRights] = useSessionState("newjob:yt-rights", false);
  const [dl, setDl] = useSessionState("newjob:yt-dl", null);
  const timer = useRef(null);

  useEffect(() => () => clearInterval(timer.current), []);
  // nach Rückkehr auf die Seite: laufenden Download weiter verfolgen
  useEffect(() => {
    if (dl && !["fertig", "fehler"].includes(dl.status)) poll(dl.id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function poll(id) {
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      try {
        const s = await api.ytStatus(id);
        setDl(s);
        if (s.status === "fertig") {
          clearInterval(timer.current);
          onDone(s.path);
        } else if (s.status === "fehler") {
          clearInterval(timer.current);
          setError(s.error);
        }
      } catch (e) {
        clearInterval(timer.current);
        setDl(null);  // Server neu gestartet – Download-Stand ist weg
        setError(e.message);
      }
    }, 1000);
  }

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
      const d = await api.ytDownload(url.trim(), quality, rights);
      setDl(d);
      poll(d.id);
    } catch (e) {
      setError(e.message);
    }
  };

  const running = dl && !["fertig", "fehler"].includes(dl.status);

  return (
    <div className="yt-download">
      <div className="yt-input">
        <Link2 size={16} />
        <input placeholder="YouTube-Link einfügen, z. B. https://youtu.be/…" value={url}
          onChange={(e) => { setUrl(e.target.value); setDl(null); }} disabled={running} />
        {loading && <Loader2 size={16} className="spin" />}
      </div>
      {error && <div className="banner error">{error}</div>}
      {info && (
        <div className="yt-preview">
          {info.thumbnail && <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" />}
          <div className="yt-meta">
            <strong>{info.title}</strong>
            <span className="muted small">{info.channel} · {fmtDur(info.duration)}{info.max_height ? ` · bis ${info.max_height}p` : ""}</span>
            <label className="field compact"><span>Qualität</span>
              <select value={quality} onChange={(e) => setQuality(e.target.value)} disabled={running}>
                <option value="1080">1080p (schneller)</option>
                <option value="1440">1440p (empfohlen für Gaming mit Facecam)</option>
                <option value="best">Beste verfügbare</option>
              </select></label>
            <label className="switch-row compact">
              <input type="checkbox" className="switch" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={running} />
              <span><strong>Ich habe die Rechte an diesem Video</strong><span className="muted small block">Eigenes Video oder Erlaubnis des Rechteinhabers</span></span>
            </label>
            {dl ? (
              <div className="upload-state">
                <div className="progress"><div className="bar" style={{ width: `${Math.round((dl.progress || 0) * 100)}%` }} /></div>
                <div className="muted small">
                  {dl.status === "fertig" ? "Heruntergeladen und ausgewählt"
                    : dl.status === "zusammenführen" ? "Bild und Ton werden zusammengeführt …"
                    : dl.status === "fehler" ? "Fehlgeschlagen"
                    : `${Math.round((dl.progress || 0) * 100)} %${dl.speed ? ` · ${(dl.speed / 1e6).toFixed(1)} MB/s` : ""}${dl.eta ? ` · noch ${fmtDur(dl.eta)}` : ""}`}
                </div>
              </div>
            ) : (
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
