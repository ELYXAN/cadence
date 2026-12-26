/** Mindestwertung für die Clip-Suche; die Stufen entsprechen der Skala, nach der die KI bewertet (highlights.SCALE). */
const LEVELS = [
  [90, "Nur außergewöhnliche Clips, oft gar keine"],
  [75, "Nur starke Clips, die du ohne Zögern posten würdest"],
  [65, "Starke Clips und gute mit kleinen Schwächen"],
  [0, "Auch durchschnittliche Clips"],
];
const KEY = "cadence.minScore";

export const savedMinScore = (fallback) => {
  try { return Number(localStorage.getItem(KEY)) || fallback; } catch { return fallback; }
};

export default function MinScore({ value, onChange }) {
  const set = (v) => {
    try { localStorage.setItem(KEY, String(v)); } catch { /* privat-Modus */ }
    onChange(v);
  };
  return (
    <label className="field">
      <span>Wie gut muss eine Stelle sein?</span>
      <div className="range">
        <input type="range" min="50" max="95" step="5" value={value} onChange={(e) => set(Number(e.target.value))} />
        <strong className="range-value">{value}</strong>
      </div>
      <span className="muted small">{LEVELS.find(([min]) => value >= min)[1]}</span>
    </label>
  );
}
