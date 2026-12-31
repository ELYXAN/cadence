import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AtSign, Clapperboard, Film, Image as ImageIcon, ImagePlus, MessageSquareText, Plus, Scissors, Subtitles, Type, ZoomIn } from "lucide-react";
import { cutId, dragTimes, findCut, freeLane, trimEdge } from "../timeline.js";
import { mediaUrl } from "../api.js";
import { frameUrl } from "./Masks.jsx";

// Zeitleiste im Clip-Studio: je eine Spur für Caption, Texte, Zooms, Socials, Untertitel, Bild & Footage (beliebig viele Ebenen) und das Video.
// Leere Spuren bleiben weg. An den Enden der Video-Spur zieht man den Clip kürzer oder länger (Ausschnitt aus dem Original).
// Oben in der Liste = oben im Bild. Blöcke ziehen = verschieben, Ränder = Länge, Footage hoch/runter = Ebene.
// Während des Ziehens meldet sie laufende Änderungen (cb.live), gespeichert wird beim Loslassen (cb.commit).

const GUT = 124;    // Breite der Beschriftungen links
const LANE = 30;    // Höhe einer Footage-Ebene
const EDGE = 36;    // ab hier rollt die Ansicht beim Ziehen mit (px)
const NARROW = 40;  // schmaler: Griffe sitzen außen, damit der Block greifbar bleibt
const MAX_PPS = 260;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const clock = (s) => { const x = Math.round(Math.max(0, s) * 10); return `${Math.floor(x / 600)}:${String(Math.floor(x / 10) % 60).padStart(2, "0")},${x % 10}`; };
const sec = (s) => `${s.toFixed(1).replace(".", ",")} s`;
const short = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const nameOf = (b) => b.szene || b.spiel || b.quelle_titel || (b.file || "").split(/[\\/]/).pop();

