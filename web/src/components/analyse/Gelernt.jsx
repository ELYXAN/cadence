import { Lightbulb, Trash2 } from "lucide-react";
import { ask } from "../../ask.js";
import { api } from "../../api.js";
import { toast } from "../../toast.js";
import { day, num } from "./teile.jsx";

const WIRKUNG = {
  hilft: ["ok", "Hilft"], schadet: ["bad", "Schadet eher"], unklar: ["", "Kein klarer Unterschied"], sammelt: ["info", "Wird noch geprüft"],
};

export default function Gelernt({ d, act, reload }) {
  const s = d.einstellungen;
  const set = (patch) => api.saveSettings({ lernen: patch }).then(reload).catch((e) => toast(e.message, "bad"));
  return (
    <section className="section">
      <div className="section-head"><h2>Regeln, die Cadence anwendet</h2></div>
      <p className="muted small">Aktive Regeln gelten bei neuen Videos für die Suche nach den besten Stellen und bei allen neuen KI-Ideen für Captions und Titel. Bestehende Clips ändern sich nicht.</p>
      {d.regeln.length === 0 && <div className="empty"><Lightbulb size={26} /><div>Noch keine Regeln. Übernimm einen Vorschlag, dann steht er hier.</div></div>}
      <div className="ln-cards one">
        {d.regeln.map((r) => {
          const w = r.wirkung, [tone, label] = WIRKUNG[w.stand];
          return (
            <div key={r.id} className={`card ln-card ${r.aktiv ? "" : "off"}`}>
              <div className="row-between">
                <label className="ln-toggle"><input type="checkbox" className="switch" checked={r.aktiv} onChange={(e) => act(() => api.lernenRegel(r.id, { aktiv: e.target.checked }))} /><strong>{r.titel}</strong></label>
                <button className="icon-btn sm danger" title="Regel löschen" onClick={async () => { if (await ask({ title: `Regel „${r.titel}“ löschen?`, ok: "Löschen", danger: true })) act(() => api.lernenRegelWeg(r.id), "Regel gelöscht"); }}><Trash2 size={14} /></button>
              </div>
              <p>{r.text}</p>
              <div className="ln-badges">
                <span className={`badge ${tone}`}><span className="dot" />{label}</span>
                <span className="muted small">{d.bereiche[r.bereich]}{r.manuell ? " (stellst du selbst ein)" : ""} · seit {day(r.seit)} · {w.stand === "sammelt"
                  ? r.test || r.manuell ? `braucht je 5 Shorts mit und ohne (bisher ${w.n} und ${w.n_rest})` : `${Math.min(w.n, 5)} von 5 Shorts mit der Regel ausgewertet`
                  : `${num(w.aufrufe)} statt ${num(w.aufrufe_rest)} Aufrufe in 7 Tagen (${w.n} gegen ${w.n_rest} Shorts)`}</span>
              </div>
              {w.stand === "schadet" && r.aktiv && <div className="hint warn-hint">Shorts mit dieser Regel laufen schlechter. Schalte sie am besten aus.</div>}
            </div>
          );
        })}
      </div>
      <div className="card ln-settings">
        <label className="switch-row compact"><input type="checkbox" className="switch" checked={s.auto} onChange={(e) => set({ auto: e.target.checked })} />
          <span><strong>Automatisch neu auswerten</strong><span className="muted small block">Sobald 5 neue Videos alt genug sind, sucht die KI neue Vorschläge. Übernommen wird nur, was du anklickst.</span></span></label>
        <label className="field ln-goal"><span>Ziel: Shorts pro Woche</span>
          <input type="number" min="1" max="50" defaultValue={s.ziel_woche} onBlur={(e) => { const v = Math.round(+e.target.value); if (v >= 1 && v <= 50 && v !== s.ziel_woche) set({ ziel_woche: v }); }} /><span className="muted small">Diese Woche {d.woche}, geplant {d.geplant}</span></label>
      </div>
    </section>
  );
}
