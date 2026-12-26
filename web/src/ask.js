// Rückfragen in der App statt im Browserfenster: `if (!(await ask({ title: "Stil löschen?", ok: "Löschen" }))) return;`
// <AskDialog/> (einmal in App.jsx) zeigt sie an.
let show = null;
export const onAsk = (fn) => { show = fn; return () => { show = null; }; };

/** title: die Frage, text: was dann passiert, ok: Beschriftung des Knopfs, danger: roter Knopf (Löschen, Verwerfen), cancel: der andere Knopf (sonst „Abbrechen“). → true/false */
export const ask = (question) => new Promise((resolve) => { if (show) show({ ...question, resolve }); else resolve(false); });
