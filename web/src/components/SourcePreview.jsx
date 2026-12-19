import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { formatTime, sourceUrl } from "../api.js";

// Spielt den Ausschnitt im Originalvideo ab – praktisch, um Start/Ende vor dem Rendern zu prüfen.
export default function SourcePreview({ job, clip, onClose }) {
  const ref = useRef(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onLoaded = () => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = clip.start;
    v.play().catch(() => {});
  };

  const onTime = () => {
    const v = ref.current;
    if (v && v.currentTime >= clip.end) v.pause();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong>{clip.title}</strong>
            <div className="muted small">
              Original {formatTime(clip.start)} – {formatTime(clip.end)} ({Math.round(clip.end - clip.start)} s)
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <video ref={ref} src={sourceUrl(job.id)} controls onLoadedMetadata={onLoaded} onTimeUpdate={onTime} className="source-video" />
        <div className="muted small">Das Abspielen stoppt am Clip-Ende. Startet nichts, kann dein Browser das Format des Originals evtl. nicht abspielen.</div>
      </div>
    </div>
  );
}
