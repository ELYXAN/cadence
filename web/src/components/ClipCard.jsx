import { useState } from "react";
import { Check, Clapperboard, Pencil, RotateCcw, Send, Undo2, X } from "lucide-react";
import { fileUrl, formatTime } from "../api.js";
import { thumbUrl } from "./Sidebar.jsx";
import { ClipBadge, EnergyMeter, PlatformIcon } from "./Status.jsx";

// Kompakte Karte im Raster: Vorschau, Kennzahlen, Schnellaktionen. Bearbeiten → Seitenpanel.
export default function ClipCard({ job, clip, posts = [], onEdit, onStoryboard, onPublish, onStatus }) {
  const [playing, setPlaying] = useState(false);
  const approved = clip.status === "freigegeben";
  const rejected = clip.status === "verworfen";
  const duration = Math.round(clip.end - clip.start);
  const activePosts = posts.filter((p) => p.status !== "abgebrochen");
  const resetTo = clip.datei ? "gerendert" : "vorgeschlagen";

  return (
    <article className={`clip-card ${approved ? "approved" : ""} ${rejected ? "rejected" : ""}`}>
      <div className="clip-media">
        {clip.datei ? (
          playing ? (
            <video
              key={`${clip.datei}-${clip.rendered_at || ""}`}
              src={fileUrl(job.id, clip.datei, `?v=${clip.rendered_at || 0}`)}
              controls
              autoPlay
              playsInline
            />
          ) : (
            <button className="poster" onClick={() => setPlaying(true)} aria-label="Abspielen">
              <img src={`${thumbUrl(job.id, clip.id)}&v=${clip.rendered_at || 0}`} alt="" loading="lazy" />
              <span className="play-btn"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z" /></svg></span>
            </button>
          )
        ) : (
          <button className="clip-placeholder" onClick={onStoryboard || onEdit}>
            <span className="clip-placeholder-inner"><Clapperboard size={22} /><strong>Storyboard ansehen</strong><span>noch nicht gerendert</span></span>
          </button>
        )}
        {!playing && (
          <>
            <span className="clip-score" title="Viral-Potenzial laut KI">{clip.score ?? "–"}</span>
            <span className="clip-duration">{duration} s</span>
            <span className="clip-status"><ClipBadge status={clip.status} /></span>
          </>
        )}
      </div>

      <div className="clip-info">
        <button className="clip-title" onClick={onEdit} title="Bearbeiten">{clip.title}</button>
        {clip.hook && <p className="clip-hook">„{clip.hook}“</p>}
        <div className="clip-meta">
          <span>{formatTime(clip.start)}</span>
          <EnergyMeter ton={clip.ton} compact />
          {clip.veraendert && <span className="warn-text">Schnitt geändert</span>}
          {activePosts.length > 0 && (
            <span className="clip-platforms">
              {activePosts.map((p) => <PlatformIcon key={p.id} platform={p.platform} size={18} />)}
            </span>
          )}
        </div>
      </div>

      <div className="clip-actions">
        {rejected ? (
          <button className="btn sm grow" onClick={() => onStatus(resetTo, "Clip wiederhergestellt")}><Undo2 size={15} />Wiederherstellen</button>
        ) : approved ? (
          <>
            <button className="btn primary sm grow" onClick={onPublish}><Send size={15} />Veröffentlichen</button>
            <button className="icon-btn" title="Freigabe zurücknehmen" onClick={() => onStatus(resetTo, "Freigabe zurückgenommen")}><RotateCcw size={15} /></button>
          </>
        ) : (
          <>
            <button
              className="btn approve sm grow"
              disabled={!clip.datei || clip.veraendert}
              title={!clip.datei ? "Erst rendern" : clip.veraendert ? "Schnitt geändert – erst neu rendern" : ""}
              onClick={() => onStatus("freigegeben", "Clip freigegeben")}
            >
              <Check size={15} />Freigeben
            </button>
            <button className="icon-btn" title="Verwerfen" onClick={() => onStatus("verworfen", "Clip verworfen")}><X size={15} /></button>
          </>
        )}
        {onStoryboard && !rejected && <button className="icon-btn" title="Storyboard – so wird geschnitten" onClick={onStoryboard}><Clapperboard size={15} /></button>}
        <button className="icon-btn" title="Bearbeiten" onClick={onEdit}><Pencil size={15} /></button>
      </div>
    </article>
  );
}
