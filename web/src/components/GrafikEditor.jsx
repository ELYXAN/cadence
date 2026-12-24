import { useEffect, useState } from "react";
import { Check, Trash2, X } from "lucide-react";
import { frameUrl } from "./Masks.jsx";

// Grafik einer Szene bearbeiten. Die Vorschau ist dieselbe HTML-Datei, die beim Produzieren gerendert wird.

export const GRAFIKEN = { zaehler: "Zähler", fortschritt: "Fortschritt", liste: "Liste", spiel: "Spiel", trophaee: "Platin-Trophäe" };
const FIELDS = {
  zaehler: [["titel", "Worum geht es?"], ["wert", "Zahl"], ["einheit", "Einheit"]],
  fortschritt: [["titel", "Worum geht es?"], ["wert", "Stand"], ["ziel", "von"], ["einheit", "Einheit"]],
  liste: [["titel", "Überschrift"], ["punkte", "Punkte (2–4, einer pro Zeile)"]],
  spiel: [["titel", "Spiel"], ["zeile", "Zusatz"]],
  trophaee: [["titel", "Spiel"], ["zeile", "Zusatz"]],
};
const EMPTY = { vorlage: "zaehler", anker: "", titel: "", zeile: "", wert: 0, ziel: 0, einheit: "", punkte: [] };
const complete = (g) => g.titel.trim() && (g.vorlage !== "zaehler" || +g.wert > 0) && (g.vorlage !== "fortschritt" || (+g.wert > 0 && +g.wert <= +g.ziel))
  && (g.vorlage !== "liste" || g.punkte.filter((p) => p.trim()).length >= 2);

export default function GrafikEditor({ scene, onClose, onSave }) {
  const [g, setG] = useState({ ...EMPTY, ...(scene.grafik || {}) });
  const [shown, setShown] = useState(g);
  useEffect(() => { const t = setTimeout(() => setShown(g), 500); return () => clearTimeout(t); }, [g]); // nicht bei jedem Buchstaben neu laden
  const set = (k, v) => setG((cur) => ({ ...cur, [k]: v }));
  const ok = complete(g);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal grafik" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div><strong>Grafik einblenden</strong><div className="muted small">{scene.text}</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <div className="grafik-view">
          {scene.file && <img src={frameUrl(scene.file, scene.typ === "bild" ? 0 : scene.src_start)} alt="" />}
          {complete(shown) ? <iframe title="Vorschau der Grafik" src={`/api/grafik/vorschau?d=${encodeURIComponent(JSON.stringify(shown))}`} /> : <div className="empty-small">Felder ausfüllen, dann läuft hier die Vorschau.</div>}
        </div>
        <div className="grafik-fields">
          <label className="field"><span>Art</span>
            <select value={g.vorlage} onChange={(e) => set("vorlage", e.target.value)}>
              {Object.entries(GRAFIKEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
          {FIELDS[g.vorlage].map(([k, label]) => (
            <label key={k} className={`field ${k === "punkte" ? "full" : ""}`}><span>{label}</span>
              {k === "punkte" ? <textarea rows={4} value={g.punkte.join("\n")} onChange={(e) => set("punkte", e.target.value.split("\n").slice(0, 4))} />
                : k === "wert" || k === "ziel" ? <input type="number" min="0" step="any" value={g[k]} onChange={(e) => set(k, e.target.value)} />
                  : <input value={g[k]} maxLength={k === "titel" ? 60 : k === "einheit" ? 20 : 70} onChange={(e) => set(k, e.target.value)} />}
            </label>
          ))}
          <label className="field full"><span>Erscheint bei <em>· Wörter aus dem Szenentext, leer = am Anfang der Szene</em></span>
            <input value={g.anker} onChange={(e) => set("anker", e.target.value)} /></label>
        </div>
        <div className="modal-foot-row">
          {scene.grafik && <button className="btn danger" onClick={() => onSave(null)}><Trash2 size={14} />Entfernen</button>}
          <button className="btn primary push" disabled={!ok} onClick={() => onSave(g)}><Check size={14} />Speichern</button>
        </div>
      </div>
    </div>
  );
}
