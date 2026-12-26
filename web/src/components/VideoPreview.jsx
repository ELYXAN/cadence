import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clapperboard, TriangleAlert, X } from "lucide-react";
import { api, formatSize } from "../api.js";
import { frameUrl } from "./Masks.jsx";

export const formatDuration = (s) => {
  const t = Math.round(s || 0), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(t % 60).padStart(2, "0")} Std.` : `${m}:${String(t % 60).padStart(2, "0")} Min.`;
};
const quality = (h) => (h >= 2160 ? "4K" : h ? `${h}p` : null);

/** Das gewählte Video groß mit Standbild, Titel und Eckdaten. Eine abgelegte Datei zeigt der Browser sofort selbst (beim Darüberfahren läuft sie stumm);
 *  kennt er das Format nicht (MKV, FLV), kommt das Bild von Cadence, sobald die Datei übernommen ist. */
export default function VideoPreview({ file, name, path, progress, rest, waiting, error, over, compact, onRemove }) {
  const [url, setUrl] = useState(null);
  const [local, setLocal] = useState(null); // Eckdaten aus dem Browser
  const [info, setInfo] = useState(null); // Eckdaten von Cadence
  const [shown, setShown] = useState(false);
  const video = useRef(null);

  useEffect(() => {
    setLocal(null);
    setShown(false);
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => {
    let on = true;
    setInfo(null);
    if (path) api.maskSourceInfo(path).then((i) => on && setInfo(i)).catch(() => {});
    return () => { on = false; };
  }, [path]);

  const still = (d) => Math.min(d * 0.2, 300);
  const data = local || info;
  const size = file?.size || info?.size;
  const facts = [data?.duration > 0 && formatDuration(data.duration), quality(data?.h), size && formatSize(size)].filter(Boolean);
  const loading = progress != null;
  const play = (on) => {
    const v = video.current;
    if (!v || !local) return;
    if (on) v.play().catch(() => {});
    else { v.pause(); v.currentTime = still(local.duration); }
  };

  return (
    <div className={`vp ${shown ? "shown" : ""} ${over ? "over" : ""} ${compact ? "compact" : ""}`} onMouseEnter={() => play(true)} onMouseLeave={() => play(false)}>
      <div className="vp-pic">
      {!shown && <Clapperboard className="vp-empty" size={compact ? 20 : 34} strokeWidth={1.4} />}
      {url ? (
        <video ref={video} src={url} muted playsInline loop preload="metadata"
          onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth) { setLocal({ duration: v.duration, h: v.videoHeight }); v.currentTime = still(v.duration); } else setUrl(null); }}
          onSeeked={() => setShown(true)} onError={() => setUrl(null)} />
      ) : info && <img src={frameUrl(path, still(info.duration))} alt="" onLoad={() => setShown(true)} />}
      </div>
      <div className="vp-info">
        <strong title={name}>{name.replace(/\.[a-z0-9]{2,4}$/i, "")}</strong>
        <div className="vp-facts">
          {facts.map((f) => <span key={f}>{f}</span>)}
          {error ? <span className="vp-state bad"><TriangleAlert size={14} />{error}</span> : waiting ? <span className="vp-state">Wartet</span> : loading ? <span className="vp-state">Wird in Cadence kopiert, {Math.round(progress * 100)} %{rest > 1 && `, noch ${rest < 60 ? `${Math.ceil(rest)} s` : `${Math.ceil(rest / 60)} Min.`}`}</span> : path && <span className="vp-state ok"><CheckCircle2 size={14} />Bereit</span>}
        </div>
      </div>
      {onRemove && <button type="button" className="icon-btn vp-remove" title="Entfernen" onClick={onRemove}><X size={15} /></button>}
      {loading && <div className="vp-bar"><i style={{ width: `${progress * 100}%` }} /></div>}
    </div>
  );
}
