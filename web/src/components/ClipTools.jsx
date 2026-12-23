import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, Play, Search, SpellCheck, Sparkles, Undo2, X } from "lucide-react";
import { api, sourceUrl } from "../api.js";
import { toast } from "../toast.js";

// Werkzeuge im Clip-Studio: Einstieg (Schritt „Zuschnitt“) und Untertitel-Korrekturen (Schritt
// „Untertitel“, KI-Prüfung startet dort automatisch). Grundlage sind die Vorschau-Daten (cadence/preview.py).

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Einstieg: ein Satz vorneweg. (Der Text im Bild ist die Caption, siehe CaptionStep.jsx.) */
export function HookControls({ job, clip, data, locked, save }) {
  const [picking, setPicking] = useState(false);
  const teaserActive = data?.pieces?.[0]?.src === "teaser";
  const teaserText = (data?.words || []).filter((w) => w.teaser).map((w) => w.word.trim()).join(" ");
  const teaserDur = teaserActive ? data.pieces[0].end - data.pieces[0].start : 0;
  return (
    <>
      <div className="field"><span>Einstieg <em>– ein Satz vorneweg, weich übergeblendet</em></span>
        <div className="studio-box">
          {teaserActive ? (
            <span className="small">„{teaserText || "…"}“ <span className="muted">({teaserDur.toFixed(1).replace(".", ",")} s vorneweg)</span></span>
          ) : (
            <span className="muted small">Kein Einstieg – der Clip startet direkt.</span>
          )}
          <div className="mg-row">
            <button className="btn sm" onClick={() => setPicking(true)} disabled={locked}><Search size={13} />Stelle wählen</button>
            {teaserActive && <button className="btn ghost sm" onClick={() => save({ teaser_aus: true, teaser_manuell: false }, "Einstieg entfernt")}><X size={13} />Entfernen</button>}
            {!teaserActive && clip.teaser && !clip.teaser_aus && (
              <button className="btn ghost sm" title="Vorschlag der KI übernehmen" onClick={() => save({ teaser_aus: false, teaser_manuell: true }, "KI-Vorschlag übernommen")}><Sparkles size={13} />KI-Vorschlag</button>
            )}
          </div>
        </div>
      </div>
      {picking && (
        <HookPicker job={job} clip={clip} onClose={() => setPicking(false)}
          onPick={(seg) => { save({ teaser: { start: seg.start, end: seg.end }, teaser_aus: false, teaser_manuell: true }, "Einstieg gesetzt"); setPicking(false); }} />
      )}
    </>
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

// ---------------------------------------------------------------- Untertitel-Korrekturen

/** Erkennungsfehler im Transkript (KI-geprüft oder von Hand): einzeln rückgängig, eigene ergänzbar.
 *  autoCheck: beim Öffnen automatisch von der KI prüfen lassen, wenn der Clip noch nicht geprüft ist. */
export function CorrectionPanel({ job, clip, locked, onChanged, autoCheck = false }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [falsch, setFalsch] = useState("");
  const [richtig, setRichtig] = useState("");
  const started = useRef(false);
  useEffect(() => {
    api.corrections(job.id, clip.id).then(setData).catch(() => setData({ geprueft: false, items: [] }));
  }, [job.id, clip.id, clip.start, clip.end]);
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
  useEffect(() => {
    if (autoCheck && data && !data.geprueft && !busy && !locked && !started.current) {
      started.current = true;
      run(() => api.checkCorrections(job.id, clip.id), "Untertitel von der KI geprüft");
    }
  }, [autoCheck, data, locked]); // eslint-disable-line react-hooks/exhaustive-deps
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
