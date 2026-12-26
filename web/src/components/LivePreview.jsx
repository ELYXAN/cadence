import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Film, ImagePlus, Loader2, Minus, Pause, Play, Plus, Redo2, Scissors, SkipBack, StepBack, StepForward, Trash2, Type, Undo2, Volume2, VolumeX, X, ZoomIn } from "lucide-react";
import { api } from "../api.js";
import { mix, place, state } from "../subMotion.js";
import { drawBild, whooshes } from "../bildAnim.js";
import { applyChange, cutId, findCut, subBlocks } from "../timeline.js";
import SchnittLupe from "./SchnittLupe.jsx";
import { Box, cropColor, snapper } from "./Masks.jsx";
import Timeline, { clock } from "./Timeline.jsx";

// Live-Vorschau im Clip-Studio: setzt den fertigen Short im Browser zusammen – ohne Rendern.
// Daten kommen von /api/jobs/<id>/clips/<n>/preview (cadence/preview.py, gleiche Schnittlogik wie der Renderer):
// Zeitachse (welche Stelle der Quelle wann läuft), Wörter, Maske, Untertitel-Look, B-Roll, Caption, Socials, Balken.
// Drei Video-Elemente spielen reihum (Stück i läuft in Element i % 3), die nächsten beiden Stücke stehen schon bereit. Ist ein Bild noch nicht
// geladen, bleibt das letzte stehen (Firefox zeichnet sonst nichts, also Schwarz). Untertitel-Animationen sind den
// Kurven aus cadence/submotion.py nachgebaut (../subMotion.js).

const W = 540;
const H = 960;
const SLOTS = 3;
const PRE = 0.5; // so lange vor dem Schnitt läuft das nächste Stück schon stumm mit (s)
const K = W / 1080; // Canvas ↔ 1080×1920
const SIZES = { klein: 66, mittel: 84, gross: 104 };
const baseSize = (sub) => (SIZES[sub.size] || 84) * (sub.scale || 1);
const FONT_SCALE = { Anton: 1.22, Impact: 1.15 };
const OWN_FONTS = ["Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black"];
const CLEAN_FONTS = ["Montserrat Black", "Inter Black", "Montserrat ExtraBold", "Segoe UI Black", "Bahnschrift"];

const lerp = (a, b, x) => a + (b - a) * Math.min(1, Math.max(0, x));
// ASS-Größe → Browser-Em: libass misst an der Zeilenhöhe der Schrift (Faktor je Schrift vom Backend, look.font_ratios)
let RATIO = {};
const fontStr = (family, px) => `${OWN_FONTS.includes(family) ? "normal" : "bold"} ${px * (RATIO[family] || 0.82)}px "${family}"`;

// ---------------------------------------------------------------- Schriften (eigene aus cadence/fonts)
const loaded = new Set();
function useFonts(fonts) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let alive = true;
    Object.entries(fonts || {}).forEach(([name, file]) => {
      if (loaded.has(name)) return;
      loaded.add(name);
      const face = new FontFace(name, `url(/api/fonts/${encodeURIComponent(file)})`);
      face.load().then((f) => { document.fonts.add(f); if (alive) setV((n) => n + 1); }).catch(() => loaded.delete(name));
    });
    return () => { alive = false; };
  }, [fonts]);
  return v;
}