function Timeline({ data, dur, subs, sel, locked, cb, head, zoomer }) {
  const box = useRef(null), body = useRef(null), playhead = useRef(null);
  const [vw, setVw] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState(null); // {id, guide, t0, t1, pps}
  const [trim, setTrim] = useState(null); // Clip-Rand wird gezogen: {side, d, text, pps}; bleibt stehen, bis die neuen Daten da sind
  useEffect(() => setTrim(null), [data.pieces]);
  const total = data.total;
  const fitPps = Math.max(1, (vw - GUT - 22) / Math.max(dur, 1));
  const pps = drag?.pps || trim?.pps || Math.min(Math.max(MAX_PPS, fitPps), fitPps * zoom); // beim Ziehen bleibt der Maßstab fest
  const live = useRef({});
  live.current = { pps, fitPps, zoom, data, dur, total };

  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => setVw(box.current?.clientWidth || 0));
    ro.observe(box.current);
    setVw(box.current.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Playhead läuft am Bildtakt der Vorschau, ohne React neu zu zeichnen
  const lastT = useRef(0);
  const putHead = useCallback((t, follow) => {
    const L = live.current, x = GUT + t * L.pps;
    lastT.current = t;
    if (playhead.current) playhead.current.style.transform = `translateX(${x}px)`;
    const b = box.current;
    if (follow && b && b.scrollWidth > b.clientWidth + 4 && (x > b.scrollLeft + b.clientWidth - 30 || x < b.scrollLeft + GUT)) b.scrollLeft = x - GUT - 40;
  }, []);
  useEffect(() => { head.current = putHead; return () => { head.current = null; }; }, [head, putHead]);

  // Zoom: Stelle unter der Maus (bzw. der Playhead) bleibt stehen
  const anchor = useRef(null);
  const zoomBy = useCallback((f, clientX) => {
    const b = box.current, L = live.current;
    if (f === 0) { anchor.current = { t: 0, x: GUT }; setZoom(1); return; }
    const r = b.getBoundingClientRect();
    const px = GUT + lastT.current * L.pps - b.scrollLeft;
    const x = clientX != null ? clientX - r.left : px >= GUT && px <= b.clientWidth ? px : b.clientWidth / 2;
    anchor.current = { t: (b.scrollLeft + x - GUT) / L.pps, x };
    setZoom((z) => clamp(z * f, 1, Math.max(1, MAX_PPS / L.fitPps)));
  }, []);
  useEffect(() => { zoomer.current = zoomBy; return () => { zoomer.current = null; }; }, [zoomer, zoomBy]);
  useLayoutEffect(() => {
    if (anchor.current) { box.current.scrollLeft = GUT + anchor.current.t * pps - anchor.current.x; anchor.current = null; }
    putHead(lastT.current);
  }, [pps, putHead]);
  useEffect(() => {
    const b = box.current;
    const wheel = (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -60, 60) * 0.006), e.clientX); } else if (!e.shiftKey && !e.deltaX && b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth > b.clientWidth + 1) {
        e.preventDefault();
        b.scrollLeft += e.deltaY * (e.deltaMode ? 16 : 1);
      }
    };
    b.addEventListener("wheel", wheel, { passive: false });
    return () => b.removeEventListener("wheel", wheel);
  }, [zoomBy]);

  const timeAt = (clientX) => clamp((clientX - body.current.getBoundingClientRect().left - GUT) / live.current.pps, 0, live.current.dur);

  /** Maus verfolgen; am Rand rollt die Ansicht weiter. Esc bricht ab. */
  const track = (e, { onMove, onEnd, still = false }) => {
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); // Textfelder speichern beim Verlassen, Tasten gehen wieder
    let last = e, raf;
    const tick = () => {
      const b = box.current;
      if (!b || still) return;
      const r = b.getBoundingClientRect();
      const over = last.clientX > r.right - EDGE ? last.clientX - (r.right - EDGE) : last.clientX < r.left + GUT + 12 ? last.clientX - (r.left + GUT + 12) : 0;
      if (over && b.scrollWidth > b.clientWidth + 1) {
        const before = b.scrollLeft;
        b.scrollLeft += clamp(over, -EDGE, EDGE) * 0.35;
        if (b.scrollLeft !== before) onMove(last);
      }
      raf = requestAnimationFrame(tick);
    };
    const move = (ev) => { last = ev; onMove(ev); };
    const stop = (ok) => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      onEnd(ok);
    };
    const up = () => stop(true), cancel = () => stop(false);
    const key = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); stop(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    raf = requestAnimationFrame(tick);
  };

  const scrub = (e) => {
    if (e.button !== 0 || e.clientX < box.current.getBoundingClientRect().left + GUT) return;
    if (!e.target.closest(".tl-ruler, .tl-row.video")) cb.current.select(null);
    cb.current.scrub(timeAt(e.clientX), "start");
    track(e, { onMove: (ev) => cb.current.scrub(timeAt(ev.clientX), "move"), onEnd: () => cb.current.scrub(null, "end") });
  };

  const blockDown = (b, mode) => (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    cb.current.select({ kind: b.kind, id: b.id });
    if (locked) return;
    const L = live.current, sx = e.clientX, sy = e.clientY, sl = box.current.scrollLeft, st = box.current.scrollTop, scale = L.pps;
    const base = L.data, others = base.broll.filter((o) => o.id !== b.id);
    const top = Math.max(-1, ...base.broll.map((o) => o.spur)) + 1;
    const marks = [0, total, lastT.current, ...base.pieces.map((p) => p.o0), ...others.flatMap((o) => [o.t0, o.t1]),
      ...(base.caption && b.kind !== "caption" ? [base.caption.from, base.caption.until] : []),
      ...(base.socials && b.kind !== "socials" ? [base.socials.s0, base.socials.s1] : [])].filter((x) => x <= total + 0.001);
    const srcDur = b.kind === "broll" && !b.bild ? cb.current.sourceDuration(b.id) - (b.src_start || 0) : Infinity;
    let change = null;
    const onMove = (ev) => {
      const dx = ev.clientX - sx + box.current.scrollLeft - sl, dy = ev.clientY - sy + box.current.scrollTop - st;
      if (!change && Math.hypot(dx, dy) < 4) return; // erst ab ein paar Pixeln, sonst ist es ein Klick
      const reach = 7 / scale;
      const snap = ev.altKey ? null : (x) => {
        let hit = null;
        for (const m of marks) if (Math.abs(m - x) <= reach && (hit === null || Math.abs(m - x) < Math.abs(hit - x))) hit = m;
        return hit;
      };
      const { guide, ...times } = dragTimes(b, mode, dx / scale, { total, snap, srcDur });
      change = { kind: b.kind, id: b.id, ...times };
      if (b.kind === "socials") change.keepOutro = true;
      if (b.kind === "broll") change.thumb = b.src_start; // Vorschaubild erst nach dem Loslassen neu holen
      if (b.kind === "broll") change.spur = freeLane(mode === "move" ? clamp(b.spur - Math.round(dy / LANE), 0, top) : b.spur, change, others);
      setDrag({ key: b.kind + (b.id || ""), guide, t0: times.t0, t1: times.t1, pps: scale });
      cb.current.live(change);
    };
    track(e, { onMove, onEnd: (ok) => {
      setDrag(null);
      const same = change && change.t0 === b.t0 && change.t1 === b.t1 && (change.spur ?? 0) === (b.spur ?? 0) && change.mode === b.mode;
      cb.current.commit(ok && change && !same ? change : null);
      if (ok && !change) cb.current.show(b);
    } });
  };

  /** Clip-Anfang oder -Ende ziehen. Nach außen kommt mehr aus dem Original dazu; einrasten auf Wortgrenzen, Alt schaltet das ab. Klick: Schnitt-Lupe. */
  const trimDown = (cut) => (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (locked) return;
    const side = cut.rand === "start" ? "start" : "end", scale = live.current.pps, sx = e.clientX, P = data.pieces;
    const { clip, limit, words: load } = cb.current.trimInfo(side);
    let words = [], d = null, value = null, last = e;
    const show = (ev) => {
      last = ev;
      const dx = (ev.clientX - sx) / scale;
      if (d === null && Math.abs(dx * scale) < 4) return;
      d = side === "start" ? -dx : dx;
      value = trimEdge(side, d, clip, P, total, limit);
      if (!ev.altKey) {
        const near = words.map(([a, b]) => (side === "start" ? Math.max(0, a - 0.06) : b + 0.1)).filter((x) => Math.abs(x - value) < Math.max(0.12, 9 / scale)).sort((a, b) => Math.abs(a - value) - Math.abs(b - value))[0];
        if (near != null && (side === "start" ? near <= clip.end - 3 : near >= clip.start + 3 && near <= limit)) value = Math.round(near * 100) / 100;
      }
      const longer = side === "start" ? clip.start - value : value - clip.end; // im Original gemessen
      if (longer > 0) d = longer; else if (d > 0) d = 0;
      const heard = words.filter(([a, b]) => (longer > 0 ? (side === "start" ? a >= value - 0.02 && b <= clip.start + 0.2 : a >= clip.end - 0.2 && b <= value + 0.02) : false)).map((w) => w[2]).join(" ");
      const edge = side === "start" ? words.filter(([a]) => a >= value - 0.02).slice(0, 4) : words.filter(([, b]) => b <= value + 0.02).slice(-4);
      setTrim({ side, d, longer, text: heard, edge: edge.map((w) => w[2]).join(" "), pps: scale, len: value - clip.start });
      if (longer <= 0) cb.current.scrub(side === "start" ? (cut.o - d) : Math.max(0, total + d - 0.05), "move");
    };
    load.then((w) => { words = w; if (d !== null) show(last); });
    cb.current.scrub(lastT.current, "start");
    track(e, { still: true, onMove: show, onEnd: (ok) => {
      cb.current.scrub(null, "end");
      if (d === null) { if (ok) cb.current.openCut(cut); return; }
      const before = side === "start" ? clip.start : clip.end;
      if (!ok || value === before) return setTrim(null);
      cb.current.trim(side, value).then((good) => { if (!good) setTrim(null); });
    } });
  };
  useLayoutEffect(() => { if (trim?.side === "end" && trim.longer > 0) box.current.scrollLeft = box.current.scrollWidth; }, [trim]);

  const ticks = useMemo(() => {
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 58) || 600;
    return { step, list: Array.from({ length: Math.floor(dur / step + 1e-6) + 1 }, (_, i) => i * step) };
  }, [pps, dur]);

  const block = (b, cls, label, content) => {
    const w = (b.t1 - b.t0) * pps, key = b.kind + (b.id || "");
    const on = sel?.kind === b.kind && sel?.id === b.id;
    const outro = b.kind === "socials" && b.mode === "outro";
    return (
      <div key={key} data-id={b.id || b.kind} className={`tl-block ${cls} ${on ? "sel" : ""} ${w < NARROW ? "narrow" : ""} ${w < 16 ? "tiny" : ""} ${drag?.key === key ? "dragging" : ""}`}
        style={{ left: b.t0 * pps, width: Math.max(w, 5) }} title={drag ? undefined : `${label} · ${clock(b.t0)} bis ${clock(b.t1)} · ${sec(b.t1 - b.t0)}`}
        onPointerDown={blockDown(b, "move")} onDoubleClick={() => cb.current.open(b)}>
        {content}
        <span className="tl-name">{label}</span>
        {w > 110 && <span className="tl-len">{sec(b.t1 - b.t0)}</span>}
        {!locked && !outro && <span className="tl-grip l" onPointerDown={blockDown(b, "l")} />}
        {!locked && <span className="tl-grip r" onPointerDown={blockDown(b, "r")} />}
        {drag?.key === key && <span className="tl-tip">{clock(b.t0)} – {clock(b.t1)} · {sec(b.t1 - b.t0)}</span>}
      </div>
    );
  };
  const row = (cls, Icon, name, children, props = {}) => (
    <div className={`tl-row ${cls}`} {...props}>
      <div className="tl-label" title={props.title}><Icon size={13} /><span>{name}</span></div>
      <div className="tl-lane" style={{ width: dur * pps }}>{children}</div>
    </div>
  );

  const { caption, socials, broll, pieces, outro } = data;
  const lanesN = Math.max(-1, ...broll.map((b) => b.spur)) + 1;
  const jumps = pieces.length - 1 - (pieces[0]?.src === "teaser" ? 1 : 0);
  return (
    <div className={`tl ${drag ? "is-dragging" : ""} ${trim ? "is-trimming" : ""} ${trim?.side === "start" && trim.longer > 0 ? "grow-l" : ""}`} ref={box} style={{ "--grow": `${trim?.longer > 0 ? trim.d * pps : 0}px` }}>
      <div className="tl-body" ref={body} style={{ width: GUT + dur * pps + 20 + (trim?.side === "end" && trim.longer > 0 ? trim.d * pps : 0) }} onPointerDown={scrub}>
        <div className="tl-ruler">
          <div className="tl-label" />
          {ticks.list.filter((x) => (dur - x) * pps > 14).map((x) => <span key={x} className="tl-tick" style={{ left: GUT + x * pps }}>{ticks.step < 1 ? clock(x) : short(x)}</span>)}
        </div>
        {row("one c-cap", Type, "Caption", caption ? block({ kind: "caption", t0: caption.from, t1: caption.until }, "cap", "Caption")
          : <button className="tl-empty" onPointerDown={(e) => e.stopPropagation()} onClick={() => cb.current.open({ kind: "caption" })}>Caption einblenden</button>)}
        {data.texts?.length > 0 && row("one c-txt", MessageSquareText, "Texte", data.texts.map((x) => block({ kind: "text", id: x.id, t0: x.t0, t1: x.t1 }, "txt", x.text.replaceAll("*", ""))))}
        {data.zooms?.length > 0 && row("one c-zoom", ZoomIn, "Zooms", data.zooms.map((x) => block({ kind: "zoom", id: x.id, t0: x.t0, t1: x.t1 }, "zoom", x.langsam ? "Langsamer Zoom" : "Zoom")))}
        {(socials || data.look?.opts?.socials) && row("one c-soc", AtSign, "Socials", socials ? block({ kind: "socials", mode: socials.mode, t0: socials.s0, t1: Math.min(socials.s1, dur) }, "soc", socials.mode === "outro" ? "Abspann" : "Socials")
          : <button className="tl-empty" onPointerDown={(e) => e.stopPropagation()} onClick={() => cb.current.open({ kind: "socials" })}><span className="warn-text">Kanalnamen fehlen, hier eintragen</span></button>)}
        {row("subs c-sub", Subtitles, "Untertitel", <Subs subs={subs} pps={pps} cb={cb} sel={sel} locked={locked} track={track} body={body} />)}
        {lanesN > 0 && Array.from({ length: lanesN + 1 }, (_, i) => lanesN - i).map((n) => (
          <div key={`f${n}`} className={`tl-row foot c-foot ${n === lanesN ? "free" : ""}`} style={{ height: LANE }}>
            <div className="tl-label">{n === lanesN ? <span className="muted">+ Ebene</span> : n === 0 ? <><Film size={13} /><span>Bild & Footage</span></> : <span className="muted">Ebene {n + 1}</span>}</div>
            <div className="tl-lane" style={{ width: dur * pps }}>
              {broll.filter((b) => b.spur === n).map((b) => block({ ...b, kind: "broll" }, b.bild ? (b.file ? "img" : "img leer") : "vid", b.file ? nameOf(b) : `Bild fehlt: ${b.spiel || nameOf(b)}`,
                !b.file ? <span className="tl-thumb"><ImagePlus size={11} /></span> : <span className="tl-thumb" style={{ backgroundImage: `url("${b.bild ? mediaUrl(b.file) : frameUrl(b.file, b.thumb ?? b.src_start)}")` }}>{b.bild ? <ImageIcon size={11} /> : <Film size={11} />}</span>))}
            </div>
          </div>
        ))}
        {row("video c-video", Clapperboard, "Video", <>
          {pieces.map((p, i) => (
            <div key={i} className={`tl-piece ${p.src}`} {...(p.src === "teaser" ? { title: "Einstieg. Klicken zum Nachstellen.", onPointerDown: (e) => e.stopPropagation(), onClick: () => cb.current.openCut(data.cuts.find((c) => c.rand === "einstieg")) } : {})} style={{ left: p.o0 * pps, width: Math.max(1, (p.o1 - p.o0) * pps - 1.5) }}>
              {!data.zooms?.length && p.zooms.map(([a, b], j) => <span key={j} className="tl-zoom" style={{ left: (a - p.o0) * pps, width: (b - a) * pps }} />)}
              {p.src === "teaser" && (p.o1 - p.o0) * pps > 50 && <span className="tl-name">Einstieg</span>}
            </div>
          ))}
          {(data.cuts || []).filter((c) => c.rand !== "einstieg").map((c) => {
            const id = cutId(c), len = c.b - c.a, on = sel?.kind === "cut" && findCut(data.cuts, sel.id) === c;
            if (c.rand) return (
              <button key={id} data-cut={id} className={`tl-edge ${c.rand} ${on ? "sel" : ""}`} style={{ left: c.o * pps }} disabled={locked} aria-label={c.rand === "start" ? "Anfang des Clips" : "Ende des Clips"}
                title={trim ? undefined : `${c.rand === "start" ? "Anfang" : "Ende"} des Clips: ziehen macht ihn kürzer oder länger, klicken stellt ihn bildgenau ein`}
                onPointerDown={trimDown(c)} onKeyDown={(e) => { if (e.key === "Enter") cb.current.openCut(c); }} />
            );
            return <button key={id} data-cut={id} className={`tl-seam ${c.art} ${len < 0.02 ? "bare" : ""} ${on ? "sel" : ""}`} style={{ left: c.o * pps }}
              onPointerDown={(e) => e.stopPropagation()} onClick={() => cb.current.openCut(c)}
              title={`${{ ki: "Von der KI gestrichen", wort: "Füllwort oder Doppler geschnitten", pause: "Pause geschnitten", hand: "Eigener Schnitt" }[c.art]}${len >= 0.02 ? ` (${sec(len)})` : ""}. Klicken zum Nachstellen.`}>{c.art === "ki" && <Scissors size={10} />}</button>;
          })}
          {outro > 0 && <div className="tl-piece outro" style={{ left: total * pps, width: outro * pps }} />}
        </>, { title: `Video mit ${jumps} Schnitten` })}
        {trim && (() => {
          const o = trim.side === "start" ? (pieces.find((p) => p.src === "main")?.o0 || 0) : total, w = Math.abs(trim.d) * pps, more = trim.longer > 0;
          const left = GUT + (more ? o * pps : trim.side === "start" ? o * pps : o * pps - w);
          return <div className={`tl-trim ${trim.side} ${more ? "more" : "less"}`} style={{ left, width: w }}>
            {more && <span className="tl-trim-text">{trim.text}</span>}
            <span className="tl-tip"><b>{more ? "+" : "−"}{sec(Math.abs(trim.longer))}</b>{trim.edge && <> · {trim.side === "start" ? "beginnt mit" : "endet mit"} „{trim.edge}“</>}</span>
          </div>;
        })()}
        {drag?.guide != null && <div className="tl-guide" style={{ left: GUT + drag.guide * pps }} />}
        <div className="tl-head" ref={playhead} style={{ transform: `translateX(${GUT + lastT.current * pps}px)` }} />
      </div>
    </div>
  );
}

