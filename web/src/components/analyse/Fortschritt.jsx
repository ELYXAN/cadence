import { Check, Loader2 } from "lucide-react";

// Fortschritt der Auswertung: ein Balken über alle Schritte. Die KI meldet keinen Fortschritt, dort läuft er nach Zeit weiter.
const SCHRITTE = [["Videos finden", 6], ["Zahlen je Video", 42], ["Zuschauer", 22], ["KI-Auswertung", 30]];

export default function Fortschritt({ s }) {
  const steps = s.running === "kanal" || s.schritt === 3 ? SCHRITTE : SCHRITTE.slice(0, 3);
  const total = steps.reduce((a, x) => a + x[1], 0);
  const inner = s.schritt === 3 ? 1 - Math.exp(-s.sekunden / 40) : s.value ?? 0;
  const p = Math.min(99, ((steps.slice(0, s.schritt).reduce((a, x) => a + x[1], 0) + (steps[s.schritt]?.[1] || 0) * inner) / total) * 100);
  return (
    <div className="card an-run" role="status">
      <div className="an-run-head">
        <div><strong>{s.running === "kanal" ? "Dein Kanal wird ausgewertet" : "Zahlen werden geladen"}</strong><span className="muted small">{s.stage || "Startet"}</span></div>
        <span className="an-pct">{Math.round(p)}<small>%</small></span>
      </div>
      <div className="an-track"><i style={{ width: `${p}%` }} /></div>
      <ol>{steps.map(([l], i) => (
        <li key={l} className={i < s.schritt ? "done" : i === s.schritt ? "now" : ""}>{i < s.schritt ? <Check size={13} /> : i === s.schritt ? <Loader2 size={13} className="spin" /> : <span />}{l}</li>
      ))}</ol>
    </div>
  );
}
