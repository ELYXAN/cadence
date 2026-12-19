import { useCallback, useEffect, useState } from "react";
import { Clapperboard, Film, Loader2, Pencil, RefreshCw, Scissors, X, ZoomIn } from "lucide-react";
import { api, fileUrl } from "../api.js";
import { toast } from "../toast.js";

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Storyboard eines Clips: so wird der Short geschnitten – bevor gerendert wird.
 * Bilder kommen vom Backend (echtes Hochformat), Hook und Untertitel legt diese Ansicht darüber,
 * damit Textänderungen sofort sichtbar sind (ohne neues Storyboard).
 */
export default function Storyboard({ job, clip, locked, onClose, onSaved, onRender, onEdit, onReject }) {
  const [sb, setSb] = useState(null);
  const [error, setError] = useState(null);
  const [hook, setHook] = useState(clip.hook_text || "");

  const load = useCallback(async () => {
    setSb(null);
    setError(null);
    try {
      setSb(await api.storyboard(job.id, clip.id));
    } catch (e) {
      setError(e.message);
    }
  }, [job.id, clip.id]);
  // neu laden, wenn sich der Schnitt ändert (Zeiten, Teaser) – Hook-Text braucht kein neues Storyboard
  useEffect(() => { load(); }, [load, clip.start, clip.end, clip.teaser_aus]);
  useEffect(() => setHook(clip.hook_text || ""), [clip.hook_text]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async (patch, ok) => {
    try {
      await api.updateClip(job.id, clip.id, patch);
      if (ok) toast(ok);
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const zoom = 1 + (sb?.cut?.zoom_staerke || 8) / 100;
  const total = sb?.duration || 1;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer sb-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div className="drawer-title">
            <Clapperboard size={17} className="muted" />
            <div className="ellipsis">
              <strong>Storyboard</strong> <span className="muted">· {clip.title}</span>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Schließen (Esc)"><X size={16} /></button>
        </div>

        <div className="sb-body">
          {error && <div className="banner error">{error} <button className="btn sm push" onClick={load}>Erneut versuchen</button></div>}
          {!sb && !error && (
            <div className="sb-loading"><Loader2 size={18} className="spin" />Storyboard wird erstellt – Standbilder im Hochformat (ca. 5–10 s, ohne KI)</div>
          )}
          {sb && (
            <>
              <div className="sb-facts">
                <span><strong>~{Math.round(sb.duration)} s</strong> Länge</span>
                <span><strong>{sb.shots.length}</strong> Einstellungen</span>
                <span><Scissors size={13} /><strong>{sb.cuts}</strong> Jump-Cuts</span>
                <span><ZoomIn size={13} /><strong>{sb.zooms}</strong> Zooms</span>
                {sb.teaser && <span className="chip-soft">mit Teaser (Cold Open)</span>}
                <span className="muted small push">Schnitt/Tempo: {sb.cut.jumpcuts}{sb.cut.zoom_alle ? `, Zoom alle ${sb.cut.zoom_alle} s` : ", keine Zooms"} – aus dem Stil des Jobs</span>
              </div>

              {/* Zeitleiste */}
              <div className="sb-timeline" title="Zeitleiste des fertigen Shorts">
                {hook && sb.hook.until > 0 && <div className="sb-hookbar" style={{ width: `${(sb.hook.until / total) * 100}%` }}>Hook-Text</div>}
                <div className="sb-track">
                  {sb.shots.map((s, i) => (
                    <div key={i} className={`sb-seg ${s.src} ${s.zoomed ? "zoomed" : ""} ${s.cut_before ? "cut" : ""}`}
                      style={{ width: `${((s.out_end - s.out_start) / total) * 100}%` }}
                      title={`${fmt(s.out_start)}–${fmt(s.out_end)}${s.zoomed ? " · Zoom" : ""}${s.cut_before ? " · nach Jump-Cut" : ""}`} />
                  ))}
                </div>
                <div className="sb-scale"><span>0:00</span><span>{fmt(total)}</span></div>
              </div>

              {/* Einstellungen */}
              <div className="sb-shots">
                {(sb.cards || sb.shots).map((s, i) => (
                  <div key={i} className={`sb-shot ${s.continued ? "continued" : ""}`}>
                    <div className="sb-frame">
                      {s.frame ? <img src={fileUrl(job.id, s.frame)} alt="" style={s.zoomed ? { transform: `scale(${zoom})` } : undefined} /> : <div className="sb-noframe" />}
                      {hook && s.out_start < sb.hook.until && <span className="sb-hook">{hook.toUpperCase()}</span>}
                      {s.text && <span className="sb-sub">{s.text.split(/\s+/).slice(0, 3).join(" ")}</span>}
                      <span className="sb-time">{fmt(s.out_start)}</span>
                      {s.src === "teaser" && <span className="sb-tag">Teaser</span>}
                      {s.zoomed && <span className="sb-tag zoom"><ZoomIn size={10} />{Math.round((zoom - 1) * 100)} %</span>}
                    </div>
                    <div className="sb-caption">
                      {s.cut_before && <span className="sb-cut"><Scissors size={11} />Schnitt</span>}
                      {s.continued && <span className="sb-cont">… gleiche Einstellung</span>}
                      <span className="muted small">{s.text || "–"}</span>
                    </div>
                  </div>
                ))}
              </div>

              {sb.removed.length > 0 && (
                <div className="muted small sb-removed">
                  Entfernte Pausen: {sb.removed.map((r) => `${(r.end - r.start).toFixed(1).replace(".", ",")} s`).join(" · ")} – nur echte Stille, keine Wörter.
                </div>
              )}
            </>
          )}
        </div>

        <div className="drawer-foot sb-foot">
          <label className="field sb-hookfield">
            <span>Hook-Text</span>
            <input value={hook} placeholder="kein Hook-Text" onChange={(e) => setHook(e.target.value)}
              onBlur={() => hook !== (clip.hook_text || "") && save({ hook_text: hook }, "Hook-Text gespeichert")} />
          </label>
          <label className="switch-row compact">
            <input type="checkbox" className="switch" checked={!clip.teaser_aus} disabled={!clip.teaser}
              onChange={(e) => save({ teaser_aus: !e.target.checked })} />
            <span className="small">Teaser</span>
          </label>
          <div className="push sb-actions">
            <button className="btn ghost danger" onClick={onReject} disabled={locked}><X size={15} />Verwerfen</button>
            <button className="btn" onClick={onEdit}><Pencil size={15} />Zeiten & Texte</button>
            <button className="btn primary" onClick={onRender} disabled={locked}>
              {clip.datei ? <RefreshCw size={15} /> : <Film size={15} />}{clip.datei ? "Passt – neu rendern" : "Passt – rendern"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
