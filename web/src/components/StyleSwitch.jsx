import { useEffect, useState } from "react";
import { Check, Loader2, Palette, RefreshCw, Save, Wand2, X } from "lucide-react";
import { api } from "../api.js";

/** Stile + Standards laden (für Anzeige und Auswahl). */
export function useStyles() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.styles().then(setData).catch(() => setData({ styles: [], defaults: {} }));
  }, []);
  return data;
}

const usableFor = (s, kind) => (s.profile || Object.keys(s.aspekte || {}).length || s.schnitt_manuell) && (s.format || "beide") !== (kind === "shorts" ? "long" : "shorts");

/** Anzeigename. Ältere Jobs/Projekte können noch „standard“ gespeichert haben – dann den aktuellen Standard zeigen. */
export function styleLabel(styleId, data, kind = "shorts") {
  if (!styleId || styleId === "keiner") return "kein Stil";
  if (!data) return "…";
  if (styleId === "standard") {
    const d = data.defaults?.[kind];
    const name = data.styles.find((s) => s.id === d)?.name;
    return name ? `Standard (${name})` : "Standard (keiner)";
  }
  return data.styles.find((s) => s.id === styleId)?.name || "gelöschter Stil";
}

/**
 * Dialog: Stil eines Jobs (kind="shorts") oder Long-Form-Projekts (kind="long") wechseln.
 * actions: für Jobs „nur speichern / neu rendern / neue Vorschläge“, für Projekte nur speichern.
 */
export default function StyleSwitch({ kind, current, styles, hasClips, rendered = [], approved, onApply, onClose, hint }) {
  const options = (styles?.styles || []).filter((s) => usableFor(s, kind));
  const [choice, setChoice] = useState(current === "standard" ? (styles?.defaults?.[kind] || "keiner") : current || "keiner");
  const [then, setThen] = useState(kind === "shorts" && rendered.length ? "render" : "save");
  const [busy, setBusy] = useState(false);
  const changed = choice !== current;

  const actions = kind === "shorts" ? [
    { id: "render", icon: RefreshCw, label: `Clips neu rendern${rendered.length ? ` (${rendered.length})` : ""}`, desc: "Untertitel-Stil wird übernommen. Auswahl, Hooks und Titel der Clips bleiben.", disabled: !rendered.length },
    { id: "suggest", icon: Wand2, label: "Neue Clip-Vorschläge", desc: approved ? "Nicht möglich: Es gibt freigegebene Clips – erst Freigabe zurücknehmen." : "Die KI sucht die Stellen neu – mit Hook- und Titelregeln dieses Stils. Bisherige Clips werden verworfen.", disabled: approved || !hasClips },
    { id: "save", icon: Save, label: "Nur speichern", desc: "Gilt ab dem nächsten Rendern bzw. bei neuen Vorschlägen." },
  ] : [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div><strong>Stil wählen</strong><div className="muted small">{hint || (kind === "shorts" ? "Gilt nur für diesen Job." : "Gilt für dieses Long-Form-Projekt.")}</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>

        <div className="style-options">
          {options.map((s) => (
            <button key={s.id} className={`style-option ${choice === s.id ? "on" : ""}`} onClick={() => setChoice(s.id)}>
              <span className="style-icon"><Palette size={14} /></span>
              <span className="style-option-text">
                <span>{s.name}{styles?.defaults?.[kind] === s.id ? <em> · Standard</em> : null}</span>
                <span className="muted small">{s.profile ? "analysiert" : "Baukasten"} · {Object.keys(s.aspekte || {}).length} Aspekte</span>
              </span>
              {choice === s.id && <Check size={15} />}
            </button>
          ))}
          <button className={`style-option ${choice === "keiner" ? "on" : ""}`} onClick={() => setChoice("keiner")}>
            <span className="style-icon"><X size={14} /></span>
            <span className="style-option-text"><span>Kein Stil</span><span className="muted small">nur Playbook-Regeln</span></span>
            {choice === "keiner" && <Check size={15} />}
          </button>
          {!options.length && <div className="muted small">Noch kein passender Stil – leg einen unter <a className="link inline" href="#/stil">Stile</a> an.</div>}
        </div>

        {actions.length > 0 && (
          <div className="field">
            <span>Danach</span>
            <div className="then-options">
              {actions.map(({ id, icon: Icon, label, desc, disabled }) => (
                <label key={id} className={`then-option ${then === id ? "on" : ""} ${disabled ? "disabled" : ""}`}>
                  <input type="radio" name="then" checked={then === id} disabled={disabled} onChange={() => setThen(id)} />
                  <Icon size={15} />
                  <span><strong>{label}</strong><span className="muted small block">{desc}</span></span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="actions-end">
          <button className="btn ghost" onClick={onClose}>Abbrechen</button>
          <button className="btn primary" disabled={busy || (!changed && then === "save") || actions.find((a) => a.id === then)?.disabled}
            onClick={async () => { setBusy(true); try { await onApply(choice, then); } finally { setBusy(false); } }}>
            {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
            {then === "render" ? "Übernehmen & neu rendern" : then === "suggest" ? "Übernehmen & neu suchen" : "Übernehmen"}
          </button>
        </div>
      </div>
    </div>
  );
}
