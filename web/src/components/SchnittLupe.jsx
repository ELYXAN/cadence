import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Play, Undo2, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

// Schnitt-Lupe: ein Schnitt vergrößert, links wo er beginnt, rechts wo es weitergeht. Ziehen oder bildweise schieben,
// danach steht der Abspielkopf kurz vor der Stelle. Gespeichert wird die Abweichung vom automatischen Schnitt (cadence/handschnitt.py).

const BACK = 1.1, REACH = 0.8; // sichtbare Sekunden im behaltenen bzw. geschnittenen Teil
const H = 62;
const LEAD = 1.2; // so weit vor dem Schnitt steht der Abspielkopf nach einer Korrektur
const NAMES = { ki: "Schnitt der KI", wort: "Füllwort oder Doppler", pause: "Pause", hand: "Eigener Schnitt" };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ms = (s) => `${s > 0 ? "+" : "−"}${Math.round(Math.abs(s) * 1000)} ms`;

export default function SchnittLupe({ jobId, clip, cut, fps, locked, onSave, onRestore, onClose, onCue }) {
  const [wave, setWave] = useState(null);
  const [draft, setDraft] = useState({ a: cut.a, b: cut.b });
  const live = useRef(draft);
  const teaser = cut.rand === "einstieg"; // hier ist a–b das, was läuft, nicht das, was fehlt
  const range = teaser ? [Math.max(0, Math.floor(cut.a)), Math.ceil(cut.b)] : null; // der Einstieg kann von überall im Video kommen
  const timer = useRef(null);
  const key = `${cut.a}|${cut.b}|${cut.von}|${cut.bis}`;
  useEffect(() => { live.current = { a: cut.a, b: cut.b }; setDraft(live.current); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    let alive = true;
    api.waveform(jobId, clip.id, range).then((w) => {
      if (alive) setWave({ ...w, peaks: Uint8Array.from(atob(w.peaks), (c) => c.charCodeAt(0)) });
    }).catch((e) => toast(e.message, "bad"));
    return () => { alive = false; };
  }, [jobId, clip.id, clip.start, clip.end, range?.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Abspielkopf kurz vor die Stelle setzen, beim Einstieg passend zur bewegten Kante. */
  const cue = (side, run) => {
    const { a, b } = live.current;
    onCue(Math.max(0, teaser ? (side === "b" ? b - a - LEAD : 0) : cut.o - LEAD), run);
  };
  // Clip-Anfang und -Ende ohne Schnitt daran: hier wandert der Ausschnitt selbst
  const bare = !teaser && cut.b - cut.a < 0.02;
  const lim = teaser ? { a: [Math.max(0, cut.a - 3), draft.b - 0.3], b: [draft.a + 0.3, cut.b + 3] } : {
    a: cut.rand === "ende" && bare ? [cut.von + 0.1, cut.a + 3] : [cut.von + 0.1, cut.b],
    b: cut.rand === "start" && bare ? [Math.max(0, cut.b - 3), cut.bis - 0.1] : [cut.a, cut.bis - 0.1],
  };
  const move = (side, x) => {
    let v = clamp(x, ...lim[side]);
    if (teaser) { if (side === "b") v = live.current.a + Math.round((v - live.current.a) * fps) / fps; } else if (side === "a") v = clamp(cut.von + Math.round((v - cut.von) * fps) / fps, ...lim.a); // ganze Bilder: genau so schneidet der Renderer
    const next = { ...live.current, [side]: Math.round(v * 1000) / 1000 };
    if (cut.rand === "ende" && bare) next.b = next.a;
    if (cut.rand === "start" && bare) next.a = next.b;
    if (!teaser && next.a > next.b) next[side] = side === "a" ? next.b : next.a;
    live.current = next;
    setDraft(next);
  };
  const done = (side, wait = 0) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const d = live.current;
      if (Math.abs(d.a - cut.a) < 0.0015 && Math.abs(d.b - cut.b) < 0.0015) return;
      cue(side);
      onSave(cut, d);
    }, wait);
  };
  const nudge = (side, d) => { move(side, live.current[side] + d / fps); done(side, 450); };

  const gone = draft.b - draft.a;
  const title = teaser ? "Einstieg" : cut.rand === "start" ? "Anfang des Clips" : cut.rand === "ende" ? "Ende des Clips" : NAMES[cut.art];
  // Panel-Seite "a": Rot liegt rechts der Kante, "b": links davon. Beim Einstieg ist es umgekehrt
  const panel = (side) => <Panel key={side} side={teaser ? (side === "a" ? "b" : "a") : side} at={cut[side]} value={draft[side]} other={draft[side === "a" ? "b" : "a"]} bare={teaser || (bare && !!cut.rand)} wave={wave} locked={locked}
    onMove={(x) => move(side, x)} onDone={() => done(side)} nudge={(d) => nudge(side, d)} label={teaser ? (side === "a" ? "Hier fängt er an" : "Hier hört er auf") : side === "a" ? "Hier hört es auf" : "Hier geht es weiter"} shift={draft[side] - cut[side]} />;
  return (
    <div className="lupe" onClick={(e) => { if (e.detail > 0) document.activeElement?.blur?.(); }}>{/* sonst löst die Leertaste den Knopf noch einmal aus */}
      <div className="lupe-head">
        <strong className="small">{title}</strong>
        <span className="muted small">{teaser ? `${gone.toFixed(2).replace(".", ",")} s vorneweg` : gone >= 0.02 ? `${gone.toFixed(2).replace(".", ",")} s weg` : cut.rand ? "nichts weggeschnitten" : "kein Schnitt mehr"} · Rot fehlt im Short</span>
        <span className="push" />
        <button className="btn sm ghost" onClick={() => cue("b", true)} title="Spielt die Vorschau kurz vor dieser Stelle ab"><Play size={14} />Stelle abspielen</button>
        {!bare && !teaser && <button className="btn sm ghost" disabled={locked} onClick={() => onRestore(cut)} title="Alles an dieser Stelle zurückholen (Entf)"><Undo2 size={14} />Schnitt aufheben</button>}
        <button className="icon-btn sm" onClick={onClose} title="Schließen (Esc)"><X size={14} /></button>
      </div>
      <div className="lupe-panels">
        {cut.rand !== "start" && panel("a")}
        {cut.rand !== "ende" && panel("b")}
      </div>
    </div>
  );
}

