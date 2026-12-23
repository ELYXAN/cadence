import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import Scope from "./Scope.jsx";

// Schritt „Caption & Titel“: Aufhänger-Text im Bild (ab dem ersten Frame) und Titel des Posts, beides frei änderbar,
// dazu KI-Ideen. Text gehört zum Clip (clip.hook_text), der Look zum Video oder Clip (look.caption, cadence/caption.py).

const MAX = 160;

/** Textfeld, das kurz nach dem Tippen speichert; Serverdaten überschreiben nichts, solange man tippt. */
function useAutosave(value, onSave) {
  const [text, setText] = useState(value);
  const pending = useRef(null);
  const timer = useRef(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(() => { if (pending.current === null) setText(value); }, [value]);
  const flush = async () => {
    clearTimeout(timer.current);
    const v = pending.current;
    if (v === null) return;
    await saveRef.current(v);
    if (pending.current === v) pending.current = null;
  };
  useEffect(() => () => { flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (v, now = false) => {
    setText(v);
    pending.current = v;
    clearTimeout(timer.current);
    if (now) flush();
    else timer.current = setTimeout(flush, 700);
  };
  return [text, edit, flush];
}

/** Wort n farbig markieren bzw. Markierung entfernen (*Wort*). */
function toggleWord(words, n) {
  return words.map((w, i) => ((i === n ? !w.on : w.on) ? `*${w.t}*` : w.t)).join(" ");
}
function parseWords(text) {
  let on = false;
  return text.trim().split(/\s+/).filter(Boolean).map((raw) => {
    let marked = on;
    for (const ch of raw) if (ch === "*") { on = !on; if (on) marked = true; }
    return { t: raw.replace(/\*/g, ""), on: marked };
  }).filter((w) => w.t);
}

export default function CaptionStep({ job, clip, pv, save, saveLook, reload }) {
  const cfg = pv.look.caption;
  const own = pv.scopes?.caption || [];
  const [scope, setScope] = useState(own.length ? "clip" : "video");
  const set = (patch) => saveLook(scope, "caption", patch);
  const [text, editText, flushText] = useAutosave(clip.hook_text || "", (v) => save({ hook_text: v }));
  const [title, editTitle, flushTitle] = useAutosave(clip.title || "", (v) => (v.trim() ? save({ title: v.trim() }) : undefined));
  const [y, setY] = useState(cfg.y);
  useEffect(() => setY(cfg.y), [cfg.y]);
  const [busy, setBusy] = useState(false);
  const ideas = clip.text_ideen;
  const words = parseWords(text);

  const suggest = async () => {
    setBusy(true);
    try {
      await Promise.all([flushText(), flushTitle()]);
      await api.suggestTexts(job.id, clip.id);
      await reload();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label className="switch-row compact">
        <input type="checkbox" className="switch" checked={cfg.on} onChange={(e) => set({ on: e.target.checked })} />
        <span><strong>Caption anzeigen</strong><span className="muted small block">{scope === "clip" ? "nur für diesen Clip" : "für alle Clips dieses Videos"}</span></span>
      </label>

      <label className="field"><span>Caption <em>– steht ab dem ersten Bild im Video</em></span>
        <textarea rows={3} maxLength={MAX} value={text} placeholder="z. B. Wer digital kauft, hat nichts verstanden" onChange={(e) => editText(e.target.value)} onBlur={flushText} />
      </label>
      {cfg.style === "farbig" && words.length > 0 && (
        <div className="field"><span>Farbige Wörter <em>– anklicken</em></span>
          <div className="cap-words">
            {words.map((w, i) => (
              <button key={i} className={`cap-word ${w.on ? "on" : ""}`} aria-pressed={w.on} onClick={() => editText(toggleWord(words, i), true)}>{w.t}</button>
            ))}
          </div>
        </div>
      )}
      <label className="field"><span>Titel <em>– für YouTube und TikTok, nicht im Bild</em></span>
        <input className="title-field" maxLength={100} value={title} onChange={(e) => editTitle(e.target.value)} onBlur={flushTitle} />
      </label>

      <button className="btn self-start" disabled={busy} onClick={suggest}>
        {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}{busy ? "KI schreibt …" : ideas ? "Neue Ideen holen" : "KI-Ideen für Caption und Titel"}
      </button>
      {ideas && (
        <>
          <IdeaList label="Caption-Ideen" items={ideas.captions} current={text} onPick={(v) => editText(v, true)} />
          <IdeaList label="Titel-Ideen" items={ideas.titel} current={title} onPick={(v) => editTitle(v, true)} />
        </>
      )}

      <div className="look-box">
        <strong className="small">Look der Caption</strong>
        <Scope scope={scope} setScope={setScope} own={own.length > 0}
          onReset={() => saveLook("clip", "caption", Object.fromEntries(own.map((k) => [k, null])), "Wieder wie das Video")} />
        <div className="cap-styles">
          <button className={`cap-style ${cfg.style === "farbig" ? "on" : ""}`} onClick={() => set({ style: "farbig" })}>
            <span className="cap-demo color">Farbige <b style={{ color: cfg.color1 }}>Wörter</b></span><span className="muted small">Fett mit Farbwörtern</span>
          </button>
          <button className={`cap-style ${cfg.style === "kasten" ? "on" : ""}`} onClick={() => set({ style: "kasten" })}>
            <span className="cap-demo box"><i>Weißer Kasten 😭</i></span><span className="muted small">TikTok-Look</span>
          </button>
        </div>
        <div className="look-grid">
          <div className="field"><span>Größe</span>
            <div className="segmented wide">
              {[["klein", "Klein"], ["mittel", "Mittel"], ["gross", "Groß"]].map(([v, l]) => (
                <button key={v} className={cfg.size === v ? "active" : ""} onClick={() => set({ size: v })}>{l}</button>
              ))}
            </div></div>
          <label className="field"><span>Position <em>{Math.round(y * 100)} % von oben</em></span>
            <input type="range" min="0" max="90" value={Math.round(y * 100)} onChange={(e) => setY(+e.target.value / 100)}
              onPointerUp={() => y !== cfg.y && set({ y })} onKeyUp={() => y !== cfg.y && set({ y })} /></label>
          {cfg.style === "farbig" && [["color1", "Farbe 1"], ["color2", "Farbe 2"]].map(([k, l]) => (
            <ColorField key={k} label={l} value={cfg[k]} onSave={(v) => set({ [k]: v })} />
          ))}
        </div>
        <div className="field"><span>Dauer</span>
          <div className="segmented wide">
            {[[0, "Ganzer Clip"], [3, "3 s"], [5, "5 s"], [10, "10 s"]].map(([v, l]) => (
              <button key={v} className={cfg.seconds === v ? "active" : ""} onClick={() => set({ seconds: v })}>{l}</button>
            ))}
          </div></div>
        {pv.caption?.ueber_untertiteln && <p className="small warn-text">Die Caption liegt über den Untertiteln. Verschiebe sie oder wähle eine kleinere Größe.</p>}
      </div>
    </>
  );
}

/** Farbwahl: der Browser meldet beim Ziehen jede Zwischenfarbe – gespeichert wird erst nach einer kurzen Pause. */
function ColorField({ label, value, onSave }) {
  const [v, edit] = useAutosave(value, onSave);
  return <label className="field"><span>{label}</span><input type="color" value={v} onChange={(e) => edit(e.target.value)} /></label>;
}

function IdeaList({ label, items, current, onPick }) {
  if (!items?.length) return null;
  return (
    <div className="field"><span>{label} <em>– anklicken übernimmt</em></span>
      <div className="cap-ideas">
        {items.map((t, i) => (
          <button key={i} className={`cap-idea ${t === current ? "on" : ""}`} onClick={() => onPick(t)}>
            {parseWords(t).map((w, j) => <span key={j}>{j > 0 && " "}{w.on ? <b>{w.t}</b> : w.t}</span>)}
          </button>
        ))}
      </div>
    </div>
  );
}
