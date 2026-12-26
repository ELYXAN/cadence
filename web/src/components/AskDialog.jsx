import { useEffect, useRef, useState } from "react";
import { onAsk } from "../ask.js";

/** Rückfrage im Stil des shadcn-AlertDialog. Das <dialog>-Element hält den Fokus im Fenster und schließt mit Esc (= Abbrechen). */
export default function AskDialog() {
  const [q, setQ] = useState(null);
  const box = useRef(null), cancel = useRef(null);
  useEffect(() => onAsk((next) => setQ((old) => { old?.resolve(false); return next; })), []);
  useEffect(() => { if (q && !box.current.open) { box.current.showModal(); cancel.current.focus(); } }, [q]);
  if (!q) return null;
  const answer = (yes) => { q.resolve(yes); setQ(null); };
  return (
    <dialog ref={box} className="ask" role="alertdialog" aria-labelledby="ask-title" aria-describedby={q.text ? "ask-text" : undefined}
      onCancel={(e) => { e.preventDefault(); answer(false); }} onKeyDown={(e) => e.stopPropagation() /* Kürzel der Zeitleiste (Leertaste, Entf) ruhen solange */}>
      <h2 id="ask-title">{q.title}</h2>
      {q.text && <p id="ask-text">{q.text}</p>}
      <div className="ask-foot">
        <button ref={cancel} className="btn" onClick={() => answer(false)}>{q.cancel || "Abbrechen"}</button>
        <button className={`btn ${q.danger ? "destructive" : "primary"}`} onClick={() => answer(true)}>{q.ok || "Weiter"}</button>
      </div>
    </dialog>
  );
}