function Panel({ side, at, value, other, bare, wave, locked, onMove, onDone, nudge, label, shift }) {
  const canvas = useRef(null), box = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(() => setW(box.current?.clientWidth || 0));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const t0 = side === "a" ? at - BACK : at - REACH, span = BACK + REACH;
  const px = (t) => ((t - t0) / span) * w;
  const lost = (t) => (side === "a" ? t >= value && (bare || t < other) : t < value && (bare || t >= other));
  useEffect(() => {
    const c = canvas.current;
    if (!c || !w) return;
    const k = window.devicePixelRatio || 1, g = c.getContext("2d");
    c.width = w * k; c.height = H * k;
    g.scale(k, k);
    if (!wave) return;
    const step = 3;
    for (let x = 0; x < w; x += step) {
      const a = t0 + (x / w) * span, i = Math.floor((a - wave.start) * wave.rate), j = Math.max(i + 1, Math.floor((a + (step / w) * span - wave.start) * wave.rate));
      let p = 0;
      for (let n = Math.max(0, i); n < Math.min(j, wave.peaks.length); n += 1) p = Math.max(p, wave.peaks[n]);
      const h = Math.max(1.5, (p / 255) * (H - 10));
      g.fillStyle = lost(a + (span * step) / w / 2) ? "rgba(239,68,68,0.6)" : "rgba(196,181,253,0.95)";
      g.fillRect(x, (H - h) / 2, step - 1, h);
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const words = useMemo(() => (wave?.words || []).filter(([a, b]) => b > t0 && a < t0 + span), [wave, t0, span]);
  const down = (e) => {
    if (locked || e.button !== 0) return;
    e.preventDefault();
    let last = e.clientX, v = value;
    const move = (ev) => {
      v = clamp(v + ((ev.clientX - last) / w) * span * (ev.shiftKey ? 0.2 : 1), t0 + 0.02, t0 + span - 0.02);
      last = ev.clientX;
      onMove(v);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      onDone();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return (
    <div className="lupe-panel">
      <div className="lupe-wave" title="Ziehen verschiebt die Schnittkante, mit Umschalt feiner" ref={box} onPointerDown={down} style={{ height: H + 16 }}>
        <canvas ref={canvas} style={{ width: w, height: H }} />
        {words.map(([a, b, t], i) => <span key={i} className={`lupe-word ${lost((a + b) / 2) ? "gone" : ""}`} style={{ left: px(a), width: Math.max(8, px(b) - px(a)) }}>{t}</span>)}
        <span className={`lupe-edge ${side}`} style={{ left: px(value) }} />
      </div>
      <div className="lupe-row small">
        <span className="muted">{label}</span>
        <button className="icon-btn sm" disabled={locked} onClick={() => nudge(-1)} title="Ein Bild früher"><ChevronLeft size={14} /></button>
        <button className="icon-btn sm" disabled={locked} onClick={() => nudge(1)} title="Ein Bild später"><ChevronRight size={14} /></button>
        <span className="lupe-shift">{Math.abs(shift) >= 0.0015 ? ms(shift) : ""}</span>
      </div>
    </div>
  );
}
