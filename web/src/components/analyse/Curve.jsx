import { useRef, useState } from "react";
import { pct, sec } from "./teile.jsx";

// Zuschauerkurve: dieses Video (hell) gegen das typische Video des Kanals (grau); Punkte = größte Absprünge
const CW = 620, CH = 220, PL = 40, PR = 12, PT = 12, PB = 26;
export default function Curve({ v, median }) {
  const [at, setAt] = useState(null);
  const box = useRef(null);
  const k = v.kurve, n = k.length;
  const top = Math.max(1, Math.ceil(Math.max(...k, ...(median || [])) * 4) / 4);
  const x = (i, len = n) => PL + ((i + 1) / len) * (CW - PL - PR);
  const y = (r) => PT + (1 - r / top) * (CH - PT - PB);
  const path = (a) => a.map((r, i) => `${i ? "L" : "M"}${x(i, a.length).toFixed(1)},${y(r).toFixed(1)}`).join("");
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * CW;
    setAt(Math.min(n - 1, Math.max(0, Math.round(((px - PL) / (CW - PL - PR)) * n) - 1)));
  };
  const t = at === null ? 0 : ((at + 1) / n) * v.duration;
  const text = at === null ? "" : (v.worte || []).filter(([s]) => s >= t - 1.2 && s < t + 1.2).map(([, w]) => w).join(" ");
  const grid = [0, 0.5, 1].filter((g) => g <= top);
  return (
    <figure className="ln-curve">
      <figcaption className="small"><span className="ln-key"><i />dieses Video</span>{median && <span className="ln-key med"><i />dein typisches Video</span>}</figcaption>
      <div className="ln-plot">
        <svg ref={box} viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label={`Zuschauerkurve: am Ende noch ${pct(k[n - 1])} dabei`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
          {grid.map((g) => <g key={g}><line x1={PL} x2={CW - PR} y1={y(g)} y2={y(g)} className="ln-grid" /><text x={PL - 6} y={y(g) + 4} textAnchor="end">{pct(g)}</text></g>)}
          {[0, 0.25, 0.5, 0.75, 1].map((g) => <text key={g} x={PL + g * (CW - PL - PR)} y={CH - 6} textAnchor={g === 1 ? "end" : g ? "middle" : "start"}>{sec(g * v.duration)}</text>)}
          {median && <path d={path(median)} className="ln-line med" />}
          <path d={path(k)} className="ln-line" />
          {v.absprung.map((a) => { const i = Math.max(0, Math.round((a.von / v.duration) * n) - 1); return <circle key={a.von} cx={x(i)} cy={y(k[i])} r="5" className="ln-dot" />; })}
          {at !== null && <><line x1={x(at)} x2={x(at)} y1={PT} y2={CH - PB} className="ln-cross" /><circle cx={x(at)} cy={y(k[at])} r="4" className="ln-pt" /></>}
        </svg>
        {at !== null && (
          <div className="ln-tip" style={x(at) > CW / 2 ? { right: `${(1 - x(at) / CW) * 100 + 2}%` } : { left: `${(x(at) / CW) * 100 + 2}%` }}>
            <strong>{pct(k[at])} dabei</strong> bei {sec(t)}{median && <span className="muted block">typisch: {pct(median[Math.min(median.length - 1, at)])}</span>}
            {text && <span className="block">„{text}“</span>}
          </div>
        )}
      </div>
    </figure>
  );
}
