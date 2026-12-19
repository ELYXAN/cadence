import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Clapperboard, Film, Loader2, Pencil, Play, RefreshCw, Scissors, Search, SpellCheck, Sparkles, Undo2, X, ZoomIn } from "lucide-react";
import { api, fileUrl, sourceUrl } from "../api.js";
import { toast } from "../toast.js";
import BrollPanel, { brollRanges } from "./BrollPanel.jsx";

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Storyboard eines Clips: so wird der Short geschnitten – bevor gerendert wird.
 * Bilder kommen vom Backend (echtes Hochformat), Hook und Untertitel legt diese Ansicht darüber,
 * damit Textänderungen sofort sichtbar sind (ohne neues Storyboard).
 */
export default function Storyboard({ job, clip, locked, onClose, onSaved, onRender, onEdit, onReject }) {
  const [sb, setSb] = useState(null);
  const [error, setError] = useState(null);
  const [hook, setHook] = useState(clip.hook_text_manuell ? clip.hook_text || "" : "");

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
  useEffect(() => { load(); }, [load, clip.start, clip.end, clip.teaser_aus, clip.teaser_manuell, clip.teaser?.start, clip.teaser?.end]);
  const [picking, setPicking] = useState(false);
  const hookOn = !!sb?.hook_on;
  const effectiveHook = hookOn || clip.hook_text_manuell ? clip.hook_text || "" : "";
  useEffect(() => setHook(effectiveHook), [effectiveHook]);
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
  // Hook-Text wird gezeigt, wenn Hooks allgemein an sind oder du ihn für diesen Clip selbst gesetzt hast
  const hookShown = !!hook.trim();
  const teaserCard = sb?.cards?.find((c) => c.src === "teaser") || sb?.shots?.find((c) => c.src === "teaser");
  const teaserDur = clip.teaser ? clip.teaser.end - clip.teaser.start : 0;
  const hookUntil = !hookShown ? 0 : Math.min(Math.max(3.2, sb?.teaser ? teaserDur + 0.8 : 0), total * 0.45);
  const teaserActive = !!sb?.teaser;
  const brolls = sb ? brollRanges(clip, sb.shots) : [];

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
                {hookShown && <div className="sb-hookbar" style={{ width: `${(hookUntil / total) * 100}%` }}>Hook-Text</div>}
                {brolls.length > 0 && (
                  <div className="sb-brolllane">
                    {brolls.map((r) => (
                      <div key={r.id} className="sb-brollbar" style={{ left: `${(r.t0 / total) * 100}%`, width: `${(Math.min(r.dur, total - r.t0) / total) * 100}%` }} title={r.spiel || r.anchor}>B-Roll</div>
                    ))}
                  </div>
                )}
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
                      {hookShown && s.out_start < hookUntil && <span className="sb-hook">{hook.toUpperCase()}</span>}
                      {s.text && <span className="sb-sub">{s.text.split(/\s+/).slice(0, 3).join(" ")}</span>}
                      <span className="sb-time">{fmt(s.out_start)}</span>
                      {s.src === "teaser" && <span className="sb-tag">Teaser</span>}
                      {s.zoomed && <span className="sb-tag zoom"><ZoomIn size={10} />{Math.round((zoom - 1) * 100)} %</span>}
                      {motionTags(clip.motion, s.text).map((t) => <span key={t} className="sb-mg">{t}</span>)}
                      {brolls.some((r) => s.out_start < r.t1 && (s.out_start + (s.end - s.start)) > r.t0) && <span className="sb-broll">B-Roll</span>}
                    </div>
                    <div className="sb-caption">
                      {s.cut_before && <span className="sb-cut"><Scissors size={11} />Schnitt</span>}
                      {s.continued && <span className="sb-cont">… gleiche Einstellung</span>}
                      <span className="muted small">{s.text || "–"}</span>
                    </div>
                  </div>
                ))}
              </div>

              <CorrectionPanel job={job} clip={clip} locked={locked} onChanged={() => { onSaved(); load(); }} />
              <BrollPanel job={job} clip={clip} shots={sb.shots} total={sb.duration} locked={locked} onSaved={onSaved} />
              <MotionPanel job={job} clip={clip} locked={locked} onSaved={onSaved} />

              {sb.removed.length > 0 && (
                <div className="muted small sb-removed">
                  Entfernte Pausen: {sb.removed.map((r) => `${(r.end - r.start).toFixed(1).replace(".", ",")} s`).join(" · ")} – nur echte Stille, keine Wörter.
                </div>
              )}
            </>
          )}
        </div>

        <div className="drawer-foot sb-foot">
          <div className="sb-hookpanel">
            <div className="sb-hookrow">
              <span className="sb-hooklabel">Einstieg</span>
              {teaserActive ? (
                <span className="small ellipsis">„{teaserCard?.text || "…"}“ <span className="muted">({teaserDur.toFixed(1).replace(".", ",")} s vorneweg)</span></span>
              ) : (
                <span className="muted small">kein Hook – der Clip startet direkt</span>
              )}
              <button className="btn sm" onClick={() => setPicking(true)} disabled={locked}><Search size={13} />Stelle wählen</button>
              {teaserActive && <button className="btn ghost sm" onClick={() => save({ teaser_aus: true, teaser_manuell: false }, "Einstieg entfernt")}><X size={13} />Entfernen</button>}
              {!teaserActive && clip.teaser && !clip.teaser_aus && (
                <button className="btn ghost sm" title="Vorschlag der KI übernehmen" onClick={() => save({ teaser_aus: false, teaser_manuell: true }, "KI-Vorschlag übernommen")}><Sparkles size={13} />KI-Vorschlag</button>
              )}
            </div>
            <div className="sb-hookrow">
              <span className="sb-hooklabel">Hook-Text</span>
              <input value={hook} placeholder={clip.hook_text && !hookShown ? `KI-Vorschlag: ${clip.hook_text}` : "kein Hook-Text"} onChange={(e) => setHook(e.target.value)}
                onBlur={() => hook !== effectiveHook && save({ hook_text: hook, hook_text_manuell: !!hook.trim() }, hook.trim() ? "Hook-Text gesetzt" : "Hook-Text entfernt")} />
            </div>
          </div>
          <div className="push sb-actions">
            <button className="btn ghost danger" onClick={onReject} disabled={locked}><X size={15} />Verwerfen</button>
            <button className="btn" onClick={onEdit}><Pencil size={15} />Zeiten & Texte</button>
            <button className="btn primary" onClick={onRender} disabled={locked}>
              {clip.datei ? <RefreshCw size={15} /> : <Film size={15} />}{clip.datei ? "Passt – neu rendern" : "Passt – rendern"}
            </button>
          </div>
        </div>
      </div>
      {picking && (
        <HookPicker job={job} clip={clip} onClose={() => setPicking(false)}
          onPick={(seg) => { save({ teaser: { start: seg.start, end: seg.end }, teaser_aus: false, teaser_manuell: true }, "Einstieg gesetzt"); setPicking(false); }} />
      )}
    </div>
  );
}