/** Untertitelzeilen: Kanten ziehen macht sie länger oder kürzer, Doppelklick öffnet das Textfeld im Bild, Lücken lassen sich füllen. */
const Subs = memo(function Subs({ subs, pps, cb, sel, locked, track, body }) {
  const [drag, setDrag] = useState(null); // {id, t: {id: [t0, t1]}}, samt Nachbarn; bleibt stehen, bis die neuen Daten da sind
  useEffect(() => setDrag(null), [subs]);
  const down = (l, mode) => (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    cb.current.select({ kind: "sub", id: l.id });
    if (locked) return;
    const left = body.current.getBoundingClientRect().left, x0 = e.clientX - left, len = l.t1 - l.t0, min = Math.min(len, 0.3);
    let now = null;
    const onMove = (ev) => {
      const d = (ev.clientX - body.current.getBoundingClientRect().left - x0) / pps;
      if (!now && Math.abs(d * pps) < 4) return;
      let { t0, t1 } = l;
      const { left: a, right: b } = l; // Nachbarzeilen geben nach, bis sie nur noch 0,3 s haben
      if (mode === "l") t0 = Math.min(l.t1 - min, Math.max(a ? Math.min(l.prev, a.t0 + 0.3) : l.prev, l.t0 + d));
      else if (mode === "r") t1 = Math.max(l.t0 + min, Math.min(b ? Math.max(l.next, b.t1 - 0.3) : l.next, l.t1 + d));
      else { t0 = Math.min(l.next - len, Math.max(l.prev, l.t0 + d)); t1 = t0 + len; }
      now = [[l, { t0, t1 }]];
      if (a && t0 < a.t1 - 0.001) now.push([a, { t1: t0 }]);
      if (b && t1 > b.t0 + 0.001) now.push([b, { t0: t1 }]);
      setDrag({ id: l.id, on: true, t: Object.fromEntries(now.map(([x, c]) => [x.id, { t0: x.t0, t1: x.t1, ...c }])) });
      cb.current.scrub(mode === "r" ? t1 - 0.02 : t0, "move");
    };
    cb.current.scrub(l.t0 + 0.02, "start");
    track(e, { onMove, onEnd: async (ok) => {
      cb.current.scrub(null, "end");
      if (!ok || !now) return setDrag(null);
      setDrag((x) => ({ ...x, on: false }));
      if (!(await cb.current.moveLine(now))) setDrag(null);
    } });
  };
  return <>
    {!locked && subs.gaps.map(([a, b]) => (
      <button key={`g${a}`} className="tl-sub-gap" style={{ left: a * pps, width: (b - a) * pps - 2 }} title="Hier steht kein Untertitel. Klicken, um Text einzutragen."
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => {
          const x = e.detail && b - a > 3 ? a + (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps : a; // lange Lücke: an der geklickten Stelle
          cb.current.addLine(Math.min(x, b - 0.6 > a ? b - 0.6 : a), b);
        }}>{(b - a) * pps > 16 && <Plus size={11} />}</button>
    ))}
    {subs.lines.map((l) => {
      const d = drag?.t[l.id] || l, w = (d.t1 - d.t0) * pps, on = sel?.kind === "sub" && sel.id === l.id;
      return (
        <div key={l.id + l.t0} className={`tl-sub ${on ? "sel" : ""} ${l.zeile ? "own" : ""} ${w < 26 ? "tight" : ""}`} style={{ left: d.t0 * pps, width: Math.max(2, w - 2) }}
          title={drag ? undefined : `${l.text} (Kanten ziehen: länger oder kürzer, Doppelklick: Text ändern)`} onPointerDown={down(l, "m")} onDoubleClick={() => cb.current.editLine(l)}>
          {w > 34 && <span>{l.text}</span>}
          {!locked && <><i className="l" onPointerDown={down(l, "l")} /><i className="r" onPointerDown={down(l, "r")} /></>}
          {drag?.on && drag.id === l.id && <span className="tl-tip">{sec(d.t1 - d.t0)}</span>}
        </div>
      );
    })}
  </>;
});

export default memo(Timeline);
