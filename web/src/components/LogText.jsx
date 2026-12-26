import { memo } from "react";

// Reihenfolge zählt: Der erste passende Ausdruck gewinnt
const RULES = [
  ["str", /„[^“\n]*“|"[^"\n]{1,300}"/],
  ["path", /https?:\/\/[^\s"'<>]+|(?:[A-Za-z]:\\|\/)[\w.~-]+(?:[\\/][\w.~%@+-]+)+/],
  ["bad", /\b(?:Fehler|FEHLER|fehlgeschlagen|abgebrochen|Error|Exception|Traceback|\w+Error)\b/],
  ["warn", /\b(?:Warnung|\w*Warning|Hinweis|übersprungen|verworfen)\b/],
  ["ok", /\b(?:[Ff]ertig|übernommen|angelegt|vorgeschlagen|transkribiert|gefunden|dazugenommen|in Ordnung)\b/],
  ["ai", /\b(?:KI(?:-Feinschnitt)?|ChatGPT|Claude|Codex)\b/],
  ["tag", /\b(?:GET|POST|PUT|PATCH|DELETE|Anfrage|Programm|ffmpeg|ffprobe|cuda|cpu)\b|#\d+/],
  ["key", /(?<=\s)--?[a-z_][\w:-]*/],
  ["num", /(?<![\w.])\d+(?:[.,:–]\d+)*(?:\s?(?:%|ms|s|min|MB|GB|kB|Zeichen)(?![\wäöüß]))?(?!\w)/],
  ["dim", /→|…|·/],
];
const ALL = new RegExp(RULES.map(([, r]) => `(${r.source})`).join("|"), "g");

/** Eine Log-Zeile mit eingefärbten Zahlen, Namen, Pfaden und Ergebnissen. */
export default memo(function LogText({ text }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(ALL)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(<span key={m.index} className={`lt-${RULES[m.slice(1).findIndex((g) => g !== undefined)][0]}`}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
});