/** Satz aus dem Video als Einstieg wählen (wird vor den Clip gesetzt, weiche Überblendung). */
function HookPicker({ job, clip, onClose, onPick }) {
  const [scope, setScope] = useState("clip");
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [audio] = useState(() => new Audio());
  useEffect(() => {
    const [a, b] = scope === "clip" ? [clip.start - 20, clip.end + 20] : [0, 1e9];
    setList(null);
    api.sentences(job.id, Math.max(0, a), b).then(setList).catch((e) => { toast(e.message, "bad"); setList([]); });
  }, [scope, job.id, clip.start, clip.end]);
  useEffect(() => () => audio.pause(), [audio]);
  const play = (seg) => {
    audio.src = sourceUrl(job.id);
    audio.currentTime = seg.start;
    audio.play().catch(() => {});
    const stop = () => { if (audio.currentTime >= seg.end) { audio.pause(); audio.removeEventListener("timeupdate", stop); } };
    audio.addEventListener("timeupdate", stop);
  };
  const needle = q.trim().toLowerCase();
  const shown = (list || []).filter((s) => !needle || s.text.toLowerCase().includes(needle));
  return (
    <div className="modal-backdrop" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div><strong>Einstieg wählen</strong><div className="muted small">Ein Satz, der vor den Clip gesetzt wird – ideal 1,5–6 s, für sich verständlich.</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <div className="row-between">
          <div className="segmented">
            <button className={scope === "clip" ? "active" : ""} onClick={() => setScope("clip")}>Rund um den Clip</button>
            <button className={scope === "video" ? "active" : ""} onClick={() => setScope("video")}>Ganzes Video</button>
          </div>
          <div className="search-box"><Search size={14} /><input placeholder="Text suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        <div className="sentence-list">
          {!list && <div className="sb-loading"><Loader2 size={16} className="spin" />Lade Transkript …</div>}
          {list && shown.length === 0 && <div className="empty-small">Keine Sätze gefunden.</div>}
          {shown.map((seg, i) => {
            const len = seg.end - seg.start;
            const inside = seg.start >= clip.start && seg.end <= clip.end;
            return (
              <div key={i} className={`sentence ${inside ? "inside" : ""}`}>
                <button className="icon-btn sm" title="Anhören" onClick={() => play(seg)}><Play size={12} /></button>
                <span className="sentence-time">{fmt(seg.start)}</span>
                <span className="sentence-text">{seg.text}</span>
                <span className={`sentence-len ${len > 6.5 || len < 1.2 ? "warn-text" : "muted"}`}>{len.toFixed(1).replace(".", ",")} s</span>
                <button className="btn sm" onClick={() => onPick(seg)}>Als Einstieg</button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Motion Graphics im Storyboard

const norm = (w) => w.toLowerCase().replace(/[^\wäöüß%]/g, "");
const has = (text, phrase) => {
  const t = (text || "").split(/\s+/).map(norm).join(" ");
  const p = (phrase || "").split(/\s+/).map(norm).filter(Boolean).slice(0, 3).join(" ");
  return !!p && t.includes(p);
};
function motionTags(m, text) {
  if (!m) return [];
  const tags = [];
  if (m.kernaussage && has(text, m.kernaussage)) tags.push("Kernaussage");
  if (m.zahl?.wert && has(text, m.zahl.text)) tags.push(`Zahl ${m.zahl.wert}`);
  for (const mk of m.markierungen || []) if (has(text, mk.wort)) tags.push(mk.art === "kreis" ? `◯ ${mk.wort}` : `— ${mk.wort}`);
  return tags;
}

const EMPTY_MOTION = { kernaussage: "", zahl: { text: "", wert: "", label: "" }, markierungen: [] };

function MotionPanel({ job, clip, locked, onSaved }) {
  const [m, setM] = useState(() => ({ ...EMPTY_MOTION, ...(clip.motion || {}) }));
  const [busy, setBusy] = useState(false);
  const [mark, setMark] = useState({ wort: "", art: "kreis" });
  useEffect(() => setM({ ...EMPTY_MOTION, ...(clip.motion || {}) }), [clip.motion]);
  const save = async (next, ok) => {
    try { await api.updateClip(job.id, clip.id, { motion: next }); if (ok) toast(ok); onSaved(); } catch (e) { toast(e.message, "bad"); }
  };
  const blurSave = () => JSON.stringify(m) !== JSON.stringify({ ...EMPTY_MOTION, ...(clip.motion || {}) }) && save(m, "Motion Graphics gespeichert");
  return (
    <section className="mg-panel">
      <div className="row-between">
        <h3 className="profile-h" style={{ margin: 0 }}>Motion Graphics</h3>
        <button className="btn sm" disabled={busy || locked} onClick={async () => {
          setBusy(true);
          try { await api.suggestMotion(job.id, clip.id); toast("KI-Vorschlag übernommen – bitte prüfen"); onSaved(); } catch (e) { toast(e.message, "bad"); } finally { setBusy(false); }
        }}>{busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy ? "KI denkt …" : "KI-Vorschlag"}</button>
      </div>
      <p className="muted small">Texte müssen wörtlich im Gesprochenen vorkommen – daran erkennt Cadence die Stelle. Leer = Effekt aus. Wirkt beim nächsten Rendern.</p>
      <div className="mg-grid">
        <label className="field"><span>Kernaussage <em>– groß über unscharfem Bild</em></span>
          <input value={m.kernaussage} placeholder="z. B. weißt du, wer schuld dran ist" onChange={(e) => setM({ ...m, kernaussage: e.target.value })} onBlur={blurSave} /></label>
        <div className="field"><span>Zähler-Karte <em>– Zahl zählt hoch</em></span>
          <div className="mg-row">
            <input style={{ width: 90 }} value={m.zahl.wert} placeholder="10" onChange={(e) => setM({ ...m, zahl: { ...m.zahl, wert: e.target.value } })} onBlur={blurSave} />
            <input value={m.zahl.label} placeholder="Beschriftung, z. B. JAHRE" onChange={(e) => setM({ ...m, zahl: { ...m.zahl, label: e.target.value } })} onBlur={blurSave} />
            <input value={m.zahl.text} placeholder="Stelle, z. B. jetzt nach 10 Jahren" onChange={(e) => setM({ ...m, zahl: { ...m.zahl, text: e.target.value } })} onBlur={blurSave} />
          </div>
        </div>
        <div className="field"><span>Markierungen <em>– max. 2 Wörter</em></span>
          <div className="mg-row">
            {(m.markierungen || []).map((mk, i) => (
              <span key={i} className="tag-chip on">{mk.art === "kreis" ? "◯" : "—"} {mk.wort}
                <button onClick={() => save({ ...m, markierungen: m.markierungen.filter((_, j) => j !== i) })} title="Entfernen"><X size={11} /></button></span>
            ))}
            {(m.markierungen || []).length < 2 && (
              <>
                <input style={{ width: 150 }} value={mark.wort} placeholder="Wort" onChange={(e) => setMark({ ...mark, wort: e.target.value })} />
                <select style={{ width: 150 }} value={mark.art} onChange={(e) => setMark({ ...mark, art: e.target.value })}>
                  <option value="kreis">umkreisen</option><option value="durchstreichen">durchstreichen</option>
                </select>
                <button className="btn sm" disabled={!mark.wort.trim()} onClick={() => { save({ ...m, markierungen: [...(m.markierungen || []), { wort: mark.wort.trim(), art: mark.art }] }, "Markierung hinzugefügt"); setMark({ wort: "", art: "kreis" }); }}>Hinzufügen</button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}


// ---------------------------------------------------------------- Untertitel-Korrekturen

/** Erkennungsfehler im Transkript (KI-geprüft oder von Hand): einzeln rückgängig, eigene ergänzbar. */
function CorrectionPanel({ job, clip, locked, onChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [falsch, setFalsch] = useState("");
  const [richtig, setRichtig] = useState("");
  useEffect(() => {
    api.corrections(job.id, clip.id).then(setData).catch(() => setData({ geprueft: false, items: [] }));
  }, [job.id, clip.id]);
  const run = async (fn, ok) => {
    setBusy(true);
    try {
      setData(await fn());
      if (ok) toast(ok);
      onChanged();
      return true;
    } catch (e) {
      toast(e.message, "bad");
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!data) return null;
  return (
    <section className="mg-panel">
      <div className="row-between">
        <h3 className="profile-h" style={{ margin: 0 }}><SpellCheck size={14} className="inline-ico" /> Untertitel-Korrekturen</h3>
        <button className="btn sm" disabled={busy || locked} onClick={() => run(() => api.checkCorrections(job.id, clip.id), "Untertitel geprüft")}>
          {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy ? "KI prüft …" : data.geprueft ? "Erneut prüfen" : "KI prüfen"}
        </button>
      </div>
      <p className="muted small">
        {data.geprueft ? "Die KI hat die Untertitel dieses Clips im Satzzusammenhang geprüft." : "Noch nicht geprüft."} Korrekturen gelten
        für alle Vorkommen im Clip und wirken beim nächsten Rendern.
      </p>
      {data.items.length > 0 && (
        <div className="corr-list">
          {data.items.map((i) => (
            <div key={i.id} className={`corr-item ${i.ok === false ? "off" : ""}`}>
              <span className="corr-old">{i.falsch}</span><ArrowRight size={12} className="muted" /><strong>{i.richtig}</strong>
              <span className="muted small ellipsis">{i.quelle === "hand" ? "von Hand" : i.grund}{i.ok === false ? " · nicht gefunden" : ""}</span>
              <button className="icon-btn sm push" title="Rückgängig" disabled={busy || locked} onClick={() => run(() => api.removeCorrection(job.id, clip.id, i.id), "Korrektur zurückgenommen")}><Undo2 size={13} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="mg-row">
        <input style={{ width: 180 }} placeholder="falsch, z. B. Chiserei" value={falsch} onChange={(e) => setFalsch(e.target.value)} />
        <ArrowRight size={13} className="muted" />
        <input style={{ width: 180 }} placeholder="richtig, z. B. Schießerei" value={richtig} onChange={(e) => setRichtig(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && falsch.trim() && richtig.trim() && run(() => api.addCorrection(job.id, clip.id, falsch, richtig), "Korrigiert").then((done) => done && (setFalsch(""), setRichtig("")))} />
        <button className="btn sm" disabled={busy || locked || !falsch.trim() || !richtig.trim()}
          onClick={() => run(() => api.addCorrection(job.id, clip.id, falsch, richtig), "Korrigiert").then((done) => done && (setFalsch(""), setRichtig("")))}>Korrigieren</button>
      </div>
    </section>
  );
}
