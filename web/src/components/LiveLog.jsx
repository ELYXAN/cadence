import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, Copy, Eraser, Terminal, X } from "lucide-react";
import { api } from "../api.js";
import { useSessionState } from "../persist.js";
import LogText from "./LogText.jsx";
import { toast } from "../toast.js";

const KEEP = 4000;
const clock = (t) => new Date(t * 1000).toLocaleTimeString("de-DE");
const savedHeight = () => { try { return Number(localStorage.getItem("cadence:log-hoehe")) || 240; } catch { return 240; } };

const Row = memo(({ e, name }) => (
  <div className={`livelog-row ${e.art} ${e.detail ? "detail" : ""}`}>
    <time>{clock(e.zeit)}</time>
    <span>{e.quelle && <span className="livelog-src" title={e.quelle}>{name}</span>}<LogText text={e.text} /></span>
  </div>
));

/** Leiste am unteren Rand: zeigt mit, was Cadence gerade macht. Abgefragt statt dauerhaft verbunden, weil der Browser nur wenige Verbindungen erlaubt. */
export default function LiveLog({ jobs, onClose }) {
  const [entries, setEntries] = useState([]);
  const [onlyBad, setOnlyBad] = useState(false);
  const [details, setDetails] = useSessionState("livelog-details", false);
  const cleared = useRef({ run: null, nr: 0 }); // „Leeren“ gilt auch nach dem Umschalten der Details
  const [lost, setLost] = useState(false);
  const [follow, setFollow] = useState(true);
  const [height, setHeight] = useState(savedHeight);
  const list = useRef(null);

  useEffect(() => {
    let on = true, timer, last = cleared.current.nr, run = cleared.current.run;
    setEntries([]);
    const load = async () => {
      try {
        let d = await api.log(last, details);
        if (run && d.lauf !== run) d = await api.log(last = 0, details); // Cadence wurde neu gestartet, die Zählung beginnt von vorn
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
  }, [details]);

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
        <label className="check-inline push small" title="Für die Fehlersuche: Anfragen, ffmpeg-Befehle, Bibliotheken und Browser-Fehler. Zugangsdaten werden herausgefiltert.">
          <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /> Show Debug Logs
        </label>
        <div className="segmented">
          <button className={onlyBad ? "" : "active"} onClick={() => setOnlyBad(false)}>Alles</button>
          <button className={onlyBad ? "active" : ""} onClick={() => setOnlyBad(true)}>Nur Probleme</button>
        </div>
        <button className="icon-btn sm" onClick={copy} disabled={!shown.length} title="Log kopieren"><Copy size={14} /></button>
        <button className="icon-btn sm" onClick={() => { const e = entries.at(-1); if (e) cleared.current = { run: e.key.split("-")[0], nr: e.nr }; setEntries([]); }} title="Anzeige leeren"><Eraser size={14} /></button>
        <button className="icon-btn sm" onClick={onClose} title="Live-Log schließen"><X size={14} /></button>
      </div>
      <div className="livelog-list" ref={list} onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
        {shown.map((e) => (
          <Row key={e.key} e={e} name={names[e.quelle] || e.quelle} />
        ))}
        {!shown.length && <p className="muted small">{onlyBad ? "Keine Probleme." : "Noch nichts passiert. Sobald Cadence arbeitet, läuft es hier mit."}</p>}
      </div>
      {!follow && <button className="btn sm livelog-end" onClick={() => setFollow(true)}><ArrowDown size={13} />Neueste</button>}
    </section>
  );
}
