import { useEffect, useRef, useState } from "react";

// Gemeinsames der Analyse: Zahlenformate, Vorschaubilder, Balken, Tooltip-Breite

export const num = (n) => Math.round(n ?? 0).toLocaleString("de-DE");
export const pct = (x) => `${Math.round(x * 100)} %`;
/** Klickrate, mit einer Nachkommastelle: 0.0432 → „4,3 %“ */
export const proz = (x) => `${(x * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
/** Wiedergabezeit in Minuten → „43 Min.“ oder „733 Std.“ */
export const std = (m) => (m == null ? "–" : m < 60 ? `${num(m)} Min.` : `${(m / 60).toLocaleString("de-DE", { maximumFractionDigits: m < 600 ? 1 : 0 })} Std.`);
export const day = (s) => new Date(s).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
export const sec = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s % 60)].filter((_, i) => i || s >= 3600).map((x, i) => (i ? String(x).padStart(2, "0") : x)).join(":");
export const plain = (t) => t.replace(/#\S+/g, "").replace(/\s+/g, " ").trim() || t;
export const url = (v, t) => (v.art === "shorts" ? `https://youtube.com/shorts/${v.id}` : `https://youtu.be/${v.id}${t ? `?t=${t}` : ""}`);
/** 12.345 → „12,3 Tsd.“, für Achsen und enge Stellen */
export const kurz = (n) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 1 })} Mio.` : Math.abs(n) >= 1e4 ? `${(n / 1e3).toLocaleString("de-DE", { maximumFractionDigits: 1 })} Tsd.` : n.toLocaleString("de-DE", { maximumFractionDigits: 1 }));

export const ARTEN = { video: "Videos", shorts: "Shorts" };

const STUFE = {
  deutlich: ["ok", "Deutlich"], tendenz: ["warn", "Tendenz"], offen: ["", "Kann Zufall sein"], vermutung: ["", "Vermutung der KI"],
};
export function Stufe({ s }) {
  const [tone, label] = STUFE[s] || STUFE.offen;
  return <span className={`badge ${tone}`}><span className="dot" />{label}</span>;
}

export function Thumb({ v }) {
  return <span className={`an-thumb ${v.art}`}><img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /><b>{sec(v.duration)}</b></span>;
}

/** Breite eines Elements, damit Diagramme in echten Pixeln gezeichnet werden (Schrift bleibt gleich groß). */
export function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const o = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}

/** Waagerechte Balken mit Anteil: items = [{name, wert}] */
export function Bars({ items, max = 7, anteil = true, einheit = "Aufrufe" }) {
  const total = items.reduce((a, x) => a + x.wert, 0), top = Math.max(...items.map((x) => x.wert), 0);
  if (!top) return <Leer />;
  return (
    <div className="an-bars">
      {items.slice(0, max).map((x) => (
        <div key={x.name} title={`${x.name}: ${num(x.wert)} ${einheit}`}>
          <span className="ellipsis">{x.name}</span><span className="an-val">{!anteil ? num(x.wert) : x.wert / total < 0.005 ? "< 1 %" : pct(x.wert / total)}</span>
          <i><b style={{ width: `${(x.wert / top) * 100}%` }} /></i>
        </div>
      ))}
    </div>
  );
}

/** Senkrechte Säulen: items = [{name, wert, text}] */
export function Columns({ items }) {
  const top = Math.max(...items.map((x) => x.wert), 0);
  if (!top) return <Leer />;
  return (
    <div className="an-cols">
      {items.map((x) => (
        <div key={x.name} className={x.wert === top ? "top" : ""} title={`${x.name}: ${x.text}`}>
          <span>{x.text}</span><i><b style={{ height: `${Math.max((x.wert / top) * 100, x.wert ? 2 : 0)}%` }} /></i><em>{x.name}</em>
        </div>
      ))}
    </div>
  );
}

export const Leer = ({ children = "Zu wenige Aufrufe in diesem Zeitraum" }) => <div className="an-none">{children}</div>;
