import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles, Undo2 } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import Scope, { Block, Toggle } from "./Panel.jsx";

// Bereich „Caption“: Aufhänger-Text im Bild ab dem ersten Frame, dazu KI-Ideen (auch für den Titel unter „Posten“). Text gehört zum Clip (clip.hook_text), der Look zum Video oder Clip (look.caption, cadence/caption.py).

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

export default function CaptionStep({ job, clip, pv, save, saveLook, reload, scope, setScope }) {
  const cfg = pv.look.caption;
  const own = pv.scopes?.caption || [];
  const set = (patch) => saveLook(scope, "caption", patch);
  const [text, editText, flushText] = useAutosave(clip.hook_text || "", (v) => save({ hook_text: v }));
  const words = parseWords(text);

  return (
    <>
      <Block>
        <Toggle label="Caption anzeigen" checked={cfg.on} onChange={(on) => set({ on })} />
        {cfg.on && <>
          <textarea rows={3} maxLength={MAX} value={text} aria-label="Caption" placeholder="z. B. Wer digital kauft, hat nichts verstanden" onChange={(e) => editText(e.target.value)} onBlur={flushText} />
          {cfg.style === "farbig" && words.length > 0 && (
            <div className="cap-words" title="Anklicken färbt ein Wort ein">
              {words.map((w, i) => (
                <button key={i} className={`cap-word ${w.on ? "on" : ""}`} aria-pressed={w.on} onClick={() => editText(toggleWord(words, i), true)}>{w.t}</button>
              ))}
            </div>
          )}
          <Ideas job={job} clip={clip} kind="captions" current={text} before={flushText} reload={reload} onPick={(v) => editText(v, true)} />
        </>}
      </Block>
      {cfg.on && <Block title="Aussehen" action={<Scope scope={scope} setScope={setScope} own={own.length > 0}
        onReset={() => saveLook("clip", "caption", Object.fromEntries(own.map((k) => [k, null])), "Wieder wie die anderen Clips")} />}>
        <div className="cap-styles">
          <button className={`cap-style ${cfg.style === "farbig" ? "on" : ""}`} aria-label="Farbige Wörter" onClick={() => set({ style: "farbig" })}>
            <span className="cap-demo color">Farbige <b style={{ color: cfg.color1 }}>Wörter</b></span>
          </button>
          <button className={`cap-style ${cfg.style === "kasten" ? "on" : ""}`} aria-label="Weißer Kasten" onClick={() => set({ style: "kasten" })}>
            <span className="cap-demo box"><i>Weißer Kasten</i></span>
          </button>
        </div>
        {cfg.style === "farbig" && <div className="look-grid">
          {[["color1", "Farbe 1"], ["color2", "Farbe 2"]].map(([k, l]) => <ColorField key={k} label={l} value={cfg[k]} onSave={(v) => set({ [k]: v })} />)}
        </div>}
        <button className="btn sm ghost self-start" onClick={() => set({ y: null, scale: null, size: null })} title="Im Bild ziehst du die Caption an ihrem Rahmen, die Ecken ändern die Größe"><Undo2 size={13} />Größe und Position zurücksetzen</button>
        {pv.caption?.ueber_untertiteln && <p className="small warn-text">Die Caption liegt über den Untertiteln. Zieh sie im Bild höher.</p>}
      </Block>}
    </>
  );
}

/** Vorschläge der KI für Caption oder Titel (eine Anfrage liefert beides). */
export function Ideas({ job, clip, kind, current, before, reload, onPick, also }) {
  const [busy, setBusy] = useState(false);
  const list = clip.text_ideen?.[kind] || [];
  const suggest = async () => {
    setBusy(true);
    try {
      await before?.();
      await Promise.all([api.suggestTexts(job.id, clip.id), also?.()]);
      await reload();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {list.length > 0 && <div className="cap-ideas">
        {list.map((t, i) => (
          <button key={i} className={`cap-idea ${t === current ? "on" : ""}`} onClick={() => onPick(t)}>
            {parseWords(t).map((w, j) => <span key={j}>{j > 0 && " "}{w.on ? <b>{w.t}</b> : w.t}</span>)}
          </button>
        ))}
      </div>}
      <button className="btn sm self-start" disabled={busy} onClick={suggest}>
        {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy ? "KI schreibt …" : list.length ? "Andere Ideen" : "Ideen von der KI"}
      </button>
    </>
  );
}

/** Farbwahl: der Browser meldet beim Ziehen jede Zwischenfarbe – gespeichert wird erst nach einer kurzen Pause. */
function ColorField({ label, value, onSave }) {
  const [v, edit] = useAutosave(value, onSave);
  return <label className="field"><span>{label}</span><input type="color" value={v} onChange={(e) => edit(e.target.value)} /></label>;
}