function useImages(urls) {
  const [imgs, setImgs] = useState({});
  useEffect(() => {
    urls.forEach((u) => {
      if (!u || imgs[u]) return;
      const im = new Image();
      im.onload = () => setImgs((m) => ({ ...m, [u]: im }));
      im.src = u;
    });
  }, [urls.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  return imgs;
}

// ---------------------------------------------------------------- Untertitel: Einblendungen wie subtitles.py
const CONT = /^([.,]\d|[^\p{L}\p{N}_]+$)/u;
const HYPHEN = /^-(?=\p{L})/u; // „-Karten“ nach „Pokémon“: Bindestrich ans vordere Wort, wie merge_fragments in subtitles.py
function mergeFragments(words) {
  const out = [];
  for (const w of words) {
    if (out.length && w.zeile !== out[out.length - 1].zeile) out.push({ ...w }); // von Hand gesetzte Zeilen bleiben für sich (untertitel.py)
    else if (out.length && CONT.test(w.word.trim())) {
      const p = out[out.length - 1];
      const frag = w.word.trim().startsWith("%") && p.word.endsWith("%") ? w.word.trim().slice(1) : w.word;
      out[out.length - 1] = { ...p, word: p.word + frag, raw: `${p.raw || p.word} ${w.word}`, end: Math.max(p.end, w.end) };
    } else if (out.length && HYPHEN.test(w.word.trim()) && /[\p{L}\p{N}_-]$/u.test(out[out.length - 1].word.trim())) {
      const p = out[out.length - 1], word = w.word.trim();
      out[out.length - 1] = { ...p, word: `${p.word.trim().replace(/-+$/, "")}-`, raw: p.raw || p.word, next: { raw: word, src: w.src } };
      out.push({ ...w, word: word.slice(1), raw: word });
    } else out.push({ ...w });
  }
  return out;
}
function chunkWords(words, max) {
  const chunks = [];
  let cur = [];
  for (const w of mergeFragments(words)) {
    const last = cur[cur.length - 1];
    if (cur.length && (cur.length >= max || w.start - last.end > 0.6 || /[.!?]$/.test(last.word.trim()) || !!w.teaser !== !!last.teaser || w.zeile !== last.zeile)) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}
const clipText = (w) => w.trim().replace(/[,.;:]+$/, "").toUpperCase();

/** Vorbereitete Einblendungen (abhängig von Wörtern, Look und Schrift-Metriken). */
function buildSubs(words, sub, measure, colors) {
  const anim = sub.animation || "bunt";
  const opts = { anim, width: W, colors, highlight: sub.highlight || (anim === "clean" ? "#FFD21F" : "#FFE500"), emphasis: sub.emphasis_color || "#FF3B5C" };
  const lineOf = (words_) => ({ start: words_[0].start, end: words_[words_.length - 1].end, words: words_ });
  if (anim === "bunt") {
    const font = sub.font || "Montserrat Black";
    const size = baseSize(sub) * 1.35 * (FONT_SCALE[font] || 1) * K;
    const ws = mergeFragments(words).map((w) => ({ ...w, t: clipText(w.word) })).filter((w) => w.t); // erst zusammenfügen, sonst fehlt „%“ bei „20“ + „%“
    const space = measure(" ", font, size) * 1.9;
    const maxW = W - 140 * K;
    const chunks = [];
    for (const ch of chunkWords(ws, Math.max(2, Math.min(4, sub.words || 3)))) {
      let cur = [], cw = 0;
      for (const w of ch) {
        const ww = measure(w.t, font, size) * 1.1;
        if (cur.length && cw + ww > maxW) { chunks.push(cur); cur = []; cw = 0; }
        cur.push(w);
        cw += ww + space;
      }
      if (cur.length) chunks.push(cur);
    }
    return { font, size, outline: Math.max(5 * K, size / 11), shadow: Math.max(3 * K, size / 16), shadowAlpha: 0.41,
      lines: place(chunks.map((c) => lineOf(c)), { ...opts, size, space, maxW: W * 9, measure: (t) => measure(t, font, size) }) };
  }
  if (anim === "clean") {
    const font = CLEAN_FONTS.includes(sub.font) ? sub.font : CLEAN_FONTS[0];
    const size = baseSize(sub) * 1.3 * K;
    const max = Math.max(1, Math.min(2, sub.words || 2));
    const chunks = [];
    for (const ch of chunkWords(words, max)) {
      let cur = [];
      for (const w of ch) {
        if (w.em) { if (cur.length) chunks.push(cur); chunks.push([w]); cur = []; } else cur.push(w);
      }
      if (cur.length) chunks.push(cur);
    }
    const lines = chunks.map((ch) => ({ ...lineOf(ch), src: ch, words: [{ t: ch.map((w) => clipText(w.word)).join(" ").trim(), start: ch[0].start, em: ch.length === 1 && ch[0].em }] }))
      .filter((l) => l.words[0].t);
    return { font, size, outline: Math.max(2 * K, size / 30), shadow: Math.max(3 * K, size / 14), shadowAlpha: 0.44,
      lines: place(lines, { ...opts, size, space: 0, maxW: W * 9, measure: (t) => measure(t, font, size) }) };
  }
  const font = sub.font || "Montserrat Black";
  const size = baseSize(sub) * K;
  const lines = chunkWords(words, Math.max(1, Math.min(6, sub.words || 3)))
    .map((ch) => ch.map((w) => ({ ...w, t: sub.uppercase ? w.word.trim().toUpperCase() : w.word.trim() })).filter((w) => w.t)).filter((ch) => ch.length).map(lineOf);
  return { font, size, outline: Math.max(4 * K, size / 10), shadow: Math.max(2 * K, size / 22), shadowAlpha: 0.61,
    lines: place(lines, { ...opts, size, space: measure(" ", font, size) * 1.9, maxW: W - 120 * K, measure: (t) => measure(t, font, size) }) };
}

function drawText(ctx, text, x, y, { font, size, color = "#fff", outline, shadow, shadowAlpha = 0.4, scale = 1, rot = 0, alpha = 1 }) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.font = fontStr(font, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  if (shadow) {
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${shadowAlpha})`;
    ctx.strokeStyle = `rgba(0,0,0,${shadowAlpha})`;
    ctx.lineWidth = outline * 2;
    ctx.strokeText(text, shadow, shadow);
    ctx.fillText(text, shadow, shadow);
    ctx.restore();
  }
  if (outline) {
    ctx.strokeStyle = "#000";
    ctx.lineWidth = outline * 2;
    ctx.strokeText(text, 0, 0);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawSubs(ctx, S, t, y) {
  const line = S?.lines.find((l) => t >= l.t0 && t < l.t1);
  if (!line) return;
  // aktives Wort zuletzt, es liegt über den Nachbarn
  const on = (i) => t >= i.a && t < i.b;
  for (const i of [...line.items].sort((a, b) => on(a) - on(b))) {
    if (t < i.show) continue;
    const [dx, dy, scale, rot, c, alpha] = state(i, t);
    drawText(ctx, i.text, W / 2 + dx, y + dy, { ...S, color: mix(i.idle, i.on, c), scale, rot: -rot, alpha }); // ASS dreht gegen den Uhrzeigersinn
  }
}

// ---------------------------------------------------------------- Komponente

/** Einblendung zeichnen, gleiche Regeln wie einblendung.frames im Backend: aufploppen, hochzählen, verschwinden. */
function drawOverlay(ctx, x, time, { rein, raus, zaehlen }, imgs) {
  const n = Math.floor((time - x.t0) * 60 + 0.01), left = Math.ceil((x.t1 - time) * 60 - 0.01);
  const img = imgs[x.srcs[Math.min(Math.floor(n / zaehlen), x.srcs.length - 1)]];
  if (!img) return;
  const [z, alpha] = left <= raus.length ? raus[raus.length - left] : rein[Math.min(n, rein.length - 1)];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate((x.x + x.w / 2) * K, (x.y + x.h / 2) * K);
  ctx.drawImage(img, (-x.w * z * K) / 2, (-x.h * z * K) / 2, x.w * z * K, x.h * z * K);
  ctx.restore();
}

/** `dock`: Element unter der Vorschau, in dem Bedienleiste und Zeitleiste liegen. `sel`: gewähltes Element {kind, id}.
 *  `onChange(change)`: Ergebnis eines Ziehens (siehe timeline.js applyChange, dazu kind "box"). `timeRef.current` = aktuelle Zeit. */
export default function LivePreview({ jobId, data, sourceUrl, mediaUrl, initialTime = 0, timeRef, dock, sel, setSel, locked, busy, clip, onCut, onSplit, onTrim, limit, onAddText, onAddZoom, onChange, onOpen, onRemove, onAddImage, onFillImage, onAddFootage, onUndo, onRedo, canUndo, canRedo, onEditLine, onLine, edit, md, source, onTextFrame, children }) {
  const canvas = useRef(null);
  const videos = useRef([]);
  const frame = useRef(null); // letztes fertig geladenes Quellbild
  const spare = useRef(null); // Zwischenspeicher für das nächste
  const brollRefs = useRef({});
  const st = useRef({ idx: 0, startsUntil: 0, clock: null, t: initialTime, playing: false, outroAt: 0 });
  const [t, setT] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [live, setLive] = useState(null); // laufende Änderung beim Ziehen (Zeitleiste oder Rahmen im Bild)
  const view = useMemo(() => applyChange(data, live), [data, live]);
  const fontsV = useFonts(data?.fonts);
  const pieces = data?.pieces || [];
  const total = data?.total || 0;
  const soc = view?.socials;
  const outro = view?.outro || 0;
  const dur = total + outro;
  // Während des Ziehens gelten die Werte aus `ov`, bis die neuen Daten vom Server da sind
  const [ov, setOv] = useState({});
  useEffect(() => setOv({}), [data]);
  const after = useRef(null); // Clip-Rand gezogen: Sprung zur Stelle, sobald die neuen Daten da sind
  const look = useMemo(() => ({ ...(data?.look || {}), subtitles: { ...(data?.look?.subtitles || {}), ...ov.sub } }), [data, ov.sub]);
  const mask = md?.mask || data?.look?.mask; // Arbeitsstand aus dem Schritt „Layout“ (MaskStudio.useMaskDraft)
  const stage = useRef(null);
  const maskUrl = (name) => (name && look.mask_dir ? `/api/jobs/${encodeURIComponent(jobId)}/maskfile/${look.mask_dir}/${encodeURIComponent(name)}` : null);
  const imageUrls = useMemo(() => [
    mask?.background?.type === "image" ? maskUrl(mask.background.image) : null,
    ...(mask?.layers || []).filter((l) => l.type === "image").map((l) => maskUrl(l.file)),
    data?.caption?.src, ...(data?.texts || []).flatMap((x) => x.srcs),
  ].filter(Boolean), [mask, look.mask_dir, data?.caption?.src, data?.texts]); // eslint-disable-line react-hooks/exhaustive-deps
  const imgs = useImages(imageUrls);

  const vids = () => videos.current;
  const slot = (i) => videos.current[i % SLOTS];
  const cur = () => slot(st.current.idx);
  const loadedAt = (v, time) => v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - time) < 0.12;
  const idxAt = useCallback((time) => {
    let i = 0;
    pieces.forEach((p, j) => { if (p.o0 <= time + 1e-3) i = j; });
    return i;
  }, [pieces]);
  const srcAt = (i, time) => { const p = pieces[i]; return Math.min(p.end - 0.01, p.start + Math.max(0, time - p.o0)); };
  const preloadNext = () => {
    for (let n = st.current.idx + 1; n < Math.min(pieces.length, st.current.idx + SLOTS); n += 1) {
      const target = srcAt(n, pieces[n - 1].o1), v = slot(n);
      if (!v) continue;
      // etwas vor dem Schnittpunkt bereitstellen, damit es in Fahrt kommen kann (bei kurzen Stücken weniger)
      const rest = pieces[n - 1].end - (n - 1 === st.current.idx ? cur().currentTime : pieces[n - 1].start);
      const at = Math.max(0, target - Math.min(PRE, Math.max(0, rest - 0.2)));
      if (v.currentTime < target - PRE - 0.04 || v.currentTime > at + 0.04) v.currentTime = at;
    }
  };

  // Untertitel-Einblendungen (neu bei anderen Wörtern/Look/Schriften)
  const subs = useMemo(() => {
    if (!data) return null;
    RATIO = data.font_ratio || {};
    const c = document.createElement("canvas").getContext("2d");
    const measure = (text, font, size) => { c.font = fontStr(font, size); return c.measureText(text).width; };
    return buildSubs(data.words, look.subtitles || {}, measure, data.bunt_colors || ["#FFE600"]);
  }, [data, look, fontsV]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = useRef(null), zoomer = useRef(null);
  const seek = useCallback((time, quick = false) => { // quick: beim Ziehen des Playheads nichts vorladen
    const s = st.current;
    const tt = Math.max(0, Math.min(time, Math.max(0, dur - 0.02)));
    s.t = tt;
    if (!pieces.length || !cur()) return;
    const before = cur();
    s.waitFrom = 0;
    vids().forEach((v) => { if (v !== before) v.pause(); v.playbackRate = 1; }); // Anlauf abbrechen
    s.clock = null;
    if (tt >= total) {
      s.idx = pieces.length - 1;
      cur().currentTime = pieces[s.idx].end - 0.05;
      s.outroAt = performance.now() - (tt - total) * 1000;
    } else {
      s.idx = idxAt(tt);
      cur().currentTime = srcAt(s.idx, tt);
      if (!quick) preloadNext();
    }
    if (cur() !== before) { // anderes Stück, anderes Element: Wiedergabe mitnehmen
      before.pause();
      before.muted = true;
      cur().muted = muted;
      if (s.playing && tt < total) cur().play().catch(() => {});
    }
    s.startsUntil = performance.now() + 700;
    setT(tt);
  }, [pieces, total, dur, idxAt, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  const pause = useCallback(() => {
    st.current.playing = false;
    vids().forEach((v) => v?.pause());
    Object.values(brollRefs.current).forEach((v) => v?.pause?.());
    setPlaying(false);
  }, []);
  const play = useCallback(() => {
    const s = st.current;
    if (s.scrub != null) { const x = s.scrub; s.scrub = null; seek(x); }
    if (s.t >= dur - 0.05) seek(0);
    s.playing = true;
    s.clock = null;
    s.startsUntil = performance.now() + 700;
    setPlaying(true);
    if (s.t >= total) { s.outroAt = performance.now() - (s.t - total) * 1000; return; }
    vids().forEach((v) => { v.muted = true; });
    cur().muted = muted;
    cur().play().catch(() => {});
  }, [dur, total, seek, muted]);

  // anderer Schnitt: Position halten. Alles andere (Look, Einblendungen, Zeiten) ändert sich, ohne die Wiedergabe zu stören
  const cutSig = JSON.stringify([pieces, total]);
  useEffect(() => {
    if (!data) return;
    const wasPlaying = st.current.playing;
    if (wasPlaying) pause();
    seek(Math.min(st.current.t, Math.max(0, dur - 0.05)));
  }, [cutSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cur()) cur().muted = muted; }, [muted]);
  useEffect(() => () => pause(), [pause]);

  // Playhead ziehen: hält an, zeigt laufend Bilder (immer erst das nächste, wenn das letzte da ist), spielt danach weiter
  const scrub = (time, phase) => {
    const s = st.current;
    if (phase === "start") { s.resume = s.playing; if (s.playing) pause(); }
    if (time !== null) { s.t = Math.max(0, Math.min(time, dur - 0.02)); s.scrub = s.t; }
    if (phase === "end") { s.scrub = null; seek(s.t); if (s.resume) play(); s.resume = false; }
  };

  // Whooshs der Bilder während der Wiedergabe (im fertigen Short mischt sie cadence/bildanim.py dazu)
  const woosh = useMemo(() => whooshes(view?.broll), [view?.broll]);
  const sounds = useRef({});
  useEffect(() => { woosh.forEach(({ url }) => { sounds.current[url] ||= Object.assign(new Audio(url), { preload: "auto" }); }); }, [woosh]);
  const lastT = useRef(0);
  const ring = (now) => {
    const from = lastT.current;
    lastT.current = now;
    if (!st.current.playing || muted || now <= from || now - from > 0.3) return;
    for (const x of woosh) if (x.at > from - 0.001 && x.at <= now) {
      const a = sounds.current[x.url].cloneNode();
      a.volume = Math.min(1, x.volume);
      a.play().catch(() => {});
    }
  };

  // Wiedergabe + Zeichnen
  useEffect(() => {
    let raf, lastUi = 0;
    const loop = (now) => {
      const s = st.current;
      if (s.scrub != null) {
        const x = s.scrub;
        if (cur() && !cur().seeking) { s.scrub = null; seek(x, true); } else if (now - lastUi > 50) { lastUi = now; setT(s.t); }
      }
      if (s.playing && pieces.length) {
        if (s.t < total) {
          const p = pieces[s.idx], v = cur();
          // Firefox meldet die Zeit nur in groben Schritten: dazwischen mit der Uhr weiterlaufen, damit Untertitel gleichmäßig gleiten
          const raw = v.currentTime, c = s.clock;
          if (!c || v.paused || Math.abs(raw - c.t) > 0.15) s.clock = { t: raw, at: now };
          else {
            const next = c.t + (now - c.at) / 1000;
            s.clock = { t: Math.max(c.t, Math.min(next + (raw - next) * 0.08, raw + 0.08)), at: now };
          }
          let time = p.o0 + (Math.min(s.clock.t, p.end) - p.start);
          // erst nachladen, wenn das neue Stück läuft: gleichzeitiges Suchen hält es sonst an
          if (s.preload && v.currentTime > p.start + 0.25) { s.preload = false; preloadNext(); }
          time = Math.max(time, p.o0);
          // Anlauf: nächstes Stück stumm mitlaufen lassen und übers Tempo so steuern, dass es genau am Schnitt am Ziel ist
          const o1 = s.idx + 1 < pieces.length ? slot(s.idx + 1) : null;
          if (o1 && !v.paused && o1.readyState >= 2 && !o1.seeking) {
            const left = p.end - v.currentTime, togo = srcAt(s.idx + 1, p.o1) - o1.currentTime;
            if (o1.paused) {
              if (togo > 0.05 && left <= togo + 0.15) { o1.muted = true; o1.playbackRate = 1; o1.play().catch(() => {}); }
            } else {
              const rate = left > 0.06 ? Math.min(2, Math.max(0.5, togo / left)) : 1;
              if (Math.abs(rate - o1.playbackRate) > 0.08) o1.playbackRate = rate;
            }
          }
          if (v.currentTime >= p.end - 1 / 60 || v.ended) {
            const n = s.idx + 1;
            if (n < pieces.length) {
              const o = slot(n);
              const target = srcAt(n, p.o1);
              v.pause(); // nicht in die herausgeschnittene Stelle weiterlaufen
              s.waitFrom = s.waitFrom || now;
              if (loadedAt(o, target) || now - s.waitFrom > 3000) {
                o.playbackRate = 1;
                o.muted = muted;
                o.play().catch(() => {});
                v.muted = true;
                s.idx = n;
                s.startsUntil = performance.now() + 700;
                s.clock = null;
                s.waitFrom = 0;
                s.preload = true;
              } else if (!o.seeking && Math.abs(o.currentTime - target) > 0.12) o.currentTime = target;
              time = p.o1;
            } else {
              v.pause();
              time = total;
              s.outroAt = now;
            }
          }
          s.t = Math.min(time, total);
          ring(s.t);
          if (s.t >= total && !(data?.outro > 0)) { pause(); s.t = dur; }
        } else {
          s.t = total + (now - s.outroAt) / 1000;
          if (s.t >= dur) { s.t = dur; pause(); }
        }
        if (now - lastUi > 66) { lastUi = now; setT(s.t); }
      }
      if (timeRef) timeRef.current = s.t;
      head.current?.(s.t, s.playing);
      draw(s.t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }); // jedes Rendern: aktuelle Daten im Loop

  const draw = (time) => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !data) return;
    ctx.save();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    const live = cur();
    // Firefox liefert beim Anlaufen nach einem Schnitt kurz Schwarz: solche Bilder verwerfen, das letzte bleibt stehen
    const starting = st.current.playing && performance.now() < st.current.startsUntil;
    if (live?.readyState >= 2 && !live.seeking) {
      // erst in den Zwischenspeicher, dann genau diese Kopie prüfen: Firefox kann beim nächsten Zugriff schon ein anderes Bild liefern
      const f = spare.current || document.createElement("canvas");
      if (f.width !== live.videoWidth || f.height !== live.videoHeight) { f.width = live.videoWidth; f.height = live.videoHeight; }
      const fx = f.getContext("2d");
      fx.clearRect(0, 0, f.width, f.height);
      fx.drawImage(live, 0, 0);
      if (starting && frame.current && isBlack(f)) spare.current = f;
      else { spare.current = frame.current; frame.current = f; }
    }
    const v = frame.current;
    const vw = v?.width, vh = v?.height;
    const s = st.current;
    const piece = pieces[s.idx];
    const src = source?.current; // Quellbild im Schritt „Layout“ (SourceStage) läuft mit
    if (src && vw) {
      Object.assign(src, { t: live.currentTime, w: vw, h: vh });
      const sc = src.canvas;
      if (sc) {
        const h = Math.round((sc.width * vh) / vw);
        if (sc.height !== h) sc.height = h;
        sc.getContext("2d").drawImage(v, 0, 0, sc.width, sc.height);
      }
    }
    if (vw && mask) {
      const z = zoomAt(piece, time, data.zoom?.staerke), zoomed = z > 1;
      const areas = data.zoom?.areas || []; // Facecam-Felder; leer = ganzes Bild
      if (zoomed && !areas.length) {
        ctx.translate(W / 2, H / 2); ctx.scale(z, z); ctx.translate(-W / 2, -H / 2);
      }
      const bg = mask.background || {};
      if (bg.type === "color") { ctx.fillStyle = bg.color || "#000"; ctx.fillRect(0, 0, W, H); } else if (bg.type === "image" && imgs[maskUrl(bg.image)]) {
        drawCover(ctx, imgs[maskUrl(bg.image)], 0, 0, W, H);
      } else {
        ctx.save(); ctx.filter = "blur(16px)"; drawCover(ctx, v, -20, -20, W + 40, H + 40); ctx.restore();
      }
      for (const l of mask.layers.filter((x) => x.type === "crop")) {
        const [sx, sy, sw, sh] = [l.src[0] * vw, l.src[1] * vh, l.src[2] * vw, l.src[3] * vh];
        const [dx, dy, dw, dh] = [l.dst[0] * W, l.dst[1] * H, l.dst[2] * W, l.dst[3] * H];
        if (l.fit === "contain") {
          const k = Math.min(dw / sw, dh / sh);
          ctx.drawImage(v, sx, sy, sw, sh, dx + (dw - sw * k) / 2, dy + (dh - sh * k) / 2, sw * k, sh * k);
        } else {
          const ta = dw / dh;
          let cx = sx, cy = sy, cw = sw, chh = sh;
          if (sw / sh > ta) { cw = sh * ta; cx = sx + (sw - cw) / 2; } else { chh = sw / ta; cy = sy + (sh - chh) / 2; }
          ctx.drawImage(v, cx, cy, cw, chh, dx, dy, dw, dh);
        }
      }
      if (zoomed) for (const a of areas) { // wie render._zoom_filter: Feld vergrößert an dieselbe Stelle zurücklegen
        const [ax, ay, aw, ah] = a.map((n) => n * K), [px, py] = data.zoom.anchor;
        ctx.drawImage(ctx.canvas, ax + aw * (1 - 1 / z) * px, ay + ah * (1 - 1 / z) * py, aw / z, ah / z, ax, ay, aw, ah);
      }
    }
    ctx.restore();
    // Bild-Ebenen der Maske (stehen bei Zooms ruhig)
    for (const l of (mask?.layers || []).filter((x) => x.type === "image")) {
      const im = imgs[maskUrl(l.file)];
      if (!im) continue;
      const [dx, dy, dw, dh] = [l.dst[0] * W, l.dst[1] * H, l.dst[2] * W, l.dst[3] * H];
      const k = Math.min(dw / im.width, dh / im.height);
      ctx.drawImage(im, dx + (dw - im.width * k) / 2, dy + (dh - im.height * k) / 2, im.width * k, im.height * k);
    }
    // B-Roll
    for (const b of view.broll || []) {
      const el = brollRefs.current[b.id];
      const inside = time >= b.t0 && time < b.t1;
      if (el && !b.bild) {
        if (inside) {
          const want = b.src_start + (time - b.t0);
          if (!el.seeking && Math.abs(el.currentTime - want) > (s.playing ? 0.3 : 0.04)) el.currentTime = want;
          if (s.playing && el.paused) el.play().catch(() => {});
          if (!s.playing && !el.paused) el.pause();
        } else {
          if (!el.paused) el.pause();
          if (time < b.t0 && !el.seeking && el.readyState >= 1 && Math.abs(el.currentTime - b.src_start) > 0.04) el.currentTime = b.src_start; // bereitstellen
        }
      }
      if (b.bild && (b.anim || !b.file)) {
        if (inside && (!b.file || el?.naturalWidth)) drawBild(ctx, b, b.file ? el : null, time, W, H, K, !s.playing && ((sel?.kind === "broll" && sel.id === b.id) || !b.file));
        continue;
      }
      const [ew, eh] = b.bild ? [el?.naturalWidth, el?.naturalHeight] : [el?.videoWidth, el?.videoHeight];
      if (!inside || !ew || (!b.bild && el.readyState < 2)) continue;
      const fade = Math.min(0.2, (b.t1 - b.t0) / 3);
      ctx.save();
      // Ausgewählt und angehalten voll zeigen: am Anfang wäre es wegen der Blende sonst unsichtbar
      ctx.globalAlpha = !s.playing && sel?.kind === "broll" && sel.id === b.id ? 1 : Math.min(1, (time - b.t0) / fade, (b.t1 - time) / fade);
      const [dx, dy, dw, dh] = [b.box[0] * W, b.box[1] * H, b.box[2] * W, b.box[3] * H];
      if (b.fit === "contain") {
        const k = Math.min(dw / ew, dh / eh);
        ctx.drawImage(el, dx + (dw - ew * k) / 2, dy + (dh - eh * k) / 2, ew * k, eh * k);
      } else {
        ctx.save(); ctx.beginPath(); ctx.rect(dx, dy, dw, dh); ctx.clip(); drawCover(ctx, el, dx, dy, dw, dh); ctx.restore();
      }
      ctx.restore();
    }
    // Abspann: abdunkeln
    if (soc?.mode === "outro" && time >= soc.s0) {
      ctx.fillStyle = `rgba(0,0,0,${0.62 * Math.min(1, (time - soc.s0) / 0.25)})`;
      ctx.fillRect(0, 0, W, H);
    }
    // Untertitel, Socials, Balken, Caption
    const sub = look.subtitles || {};
    const y = (sub.y ?? 0.7) * H;
    if (time < total) drawSubs(ctx, subs, time, y);
    if (soc && time >= soc.s0 && time < soc.s1) drawSocials(ctx, soc, time, sub.font);
    if (data.progress_bar && time <= total) {
      ctx.fillStyle = sub.highlight || "#FFE500";
      ctx.fillRect(0, H - 14 * K, W * Math.min(1, time / Math.max(total, 0.01)), 14 * K);
    }
    // Einblendungen aus dem KI-Feinschnitt: fertige Bilder, Animation nach derselben Kurve wie im Render (cadence/einblendung.py)
    for (const x of view.texts || []) if (time >= x.t0 && time < x.t1) drawOverlay(ctx, ov.txt?.id === x.id ? { ...x, y: x.y + ov.txt.dy * 1920 } : x, time, data.plopp, imgs);
    // Caption: fertiges Bild vom Backend (cadence/caption.py), dasselbe wie im Render
    const cap = view.caption;
    if (cap && imgs[cap.src] && time >= cap.from && time < cap.until) {
      const c = capRect(cap, ov.cap);
      ctx.drawImage(imgs[cap.src], c.x * K, c.y * K, c.w * K, c.h * K);
    }
  };

  const toggle = () => (playing ? pause() : play());

  // Untertitel direkt im Bild bearbeiten: Klick auf die eingeblendete Zeile hält an und macht sie zum Textfeld
  const [line, setLine] = useState(null);
  const blocks = useMemo(() => subBlocks(subs?.lines, total, pieces), [subs, total, pieces]);
  const blockAt = (now) => blocks.lines.find((l) => now >= l.t0 && now < l.t1);
  const lineAt = (e) => {
    const r = canvas.current.getBoundingClientRect();
    const y = ((e.clientY - r.top) / r.height) * H;
    const now = st.current.t;
    if (!onEditLine || !subs || now >= total || Math.abs(y - (look.subtitles?.y ?? 0.7) * H) > subs.size * 0.9) return null;
    return lineWords(now);
  };
  const lineWords = (now) => blockAt(now) || null;
  // Was liegt unter der Maus? Vollflächige Einblendungen zählen nicht, sonst ließe sich nicht mehr per Klick abspielen
  const itemAt = (e) => {
    if (locked || edit === "mask" || !setSel) return null;
    const r = canvas.current.getBoundingClientRect(), now = st.current.t;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const c = view?.caption;
    if (c && now >= c.from && now < c.until && Math.abs(x * 1080 - 540) < c.w / 2 && y * 1920 > c.y && y * 1920 < c.y + c.h) return { kind: "caption" };
    const n = (view?.texts || []).find((o) => now >= o.t0 && now < o.t1 && x * 1080 > o.x && x * 1080 < o.x + o.w && y * 1920 > o.y && y * 1920 < o.y + o.h);
    if (n) return { kind: "text", id: n.id };
    const b = [...(view?.broll || [])].reverse().find((o) => { const box = tight(o); return now >= o.t0 && now < o.t1 && x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3]; });
    return b && b.box[2] * b.box[3] < 0.9 ? { kind: "broll", id: b.id } : null;
  };
  const click = (e) => {
    if (line) return setLine(null);
    const item = itemAt(e), words = item?.kind === "caption" || item?.kind === "text" ? null : lineAt(e);
    if (words) { pause(); return setLine(words); }
    if (item) { pause(); return setSel(item); }
    if (sel) { setSel(null); if (!playing) return undefined; } // erster Klick daneben hebt nur die Auswahl auf
    return toggle();
  };
  const cuts = [...new Set([0, ...pieces.map((p) => p.o0), total, dur])];
  const jump = (dir) => {
    const now = st.current.t;
    const to = dir > 0 ? cuts.find((x) => x > now + 0.03) : cuts.filter((x) => x < now - (playing ? 0.4 : 0.03)).pop();
    if (to != null) seek(to);
  };
  const step = (d) => { if (playing) pause(); seek(st.current.t + d); };

  const removeSel = () => onRemove?.(sel.kind === "sub" ? { ...sel, line: blocks.lines.find((l) => l.id === sel.id) } : sel);

  const cb = useRef({});
  cb.current = {
    select: (x) => setSel?.(x),
    scrub,
    live: setLive,
    commit: (c) => { setLive(null); if (c) onChange?.(c); },
    open: (b) => { if (b.t0 != null && (st.current.t < b.t0 || st.current.t >= b.t1)) seek(b.t0 + Math.min(0.25, (b.t1 - b.t0) / 2)); onOpen?.(b); },
    openCut: (c) => { if (!c) return; pause(); seek(c.rand === "ende" ? Math.max(0, total - 0.05) : c.o); setSel?.({ kind: "cut", id: cutId(c) }); },
    show: (b) => { if (st.current.t < b.t0 || st.current.t >= b.t1) seek(b.t0 + Math.min(0.4, (b.t1 - b.t0) / 2)); },
    editLine: (l) => { if (!onEditLine) return; pause(); seek(l.t0 + 0.02); setLine(l); },
    addLine: (a, b) => { if (locked || !onLine) return; pause(); seek(a + 0.02); setSel?.(null); setLine({ neu: true, t0: a, t1: b, words: [], text: "" }); },
    moveLine: (changes) => onLine(changes),
    trimInfo: (side) => { // Wörter rund um den Rand, auch die außerhalb des Clips
      pause();
      const at = side === "start" ? clip.start : clip.end;
      return { clip, limit, words: api.waveform(jobId, clip.id, [Math.max(0, at - 30), at + 30]).then((w) => w.words.map(([a, b, x]) => [a, b, x.replace(/^-/, "")])).catch(() => []) };
    },
    trim: (side, value) => { after.current = side; return onTrim(side, value); },
    sourceDuration: (id) => { const d = brollRefs.current[id]?.duration; return Number.isFinite(d) ? d : Infinity; },
  };

  // Bilddateien auf Vorschau oder Zeitleiste fallen lassen
  const [over, setOver] = useState(false);
  const drop = locked || !onAddImage ? {} : {
    onDragOver: (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => {
      setOver(false);
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      const r = canvas.current.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      const hit = emptyAt(st.current.t).find(({ box: [x, y, w, h] }) => px >= x && px <= x + w && py >= y && py <= y + h);
      if (hit) return onFillImage(hit.id, e.dataTransfer.files[0]);
      const lane = e.target.closest?.(".tl")?.querySelector(".tl-lane")?.getBoundingClientRect();
      const at = lane && Math.max(0, Math.min(1, (e.clientX - lane.left) / lane.width)) * dur;
      const free = lane && e.target.closest(".tl-row.foot") && emptyAt(at)[0];
      if (free) return onFillImage(free.id, e.dataTransfer.files[0]);
      onAddImage(e.dataTransfer.files[0], lane ? Math.max(0, Math.min(1, (e.clientX - lane.left) / lane.width)) * dur : st.current.t);
    },
  };
  const imageInput = useRef(null), fillInput = useRef(null);
  const emptyAt = (now) => (view?.broll || []).filter((b) => !b.file && now >= b.t0 && now < b.t1).reverse();
  const places = !playing && !line && !locked && edit !== "mask" ? emptyAt(t) : [];
  // Kopiertes Bild mit Strg+V: in den gewählten oder gerade sichtbaren Platzhalter, sonst als neue Einblendung
  useEffect(() => {
    const onPaste = (e) => {
      const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/")), el = document.activeElement;
      if (!file || locked || !onAddImage || el?.tagName === "TEXTAREA" || document.querySelector(".modal-backdrop")) return;
      e.preventDefault();
      pause();
      const free = view?.broll.find((b) => !b.file && sel?.kind === "broll" && sel.id === b.id) || emptyAt(st.current.t)[0];
      if (free) onFillImage(free.id, file); else onAddImage(file, st.current.t);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });
  useEffect(() => {
    const onKey = (e) => {
      const el = document.activeElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el?.tagName) || el?.isContentEditable || document.querySelector(".modal-backdrop")) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const run = (fn) => { e.preventDefault(); fn?.(); };
      if (mod && k === "z") return run(e.shiftKey ? onRedo : onUndo);
      if (mod && k === "y") return run(onRedo);
      if (mod || e.altKey) return undefined;
      if (e.code === "Space") return el?.tagName === "BUTTON" ? undefined : run(toggle);
      if (k === "arrowleft" || k === "arrowright") return run(() => step((k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)));
      if (k === "arrowup" || k === "arrowdown") return run(() => jump(k === "arrowup" ? -1 : 1));
      if (k === "home" || k === "end") return run(() => seek(k === "home" ? 0 : dur));
      if ((k === "delete" || k === "backspace") && sel && !locked) return run(removeSel);
      if (k === "s" && !locked) return run(() => { pause(); onSplit?.(st.current.t); });
      if (k === "escape" && sel) return run(() => setSel(null));
      if (k === "+" || k === "-") return run(() => zoomer.current?.(k === "+" ? 1.4 : 1 / 1.4));
      return undefined;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!after.current) return;
    seek(after.current === "start" ? pieces.find((p) => p.src === "main")?.o0 || 0 : Math.max(0, total - 1.5));
    after.current = null;
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const cut = sel?.kind === "cut" ? findCut(view?.cuts, sel.id) : null;
  const chosen = sel?.kind === "broll" ? view?.broll.find((b) => b.id === sel.id) : null;
  const lastBox = useRef(null);
  // Rahmen einer Einblendung = das, was man sieht: Eingepasstes ist oft schmaler oder flacher als sein Feld
  const tight = (b) => {
    const el = brollRefs.current[b.id], ew = el?.naturalWidth || el?.videoWidth, eh = el?.naturalHeight || el?.videoHeight;
    if (b.fit !== "contain" || !ew) return b.box;
    const [x, y, bw, bh] = b.box, k = Math.min((bw * 1080) / ew, (bh * 1920) / eh), w = (ew * k) / 1080, h = (eh * k) / 1920;
    return [x + (bw - w) / 2, y + (bh - h) / 2, w, h];
  };
  const capShown = view?.caption && t >= view.caption.from && t < view.caption.until;
  const blur = (e) => { if (e.detail > 0) document.activeElement?.blur?.(); }; // sonst löst die Leertaste den Knopf noch einmal aus
  const bar = (
    <div className="tl-bar" onClick={blur}>
      <div className="tl-group">
        <button className="icon-btn" onClick={() => { pause(); seek(0); }} title="An den Anfang (Pos1)"><SkipBack size={15} /></button>
        <button className="icon-btn tl-opt" onClick={() => jump(-1)} title="Voriger Schnitt (Pfeil hoch)"><StepBack size={15} /></button>
        <button className="icon-btn tl-play" onClick={toggle} title="Abspielen/Pause (Leertaste)">{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
        <button className="icon-btn tl-opt" onClick={() => jump(1)} title="Nächster Schnitt (Pfeil runter)"><StepForward size={15} /></button>
        <button className="icon-btn" onClick={() => setMuted(!muted)} title={muted ? "Ton an" : "Stumm"}>{muted ? <VolumeX size={15} /> : <Volume2 size={15} />}</button>
      </div>
      <span className="lp-time" title="Pfeil links/rechts: ein Bild, mit Umschalt eine Sekunde"><b>{clock(t)}</b> / {clock(dur)}</span>
      {busy && <Loader2 size={13} className="spin muted" />}
      <span className="push" />
      <div className="tl-group">
        <button className="btn sm ghost" disabled={locked} onClick={() => { pause(); const at = st.current.t; onAddText?.(at); seek(Math.min(at + 0.4, total - 0.1)); }} title="Text an der Abspielposition einblenden"><Type size={14} /><span>Text</span></button>
        <button className="btn sm ghost" disabled={locked} onClick={() => { pause(); onAddZoom?.(st.current.t); }} title="An der Abspielposition heranzoomen"><ZoomIn size={14} /><span>Zoom</span></button>
        <button className="btn sm ghost" disabled={locked} onClick={() => imageInput.current.click()} title="Bild an der Abspielposition einblenden"><ImagePlus size={14} /><span>Bild</span></button>
        <button className="btn sm ghost" disabled={locked} onClick={() => { pause(); onAddFootage?.(st.current.t); }} title="Video an der Abspielposition einblenden"><Film size={14} /><span>Footage</span></button>
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { if (e.target.files[0]) onAddImage?.(e.target.files[0], st.current.t); e.target.value = ""; }} />
      </div>
      <div className="tl-group">
        <button className="icon-btn" disabled={locked || t >= total} onClick={() => { pause(); onSplit?.(st.current.t); }} title="Hier schneiden (S)"><Scissors size={15} /></button>
        <button className="icon-btn" disabled={!canUndo || locked} onClick={onUndo} title="Rückgängig (Strg+Z)"><Undo2 size={15} /></button>
        <button className="icon-btn" disabled={!canRedo || locked} onClick={onRedo} title="Wiederholen (Strg+Umschalt+Z)"><Redo2 size={15} /></button>
        <button className="icon-btn" disabled={!sel || locked} onClick={() => removeSel()} title="Gewähltes Element entfernen (Entf)"><Trash2 size={15} /></button>
      </div>
      <div className="tl-group">
        <button className="icon-btn tl-opt" onClick={() => zoomer.current?.(1 / 1.4)} title="Zeitleiste verkleinern (−)"><Minus size={15} /></button>
        <button className="btn sm ghost tl-opt" onClick={() => zoomer.current?.(0)} title="Ganzen Clip zeigen">Alles</button>
        <button className="icon-btn tl-opt" onClick={() => zoomer.current?.(1.4)} title="Zeitleiste vergrößern (+ oder Strg+Mausrad)"><Plus size={15} /></button>
      </div>
    </div>
  );

  return (
    <div className="lp">
      <div className={`lp-stage ${over ? "drop" : ""}`} ref={stage} {...drop}>
        <canvas ref={canvas} width={W} height={H} className="lp-canvas" onClick={click}
          onMouseMove={(e) => {
            const item = itemAt(e), on = item?.kind !== "caption" && item?.kind !== "text" && !!lineAt(e);
            e.currentTarget.style.cursor = on ? "text" : item ? "move" : "";
            e.currentTarget.title = on ? "Klicken, um den Untertitel zu ändern" : item ? "Klicken, um es zu verschieben" : "";
          }} />
        {!playing && !line && !locked && edit !== "mask" && chosen && t >= chosen.t0 && t < chosen.t1 && (
          <Box box={tight(chosen)} container={stage} color={chosen.bild ? "#34d399" : "#60a5fa"} selected label={chosen.bild ? (chosen.file ? "Bild" : "Platzhalter") : "Footage"} aspect={W / H} keep onSelect={() => { lastBox.current = null; }}
            snap={snapper({ x: [0, 0.5, 1], y: [0, 1 / 3, 0.5, 2 / 3, 1] })}
            onChange={(box, mode) => {
              // Seitengriffe füllen den Rahmen (Überstehendes wird abgeschnitten), Ecken und Verschieben lassen das Bild, wie es ist
              lastBox.current = { box, fit: mode.length === 1 ? "cover" : chosen.fit };
              setLive({ kind: "broll", id: chosen.id, ...lastBox.current });
            }}
            onEnd={() => { setLive(null); if (lastBox.current) onChange?.({ kind: "box", id: chosen.id, ...lastBox.current }); }} />
        )}
        {places.map((b) => (
          <button key={b.id} className="lp-fill" style={{ left: `${(b.box[0] + b.box[2] / 2) * 100}%`, top: `${(b.box[1] + b.box[3] * 0.64) * 100}%` }}
            title="Bild auswählen, hierher ziehen oder kopieren und mit Strg+V einfügen" onClick={() => { fillInput.current.dataset.id = b.id; fillInput.current.click(); }}><ImagePlus size={14} />Bild einfügen</button>
        ))}
        <input ref={fillInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { if (e.target.files[0]) onFillImage?.(e.target.dataset.id, e.target.files[0]); e.target.value = ""; }} />
        {!playing && !line && edit === "mask" && mask && [...mask.layers].sort((a, b) => b.dst[2] * b.dst[3] - a.dst[2] * a.dst[3]).map((l) => (
          <Box key={l.id} box={l.dst} container={stage} color={l.type === "image" ? "#fafafa" : cropColor(mask, l)} dashed={l.type === "image"}
            label={l.name || (l.type === "image" ? "Bild" : "Ausschnitt")} selected={md.sel === l.id} onSelect={() => { md.setSel(l.id); md.grab(); }}
            aspect={W / H} snap={snapper(snapLines(mask.layers, l.id))} onChange={(b) => md.drag(md.setLayer(l.id, { dst: b }))} />
        ))}
        {!playing && !line && !locked && t < total && (edit === "text" || sel?.kind === "caption") && (
          <>
            {capShown && (() => {
              const c = capRect(data.caption, ov.cap);
              return <TextFrame label="Caption" container={stage} rect={{ cy: (c.y + c.h / 2) / 1920, w: c.w / 1080, h: c.h / 1920 }}
                onChange={(dy, k) => setOv((o) => ({ ...o, cap: { dy, k } }))}
                onEnd={(dy, k) => {
                  const n = capRect(data.caption, { dy, k });
                  onTextFrame?.("caption", { y: clamp01(look.caption.y + (n.y - data.caption.y) / 1920, 0, 0.95), ...(k !== 1 ? { scale: data.caption.scale * k } : {}) });
                }} />;
            })()}
            {subs && edit === "text" && <TextFrame label="Untertitel" container={stage} rect={subRect(subs, t, look.subtitles.y ?? 0.7)}
              onClick={() => { const w = lineWords(t); if (w && onEditLine) setLine(w); }}
              onChange={(dy, k) => { const s = data.look.subtitles; setOv((o) => ({ ...o, sub: { y: clamp01((s.y ?? 0.7) + dy, 0.05, 0.95), scale: clamp01((s.scale || 1) * k, 0.3, 3) } })); }}
              onEnd={(dy, k) => { const s = data.look.subtitles; onTextFrame?.("subtitles", k !== 1 ? { scale: clamp01((s.scale || 1) * k, 0.3, 3) } : { y: clamp01((s.y ?? 0.7) + dy, 0.05, 0.95) }); }} />}
          </>
        )}
        {!playing && !line && !locked && (() => { // gewählter Text: im Bild ziehen = Höhe
          const x = sel?.kind === "text" && view?.texts?.find((o) => o.id === sel.id && t >= o.t0 && t < o.t1);
          if (!x) return null;
          const y = x.y + (ov.txt?.id === x.id ? ov.txt.dy * 1920 : 0);
          return <TextFrame label="Text" fixed container={stage} rect={{ cy: (y + x.h / 2) / 1920, w: x.w / 1080, h: x.h / 1920 }}
            onChange={(dy) => setOv((o) => ({ ...o, txt: { id: x.id, dy } }))} onEnd={(dy) => onChange?.({ kind: "textY", id: x.id, y: clamp01(x.y / 1920 + dy, 0.02, 0.92) })} />;
        })()}
        {line && <LineEditor line={line} all={data.words} onLine={onLine} y={look.subtitles?.y ?? 0.7} onClose={() => setLine(null)} onSave={onEditLine} />}
        {!ready && <div className="lp-wait">Video lädt …</div>}
        {!playing && ready && !line && !sel && !places.length && edit !== "mask" && <span className="lp-bigplay"><Play size={26} fill="currentColor" /></span>}
        {Array.from({ length: SLOTS }, (_, i) => (
          <video key={i} ref={(el) => { if (el) videos.current[i] = el; }} src={sourceUrl} preload="auto" playsInline className="lp-src" tabIndex={-1} aria-hidden="true" muted={i > 0}
            onLoadedData={() => { if (i === 0) setReady(true); if (i === 0 || i === st.current.idx % SLOTS) seek(st.current.t); else preloadNext(); }} />
        ))}
        {[...(data?.broll || [])].filter((b) => b.file).sort((a, b) => (a.id < b.id ? -1 : 1)).map((b) => (b.bild ? <img key={b.id} ref={(el) => { brollRefs.current[b.id] = el; }} src={mediaUrl(b.file)} alt="" hidden /> :
          <video key={b.id} ref={(el) => { brollRefs.current[b.id] = el; if (el) { el.volume = Math.min(1, b.volume * 2); el.muted = muted || b.volume <= 0; } }}
            src={mediaUrl(b.file)} preload="auto" playsInline className="lp-src" tabIndex={-1} aria-hidden="true" />
        ))}
      </div>
      {dock && view && dur > 0 && createPortal(
        <div className={`tl-dock ${over ? "drop" : ""}`} {...drop}>
          {bar}
          {cut && <SchnittLupe key={sel.id === cut.rand ? sel.id : "schnitt"} jobId={jobId} clip={clip} cut={cut} fps={data.fps || 30} locked={locked} onCue={(x, run) => { pause(); seek(x); if (run) play(); }} onSave={onCut} onRestore={() => onRemove?.(sel)} onClose={() => setSel(null)} />}
          <Timeline data={view} dur={dur} subs={blocks} sel={sel} locked={locked} cb={cb} head={head} zoomer={zoomer} />
        </div>, dock)}
      {children}
    </div>
  );
}

const clamp01 = (v, a, b) => Math.min(b, Math.max(a, v));

/** Caption-Bild mit laufendem Ziehen (dy relativ zur Höhe, k = Größenfaktor um die Mitte), in 1080×1920. */
function capRect(cap, drag) {
  const { dy = 0, k = 1 } = drag || {};
  const w = cap.w * k, h = cap.h * k;
  return { w, h, x: 540 - w / 2, y: cap.y + cap.h / 2 - h / 2 + dy * 1920 };
}

/** Rahmen um die gerade eingeblendete Untertitelzeile (ohne Zeile: Platzhalter in typischer Breite). */
function subRect(S, t, y) {
  const items = S.lines.find((l) => t >= l.t0 && t < l.t1)?.items;
  let w = 0.6, rows = 1;
  if (items) {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = fontStr(S.font, S.size);
    w = Math.min(0.98, (Math.max(...items.map((i) => Math.abs(i.dx) + ctx.measureText(i.text).width / 2)) * 2.16) / W);
    rows = new Set(items.map((i) => i.dy)).size;
  }
  return { cy: y, w: Math.max(w, 0.12), h: (S.size * (rows * 1.1 - 0.15)) / H };
}

const snapLines = (layers, id) => {
  const o = layers.filter((l) => l.id !== id).map((l) => l.dst);
  return { x: [0, 0.5, 1, ...o.flatMap((d) => [d[0], d[0] + d[2]])], y: [0, 0.5, 1, ...o.flatMap((d) => [d[1], d[1] + d[3]])] };
};

/** Rahmen um Untertitel/Caption: ziehen = Höhe, Ecken = Größe (bleibt waagerecht mittig), Klick ohne Ziehen = onClick. */
function TextFrame({ label, rect, container, onChange, onEnd, onClick, fixed }) {
  const start = (mode) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const r = container.current.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY;
    const cx = r.left + r.width / 2, cy = r.top + rect.cy * r.height;
    const d0 = Math.max(8, Math.hypot(sx - cx, sy - cy));
    let moved = false, dy = 0, k = 1;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      moved = true;
      if (mode === "move") dy = (ev.clientY - sy) / r.height;
      else k = Math.min(4, Math.max(0.2, Math.hypot(ev.clientX - cx, ev.clientY - cy) / d0));
      onChange(dy, k);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) onEnd(dy, k); else if (mode === "move") onClick?.();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="lp-frame" title={fixed ? "Ziehen: höher oder tiefer" : "Ziehen: verschieben · Ecke ziehen: Größe"} onPointerDown={start("move")}
      style={{ left: `${(0.5 - rect.w / 2) * 100}%`, top: `${(rect.cy - rect.h / 2) * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}>
      <span className="lp-frame-label">{label}</span>
      {!fixed && ["nw", "ne", "se", "sw"].map((m) => <span key={m} className={`mhandle ${m}`} onPointerDown={start(m)} />)}
    </div>
  );
}

const bare = (w) => w.trim().replace(/^[„“"'(]+|[,.;:!?“”"')]+$/g, "");

/** Alte Wörter ↔ neuer Text → möglichst kleine Korrekturen, damit die Zeiten der übrigen Wörter bleiben. */
function lineChanges(words, text) {
  const neu = text.trim().split(/\s+/).filter(Boolean);
  const eq = (w, n) => bare(w.word) === bare(n);
  const hyphen = (w) => HYPHEN.test(w.raw || "");  // sein Bindestrich steht in der Anzeige am Wort davor
  const one = (ws, ns) => ({ falsch: ws.map((w) => bare(w.raw || w.word)).join(" "), richtig: (hyphen(ws[0]) && ns.length && !ns[0].startsWith("-") ? "-" : "") + ns.join(" "), stelle: ws[0].src });
  if (neu.length === words.length) return words.flatMap((w, i) => {
    if (eq(w, neu[i])) return [];
    const cut = w.next && !neu[i].endsWith("-") ? [{ falsch: w.next.raw, richtig: bare(w.next.raw).slice(1), stelle: w.next.src }] : []; // Bindestrich gelöscht
    return cut.length && bare(w.word) === `${bare(neu[i])}-` ? cut : [one([w], [neu[i]]), ...cut];
  });
  let a = 0, b = 0;
  while (a < words.length && a < neu.length && eq(words[a], neu[a])) a += 1;
  while (b < words.length - a && b < neu.length - a && eq(words[words.length - 1 - b], neu[neu.length - 1 - b])) b += 1;
  if (a + b === words.length) { if (a > 0) a -= 1; else b -= 1; } // nur etwas ergänzt: an ein Nachbarwort hängen
  return [one(words.slice(a, words.length - b), neu.slice(a, neu.length - b))];
}

/** Textfeld über der eingeblendeten Untertitelzeile. */
function LineEditor({ line, all, y, onClose, onSave, onLine }) {
  const { words } = line, own = line.neu || line.zeile;
  const before = line.text;
  const [text, setText] = useState(before);
  const [everywhere, setEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const changes = own ? [] : lineChanges(words, text);
  const count = text.trim().split(/\s+/).filter(Boolean).length, more = count - before.split(/\s+/).filter(Boolean).length;
  const single = changes.length === 1 && changes[0].richtig && !changes[0].falsch.includes(" ") ? changes[0] : null;
  const others = single ? new Set(all.filter((w) => bare(w.word).toLowerCase() === single.falsch.toLowerCase()).map((w) => w.src)).size - 1 : 0;
  const save = async () => {
    if (line.neu ? !count : text.trim() === before) return onClose();
    // Neue Wörter bekommen eigene Zeit aus der Lücke daneben, statt sich die vorhandene zu teilen
    const need = Math.max(0, more) * 0.4, t = text.trim();
    const after = !line.neu && need ? Math.min(need, line.next - line.t1) : 0, front = !line.neu && need && t.endsWith(before) ? Math.min(need, line.t0 - line.prev) : 0;
    const grow = front > 0.15 ? { t0: line.t0 - front, t1: line.t1 } : after > 0.15 ? { t0: line.t0, t1: line.t1 + after } : null;
    setBusy(true);
    const ok = line.neu ? await onLine([[line, { text: t, t0: line.t0, t1: Math.min(line.t1, line.t0 + Math.max(0.8, count * 0.4)) }]])
      : own || (grow && t) ? await onLine([[line, { text: t, ...grow }]]) : await onSave(single && everywhere ? [{ ...single, stelle: null }] : changes);
    if (ok) onClose(); else setBusy(false);
  };
  return (
    <div className="lp-edit" style={y > 0.75 ? { bottom: `${(1 - y) * 100 - 4}%` } : { top: `${y * 100 - 4}%` }}>
      <div className="lp-edit-row">
        <input autoFocus aria-label={line.neu ? "Neuer Untertitel" : "Untertitel ändern"} placeholder={line.neu ? "Fehlender Text" : undefined} value={text} disabled={busy} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") onClose(); }} />
        <button className="icon-btn sm" disabled={busy} onClick={save} title="Speichern (Enter)"><Check size={14} /></button>
        <button className="icon-btn sm" disabled={busy} onClick={onClose} title="Abbrechen (Esc)"><X size={14} /></button>
      </div>
      {others > 0 && <label className="lp-edit-all"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />„{single.falsch}“ auch an {others === 1 ? "der anderen Stelle" : `den ${others} anderen Stellen`} ändern</label>}
    </div>
  );
}

let probe = null;
/** Ist das ganze Bild schwarz? (stark verkleinert geprüft) */
function isBlack(image) {
  if (!probe) { probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); probe.canvas.width = 16; probe.canvas.height = 9; }
  probe.clearRect(0, 0, 16, 9);
  probe.drawImage(image, 0, 0, 16, 9);
  return probe.getImageData(0, 0, 16, 9).data.every((x, i) => i % 4 === 3 || x < 10);
}

const ease = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
/** Vergrößerung zum Zeitpunkt t, dieselbe Kurve wie render._zoom_filter. */
function zoomAt(piece, t, strength) {
  const z = piece?.zooms?.find(([a, b]) => t >= a && t < b)?.[2];
  return z ? 1 + ((strength || 8) / 100) * ease((t - z.von) / z.rein) * ease((z.bis - t) / z.raus) : 1;
}

function drawCover(ctx, src, x, y, w, h) {
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw || !sh) return;
  const k = Math.max(w / sw, h / sh);
  ctx.drawImage(src, x + (w - sw * k) / 2, y + (h - sh * k) / 2, sw * k, sh * k);
}

function drawSocials(ctx, soc, time, subFont) {
  const font = OWN_FONTS.includes(subFont) ? subFont : "Montserrat Black";
  const size = 62 * (FONT_SCALE[font] || 1) * K;
  const outline = Math.max(4 * K, size / 10);
  const icon = size * 1.05, gap = size * 0.35, step = size * 1.6;
  const items = Object.entries(soc.handles);
  ctx.font = fontStr(font, size);
  const block = Math.max(...items.map(([, h]) => icon + gap + ctx.measureText(h).width));
  const left = W / 2 - block / 2;
  let y = soc.y * H;
  const e = time - soc.s0;
  const out = Math.min(1, (soc.s1 - time) / 0.2);
  if (soc.text) {
    drawText(ctx, soc.text.toUpperCase(), W / 2, y, { font, size: size * 1.2, outline, shadow: Math.max(3 * K, size / 14), alpha: out,
      scale: e < 0.15 ? lerp(0.6, 1.06, e / 0.15) : lerp(1.06, 1, (e - 0.15) / 0.09) });
    y += step * 1.15;
  }
  items.forEach(([k, handle], n) => {
    const d = e - (0.16 + n * 0.12);
    if (d < 0) { y += step; return; }
    const a = Math.min(1, d / 0.16, out);
    const slide = lerp(70 * K, 0, d / 0.26);
    drawIcon(ctx, soc.meta?.[k], left - slide, y - icon / 2, icon, a, Math.max(3 * K, size / 14), Math.max(2 * K, size / 20));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = fontStr(font, size);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = outline * 2;
    ctx.strokeText(handle, left + icon + gap - slide, y);
    ctx.fillStyle = "#fff";
    ctx.fillText(handle, left + icon + gap - slide, y);
    ctx.restore();
    y += step;
  });
}

// ASS-Vektorzeichnung („m x y l x y … b x1 y1 x2 y2 x3 y3 …“, 100er-Raster) → Path2D, wie subtitles.SOCIALS
const pathCache = new Map();
function assPath(d) {
  if (pathCache.has(d)) return pathCache.get(d);
  const p = new Path2D();
  const t = d.trim().split(/\s+/);
  let cmd = null, open = false;
  for (let i = 0; i < t.length;) {
    if (/^[mlb]$/.test(t[i])) { cmd = t[i++]; if (cmd === "m" && open) p.closePath(); continue; }
    const n = t.slice(i, i + (cmd === "b" ? 6 : 2)).map(Number);
    i += cmd === "b" ? 6 : 2;
    if (cmd === "m") { p.moveTo(n[0], n[1]); open = true; } else if (cmd === "l") p.lineTo(n[0], n[1]); else if (cmd === "b") p.bezierCurveTo(...n);
  }
  p.closePath();
  pathCache.set(d, p);
  return p;
}

/** Plattform-Icon wie im Render: Teile mit Kontur (Grundform) bekommen schwarzen Rand + Schatten, Details darüber. */
function drawIcon(ctx, meta, x, y, px, alpha, outline, shadow) {
  if (!meta?.parts) return;
  const k = px / 100;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.lineJoin = "round";
  for (const [color, border, d] of meta.parts) {
    const path = assPath(d);
    if (border) {
      ctx.save();
      ctx.translate(shadow / k, shadow / k);
      ctx.fillStyle = "rgba(0,0,0,0.41)"; ctx.strokeStyle = "rgba(0,0,0,0.41)"; ctx.lineWidth = (outline * 2) / k;
      ctx.stroke(path); ctx.fill(path);
      ctx.restore();
      ctx.strokeStyle = "#000"; ctx.lineWidth = (outline * 2) / k; ctx.stroke(path);
    }
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  ctx.restore();
}
