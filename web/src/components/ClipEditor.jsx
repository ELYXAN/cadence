import { useEffect, useRef, useState } from "react";
import { Check, Download, Eye, Film, Minus, Plus, RefreshCw, RotateCcw, Send, Undo2, X, Zap } from "lucide-react";
import { api, fileUrl, formatTime, parseTime } from "../api.js";
import { ClipBadge, EnergyMeter, PlatformIcon, PostBadge } from "./Status.jsx";

const fields = (c) => ({
  hook_text: c.hook_text || "",
  emphasis: (c.emphasis || []).join(", "),
  title: c.title || "",
  description: c.description || "",
  hashtags: (c.hashtags || []).join(" "),
  start: formatTime(c.start),
  end: formatTime(c.end),
});

// Seitenpanel zum Bearbeiten eines Clips: großer Player, Texte, Schnittpunkte, Aktionen.
export default function ClipEditor({ job, clip, locked, posts = [], onClose, onSaved, onPreview, onPublish, onRender, onStatus }) {
  const [draft, setDraft] = useState(() => fields(clip));
  const [dirty, setDirty] = useState({});
  const [saveState, setSaveState] = useState(null);
  const [error, setError] = useState(null);
  const savedTimer = useRef(null);

  // Neue Serverdaten übernehmen, ohne Felder zu überschreiben, in denen gerade getippt wird.
  useEffect(() => {
    const fresh = fields(clip);
    setDraft((d) => Object.fromEntries(Object.keys(fresh).map((k) => [k, dirty[k] ? d[k] : fresh[k]])));
  }, [clip]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(savedTimer.current);
    };
  }, [onClose]);

  const edit = (key, value) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty((d) => ({ ...d, [key]: true }));
  };

  const save = async (patch) => {
    setError(null);
    setSaveState("saving");
    try {
      await api.updateClip(job.id, clip.id, patch);
      setDirty((d) => {
        const n = { ...d };
        Object.keys(patch).forEach((k) => delete n[k]);
        return n;
      });
      setSaveState("saved");
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaveState(null), 1600);
      onSaved();
    } catch (e) {
      setSaveState(null);
      setError(e.message);
    }
  };

  const saveField = (key) => {
    if (!dirty[key]) return;
    if (key === "start" || key === "end") {
      const v = parseTime(draft[key]);
      if (Number.isNaN(v)) return setError("Zeit bitte als m:ss.s oder in Sekunden angeben.");
      return save({ [key]: v });
    }
    return save({ [key]: draft[key] });
  };

  const nudge = (key, delta) => {
    const v = Math.max(0, Math.round((clip[key] + delta) * 10) / 10);
    setDraft((d) => ({ ...d, [key]: formatTime(v) }));
    save({ [key]: v });
  };

  const approved = clip.status === "freigegeben";
  const rejected = clip.status === "verworfen";
  const resetTo = clip.datei ? "gerendert" : "vorgeschlagen";
  const activePosts = posts.filter((p) => p.status !== "abgebrochen");

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-head">
          <div className="drawer-title">
            <ClipBadge status={clip.status} />
            <span className="muted small">Clip {clip.id} · Score {clip.score}</span>
            <EnergyMeter ton={clip.ton} />
          </div>
          <span className={`save-state ${saveState || ""}`}>{saveState === "saving" ? "Speichert …" : saveState === "saved" ? <><Check size={13} /> Gespeichert</> : ""}</span>
          <button className="icon-btn" onClick={onClose} title="Schließen (Esc)"><X size={16} /></button>
        </header>

        <div className="drawer-body">
          <div className="drawer-media">
            {clip.datei ? (
              <video key={`${clip.datei}-${clip.rendered_at || ""}`} src={fileUrl(job.id, clip.datei, `?v=${clip.rendered_at || 0}`)} controls playsInline preload="metadata" />
            ) : (
              <div className="clip-placeholder static">Noch nicht gerendert</div>
            )}
            <div className="media-actions">
              <button className="btn sm" onClick={onPreview}><Eye size={15} />Im Original</button>
              {clip.datei && <a className="btn sm" href={fileUrl(job.id, clip.datei, "?download=true")}><Download size={15} />Download</a>}
            </div>
          </div>

          <div className="drawer-fields">
            <label className="field">
              <span>Titel</span>
              <input className="title-field" value={draft.title} onChange={(e) => edit("title", e.target.value)} onBlur={() => saveField("title")} />
            </label>

            {(clip.hook || clip.reason) && (
              <div className="ai-note">
                {clip.hook && <div className="hook">„{clip.hook}“</div>}
                {clip.reason && <div className="reason">{clip.reason}</div>}
              </div>
            )}

            <div className="retention-box">
              <div className="retention-head"><Zap size={14} /><strong>Hook & Betonung</strong><span className="muted small">Änderungen → neu rendern</span></div>
              <label className="field"><span>Hook-Text (erste Sekunden, max. 6 Wörter)</span>
                <input value={draft.hook_text} onChange={(e) => edit("hook_text", e.target.value)} onBlur={() => saveField("hook_text")} placeholder="z. B. Dieser Fang rettet ALLES" /></label>
              <label className="field"><span>Schlüsselwörter (werden groß & farbig, mit Komma trennen)</span>
                <input value={draft.emphasis} onChange={(e) => edit("emphasis", e.target.value)} onBlur={() => saveField("emphasis")} /></label>
              {clip.teaser && (
                <label className="switch-row compact">
                  <input type="checkbox" className="switch" checked={!clip.teaser_aus} onChange={(e) => save({ teaser_aus: !e.target.checked })} />
                  <span><strong>Bait-Hook vorneweg</strong><span className="muted small block">{(clip.teaser.end - clip.teaser.start).toFixed(1)} s ab {formatTime(clip.teaser.start)} werden vorneweg gezeigt</span></span>
                </label>
              )}
              {clip.rendered_duration && <span className="muted small">Gerendert: {Math.round(clip.rendered_duration)} s{clip.cuts ? ` · ${clip.cuts} Jump-Cuts` : ""}</span>}
            </div>

            <label className="field">
              <span>Beschreibung</span>
              <textarea rows={4} value={draft.description} onChange={(e) => edit("description", e.target.value)} onBlur={() => saveField("description")} />
            </label>
            <label className="field">
              <span>Hashtags</span>
              <input value={draft.hashtags} onChange={(e) => edit("hashtags", e.target.value)} onBlur={() => saveField("hashtags")} placeholder="#tag #tag" />
            </label>

            <div className="field">
              <span>Schnitt <em className="muted">· {Math.round(clip.end - clip.start)} s{clip.veraendert ? " · geändert, bitte neu rendern" : ""}</em></span>
              <div className="time-row">
                {["start", "end"].map((k) => (
                  <div key={k} className="time-input">
                    <span className="time-label">{k === "start" ? "Start" : "Ende"}</span>
                    <button className="icon-btn sm" disabled={locked} onClick={() => nudge(k, -0.5)} title="−0,5 s"><Minus size={14} /></button>
                    <input value={draft[k]} disabled={locked} onChange={(e) => edit(k, e.target.value)} onBlur={() => saveField(k)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                    <button className="icon-btn sm" disabled={locked} onClick={() => nudge(k, 0.5)} title="+0,5 s"><Plus size={14} /></button>
                  </div>
                ))}
              </div>
            </div>

            {activePosts.length > 0 && (
              <div className="field">
                <span>Veröffentlichungen</span>
                <div className="post-chips">
                  {activePosts.map((p) => (
                    <a key={p.id} className="post-chip" href={p.url || "#/plan"} target={p.url ? "_blank" : undefined} rel="noreferrer" title={p.error || ""}>
                      <PlatformIcon platform={p.platform} size={20} />
                      <span>{new Date(p.scheduled_at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                      <PostBadge post={p} />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {error && <div className="error-text">{error}</div>}
          </div>
        </div>

        <footer className="drawer-foot">
          {!rejected && (
            <button className={`btn ${clip.veraendert || !clip.datei ? "primary" : ""}`} disabled={locked} onClick={onRender}>
              {clip.datei ? <RefreshCw size={16} /> : <Film size={16} />}{clip.datei ? "Neu rendern" : "Rendern"}
            </button>
          )}
          <span className="push" />
          {rejected ? (
            <button className="btn" onClick={() => onStatus(resetTo, "Clip wiederhergestellt")}><Undo2 size={16} />Wiederherstellen</button>
          ) : approved ? (
            <>
              <button className="btn ghost" onClick={() => onStatus(resetTo, "Freigabe zurückgenommen")}><RotateCcw size={16} />Freigabe zurücknehmen</button>
              <button className="btn primary" onClick={onPublish}><Send size={16} />Veröffentlichen</button>
            </>
          ) : (
            <>
              <button className="btn ghost" onClick={() => onStatus("verworfen", "Clip verworfen")}><X size={16} />Verwerfen</button>
              <button className="btn approve" disabled={!clip.datei || clip.veraendert} onClick={() => onStatus("freigegeben", "Clip freigegeben")}>
                <Check size={16} />Freigeben
              </button>
            </>
          )}
        </footer>
      </aside>
    </div>
  );
}
