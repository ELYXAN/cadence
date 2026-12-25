import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, Copy, Eraser, Terminal, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

const KEEP = 2000;
const clock = (t) => new Date(t * 1000).toLocaleTimeString("de-DE");
const savedHeight = () => { try { return Number(localStorage.getItem("cadence:log-hoehe")) || 240; } catch { return 240; } };

/** Leiste am unteren Rand: zeigt mit, was Cadence gerade macht. Abgefragt statt dauerhaft verbunden, weil der Browser nur wenige Verbindungen erlaubt. */
export default function LiveLog({ jobs, onClose }) {
  const [entries, setEntries] = useState([]);
  const [onlyBad, setOnlyBad] = useState(false);
  const [lost, setLost] = useState(false);
  const [follow, setFollow] = useState(true);
  const [height, setHeight] = useState(savedHeight);
  const list = useRef(null);

  useEffect(() => {
    let on = true, timer, last = 0, run = null;
    const load = async () => {
      try {
        let d = await api.log(last);
        if (run && d.lauf !== run) d = await api.log(last = 0); // Cadence wurde neu gestartet, die Zählung beginnt von vorn
        if (!on) return;
        run = d.lauf;
        setLost(false);
        if (d.eintraege.length) {
          last = d.eintraege.at(-1).nr;
          setEntries((old) => [...old, ...d.eintraege.map((e) => ({ ...e, key: `${d.lauf}-${e.nr}` }))].slice(-KEEP));
        }
      } catch { if (on) setLost(true); }
      if (on) timer = setTimeout(load, 1000);
    };
    load();
    return () => { on = false; clearTimeout(timer); };
  }, []);

  const names = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j.name])), [jobs]);
  const shown = onlyBad ? entries.filter((e) => e.art !== "info") : entries;
  useEffect(() => { if (follow && list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown.length, entries, follow, height]);

  const drag = (e) => {
    e.preventDefault();
    const y = e.clientY, h = height;
    let now = h;
    const move = (ev) => setHeight(now = Math.max(120, Math.min(window.innerHeight * 0.7, h + y - ev.clientY)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      try { localStorage.setItem("cadence:log-hoehe", String(Math.round(now))); } catch { /* dann eben nicht merken */ }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown.map((e) => `[${clock(e.zeit)}] ${e.quelle ? `[${e.quelle}] ` : ""}${e.text}`).join("\n"));
      toast("Log kopiert");
    } catch { toast("Kopieren hat nicht geklappt", "bad"); }
  };

  return (
    <section className="livelog" style={{ height }} aria-label="Live-Log">
      <div className="livelog-grip" onPointerDown={drag} title="Höhe ändern" />
      <div className="livelog-head">
        <Terminal size={14} /><strong>Live-Log</strong>
        <span className={`livelog-dot ${lost ? "off" : ""}`} /><span className="muted small">{lost ? "Keine Verbindung" : "Live"}</span>
        <div className="segmented push">
          <button className={onlyBad ? "" : "active"} onClick={() => setOnlyBad(false)}>Alles</button>
          <button className={onlyBad ? "active" : ""} onClick={() => setOnlyBad(true)}>Nur Probleme</button>
        </div>
        <button className="icon-btn sm" onClick={copy} disabled={!shown.length} title="Log kopieren"><Copy size={14} /></button>
        <button className="icon-btn sm" onClick={() => setEntries([])} title="Anzeige leeren"><Eraser size={14} /></button>
        <button className="icon-btn sm" onClick={onClose} title="Live-Log schließen"><X size={14} /></button>
      </div>
      <div className="livelog-list" ref={list} onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
        {shown.map((e) => (
          <div key={e.key} className={`livelog-row ${e.art}`}>
            <time>{clock(e.zeit)}</time>
            <span>{e.quelle && <span className="livelog-src" title={e.quelle}>{names[e.quelle] || e.quelle}</span>}{e.text}</span>
          </div>
        ))}
        {!shown.length && <p className="muted small">{onlyBad ? "Keine Probleme." : "Noch nichts passiert. Sobald Cadence arbeitet, läuft es hier mit."}</p>}
      </div>
      {!follow && <button className="btn sm livelog-end" onClick={() => setFollow(true)}><ArrowDown size={13} />Neueste</button>}
    </section>
  );
}
