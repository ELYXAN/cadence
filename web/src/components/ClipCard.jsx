import { useState } from "react";
import { CalendarPlus, Check, Clapperboard, Download, ImagePlus, Pencil, RotateCcw, TriangleAlert, Undo2, X } from "lucide-react";
import { clipDownload, fileUrl } from "../api.js";
import { Menu } from "./Panel.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { EnergyMeter, PlatformIcon } from "./Status.jsx";

// Karte im Raster: Bild, Titel, ein nächster Schritt. Klick aufs Bild spielt den fertigen Short ab oder öffnet das Clip-Studio.
export default function ClipCard({ job, clip, posts = [], locked, onOpen, onPublish, onStatus }) {
  const [playing, setPlaying] = useState(false);
  const [noImage, setNoImage] = useState(false);
  const approved = clip.status === "freigegeben", rejected = clip.status === "verworfen", ready = clip.datei && !clip.veraendert;
  const notes = clip.kontrolle?.rendered_at === clip.rendered_at ? clip.kontrolle?.punkte || [] : [];
  const open = (clip.broll || []).filter((b) => b.platzhalter && !b.file).length; // Bildplätze der KI ohne Bild
  const active = posts.filter((p) => p.status !== "abgebrochen");
  const resetTo = clip.datei ? "gerendert" : "vorgeschlagen";
  const src = `${thumbUrl(job.id, clip.id)}&v=${clip.rendered_at || `h${Math.round(clip.start)}`}`;

  return (
    <article className={`clip-card ${approved ? "approved" : ""} ${rejected ? "rejected" : ""}`}>
      <div className="clip-media">
        {playing ? (
          <video key={`${clip.datei}-${clip.rendered_at || ""}`} src={fileUrl(job.id, clip.datei, `?v=${clip.rendered_at || 0}`)} controls autoPlay playsInline />
        ) : (
          <button className={`poster ${clip.datei ? "" : "raw"}`} onClick={() => (clip.datei ? setPlaying(true) : onOpen())} aria-label={clip.datei ? "Abspielen" : "Im Clip-Studio öffnen"}>
            {noImage ? <Clapperboard size={24} /> : <img src={src} alt="" loading="lazy" onError={() => setNoImage(true)} />}
            {clip.datei && <span className="play-btn"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z" /></svg></span>}
          </button>
        )}
        {!playing && <>
          <span className="clip-marks"><span className="clip-score" title={["Wertung der KI von 0 bis 100", clip.reason].filter(Boolean).join("\n\n")}>{clip.score ?? "–"}</span><EnergyMeter value={clip.energie} /></span>
          <span className="clip-duration">{Math.round(clip.end - clip.start)} s</span>
          {approved && <span className="clip-ok"><Check size={13} />Freigegeben</span>}
        </>}
      </div>
      <button className="clip-title" onClick={() => onOpen()}>{clip.title}</button>
      {!approved && !rejected && open > 0 && <button className="clip-note small" title="Im Clip-Studio ein Bild einfügen. Ohne Bild bleibt die Stelle im Video, wie sie ist." onClick={() => onOpen()}><ImagePlus size={12} />{open === 1 ? "1 Bildplatz frei" : `${open} Bildplätze frei`}</button>}
      {ready && !approved && notes.length > 0 && <span className="clip-note warn-text small" title={notes.map((p) => p.problem).join("\n")}><TriangleAlert size={12} />{notes.length === 1 ? "1 Hinweis der KI" : `${notes.length} Hinweise der KI`}</span>}
      <div className="clip-actions">
        {rejected ? <button className="btn sm grow" onClick={() => onStatus(resetTo, "Clip wiederhergestellt")}><Undo2 size={14} />Wiederherstellen</button>
          : approved && active.length > 0 ? <a className="clip-platforms grow" href="#/plan" title="Eingeplant, zur Planung">{active.map((p) => <PlatformIcon key={p.id} platform={p.platform} size={20} />)}</a>
            : approved ? <button className="btn primary sm grow" onClick={onPublish}><CalendarPlus size={14} />Einplanen</button>
              : ready ? <button className="btn approve sm grow" onClick={() => onStatus("freigegeben", "Clip freigegeben")}><Check size={14} />Freigeben</button>
                : <button className="btn sm grow" onClick={() => onOpen()}><Pencil size={14} />Bearbeiten</button>}
        {!rejected && !approved && <button className="icon-btn" disabled={locked} title="Verwerfen" onClick={() => onStatus("verworfen", "Clip verworfen")}><X size={15} /></button>}
        {ready && !rejected && <a className="icon-btn" title="Short herunterladen" href={clipDownload(job.id, clip.id)}><Download size={15} /></a>}
        {ready && !rejected && !approved && <button className="icon-btn" title="Bearbeiten" onClick={() => onOpen()}><Pencil size={15} /></button>}
        {approved && <Menu items={[
          { label: "Bearbeiten", icon: Pencil, onClick: () => onOpen() },
          active.length > 0 && { label: "Weitere Plattform einplanen", icon: CalendarPlus, onClick: onPublish },
          { label: "Freigabe zurücknehmen", icon: RotateCcw, onClick: () => onStatus(resetTo, "Freigabe zurückgenommen") },
        ]} />}
      </div>
    </article>
  );
}
