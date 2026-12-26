import { useEffect, useRef } from "react";
import { Check, Play, Scissors } from "lucide-react";
import { sourceUrl } from "../api.js";

const s1 = (v) => v.toFixed(1).replace(".", ",");
const clock = (t) => `${Math.floor(t / 60)}:${s1(t % 60).padStart(4, "0")}`;

/** Stellen, an denen nach dem Schnitt noch eine Pause stecken könnte (pausen.leftovers): anhören und bei Bedarf herausschneiden. */
export default function Restpausen({ job, items, locked, onCut }) {
  const video = useRef(null), stop = useRef(null);
  useEffect(() => () => clearInterval(stop.current), []);
  if (!items) return null;
  if (!items.length) return <p className="small muted rest-ok"><Check size={13} />Keine weiteren Pausen zu hören</p>;
  const listen = (i) => {
    const v = video.current;
    clearInterval(stop.current);
    v.currentTime = Math.max(0, i.start - 1.2);
    v.play().catch(() => {});
    stop.current = setInterval(() => { if (v.currentTime >= i.end + 1) { v.pause(); clearInterval(stop.current); } }, 50);
  };
  return (
    <div className="field"><span>Noch mögliche Pausen <em>{items.length}</em></span>
      <div className="fueller-group">
        {items.map((i) => (
          <div key={i.start} className="fueller-item">
            <button className="icon-btn sm" onClick={() => listen(i)} title="Originalton anhören"><Play size={12} /></button>
            <button className="fueller-text" disabled={locked} onClick={() => onCut(i)} title="Herausschneiden">
              <span className="ellipsis"><b>{clock(i.t)}</b><span className="muted"> · {s1(i.end - i.start)} s · {i.grund}</span></span><Scissors size={13} />
            </button>
          </div>
        ))}
      </div>
      <video ref={video} src={sourceUrl(job.id)} preload="metadata" hidden />
    </div>
  );
}
