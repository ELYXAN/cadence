import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Pause, Play, SkipBack, Volume2, VolumeX, X } from "lucide-react";
import { Box, cropColor, snapper } from "./Masks.jsx";

// Live-Vorschau im Clip-Studio: setzt den fertigen Short im Browser zusammen – ohne Rendern.
// Daten kommen von /api/jobs/<id>/clips/<n>/preview (cadence/preview.py, gleiche Schnittlogik wie der Renderer):
// Zeitachse (welche Stelle der Quelle wann läuft), Wörter, Maske, Untertitel-Look, B-Roll, Caption, Socials, Balken.
// Zwei Video-Elemente spielen abwechselnd, damit Jump-Cuts ohne Nachladen springen. Untertitel-Animationen sind den
// ASS-Vorlagen in cadence/subtitles.py nachgebaut (bunt, clean, jump/pop/bounce/typewriter/karaoke/minimal).

const W = 540;
const H = 960;
const K = W / 1080; // Canvas ↔ 1080×1920
const SIZES = { klein: 66, mittel: 84, gross: 104 };
const baseSize = (sub) => (SIZES[sub.size] || 84) * (sub.scale || 1);
const FONT_SCALE = { Anton: 1.22, Impact: 1.15 };
const OWN_FONTS = ["Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black"];
const CLEAN_FONTS = ["Montserrat Black", "Inter Black", "Montserrat ExtraBold", "Segoe UI Black", "Bahnschrift"];
const DIM = "#D2D2D2";

const fmt = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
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
function mergeFragments(words) {
  const out = [];
  for (const w of words) {
    if (out.length && CONT.test(w.word.trim())) {
      const p = out[out.length - 1];
      out[out.length - 1] = { ...p, word: p.word + w.word, raw: `${p.raw || p.word} ${w.word}`, end: Math.max(p.end, w.end) };
    } else out.push({ ...w });
  }
  return out;
}
function chunkWords(words, max) {
  const chunks = [];
  let cur = [];
  for (const w of mergeFragments(words)) {
    const last = cur[cur.length - 1];
    if (cur.length && (cur.length >= max || w.start - last.end > 0.6 || /[.!?]$/.test(last.word.trim()) || !!w.teaser !== !!last.teaser)) {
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
function buildSubs(words, sub, measure) {
  const anim = sub.animation || "bunt";
  if (anim === "bunt") {
    const font = sub.font || "Montserrat Black";
    const size = baseSize(sub) * 1.35 * (FONT_SCALE[font] || 1) * K;
    const ws = words.map((w) => ({ ...w, t: clipText(w.word) })).filter((w) => w.t);
    const space = measure(" ", font, size) * 1.6;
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
    let ci = 0;
    return {
      anim, font, size, space,
      chunks: chunks.map((ch, i) => {
        const start = ch[0].start;
        const nxt = i + 1 < chunks.length ? chunks[i + 1][0].start : ch[ch.length - 1].end + 0.3;
        const stop = Math.min(nxt, Math.max(ch[ch.length - 1].end + 0.15, start + 0.3));
        const widths = ch.map((w) => measure(w.t, font, size));
        return {
          start, stop, widths,
          words: ch.map((w, j) => {
            const a = Math.max(start, w.start);
            let b = Math.min(stop, j + 1 < ch.length ? ch[j + 1].start : stop);
            if (b - a < 0.06) b = Math.min(stop, a + 0.06);
            const color = ci; ci += 1;
            return { ...w, a, b, ci: color };
          }),
        };
      }),
    };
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
    return {
      anim, font, size,
      chunks: chunks.map((ch, i) => {
        const start = ch[0].start, end = ch[ch.length - 1].end;
        const nxt = i + 1 < chunks.length ? chunks[i + 1][0].start : end + 0.3;
        return { start, stop: Math.max(Math.min(nxt, Math.max(end + 0.12, start + 0.25)), start + 0.08),
          words: ch, text: ch.map((w) => clipText(w.word)).join(" ").trim(), key: ch.length === 1 && ch[0].em };
      }).filter((c) => c.text),
    };
  }
  const font = sub.font || "Montserrat Black";
  const size = baseSize(sub) * K;
  return {
    anim, font, size,
    chunks: chunkWords(words, Math.max(1, Math.min(6, sub.words || 3))).map((ch) => ({
      start: ch[0].start, end: ch[ch.length - 1].end,
      words: ch.map((w, j) => ({ ...w, t: sub.uppercase ? w.word.trim().toUpperCase() : w.word.trim(), next: j + 1 < ch.length ? ch[j + 1].start : ch[ch.length - 1].end })),
    })),
  };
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

function drawSubs(ctx, S, t, sub, y, colors) {
  if (!S) return;
  if (S.anim === "bunt") {
    const ch = S.chunks.find((c) => t >= c.start && t < c.stop);
    if (!ch) return;
    const outline = Math.max(5 * K, S.size / 11);
    const shadow = Math.max(3 * K, S.size / 16);
    const total = ch.widths.reduce((a, b) => a + b, 0) + S.space * (ch.words.length - 1);
    let cx = W / 2 - total / 2;
    const intro = t - ch.start;
    const introA = Math.min(1, intro / 0.06);
    const introS = lerp(0.92, 1, intro / 0.11);
    ch.words.forEach((w, i) => {
      const px = cx + ch.widths[i] / 2;
      cx += ch.widths[i] + S.space;
      const n = w.ci + 1;
      const rot = (n % 2 ? -1 : 1) * (1.5 + (n % 3) * 0.6);
      let peak = w.em ? 1.34 : 1.24, hold = w.em ? 1.18 : 1.1;
      const room = ch.words.length > 1 ? S.space * 1.1 : (W - 80 * K - ch.widths[i]) / 2;
      const limit = (100 + (200 * Math.max(room, 0)) / Math.max(ch.widths[i], 1)) / 100;
      peak = Math.min(peak, Math.max(1.06, limit));
      hold = Math.min(hold, Math.max(1.03, limit * 0.9));
      const st = { font: S.font, size: S.size, outline, shadow, shadowAlpha: 0.41 };
      if (t < w.a) {
        drawText(ctx, w.t, px, y, { ...st, color: DIM, scale: introS, alpha: introA });
      } else if (t < w.b) {
        const e = t - w.a;
        let s, r;
        if (e < 0.09) { s = lerp(0.85, peak, e / 0.09); r = rot; } else if (e < 0.22) { s = lerp(peak, hold, (e - 0.09) / 0.13); r = lerp(rot, rot / 3, (e - 0.09) / 0.13); } else { s = hold; r = rot / 3; }
        if (w.em && e >= 0.22 && e < 0.44) r = e < 0.3 ? 3 : e < 0.38 ? -2 : 0;
        const first = w.a <= ch.start + 1e-3;
        drawText(ctx, w.t, px, y, { ...st, color: colors[w.ci % colors.length], scale: first ? s * introS : s, rot: r, alpha: first ? introA : 1 });
      } else {
        const e = t - w.b;
        drawText(ctx, w.t, px, y, { ...st, color: e < 0.09 ? "#FFFFFF" : DIM, scale: lerp(hold, 1, e / 0.09) });
      }
    });
    return;
  }
  if (S.anim === "clean") {
    const c = S.chunks.find((x) => t >= x.start && t < x.stop);
    if (!c) return;
    const e = t - c.start;
    const scale = c.key ? (e < 0.09 ? lerp(0.8, 1.06, e / 0.09) : lerp(1.06, 1, (e - 0.09) / 0.07)) : lerp(0.92, 1, e / 0.11);
    drawText(ctx, c.text, W / 2, y, {
      font: S.font, size: S.size, color: c.key ? sub.highlight || "#FFD21F" : "#FFFFFF",
      outline: Math.max(2 * K, S.size / 30), shadow: Math.max(3 * K, S.size / 14), shadowAlpha: 0.44,
      scale, alpha: c.key ? 1 : Math.min(1, e / 0.07),
    });
    return;
  }
  const c = S.chunks.find((x) => t >= x.start && t < x.end);
  if (!c) return;
  const i = c.words.findIndex((w, j) => t >= w.start && t < (j + 1 < c.words.length ? c.words[j + 1].start : c.end));
  const active = i < 0 ? c.words.length - 1 : i;
  const visible = S.anim === "typewriter" ? c.words.slice(0, active + 1) : c.words;
  const o = t - c.start;
  let dy = 0, scale = 1, rot = 0, alpha = 1;
  if (S.anim === "jump" && o < 0.26) {
    dy = o < 0.15 ? lerp(S.size * 0.9, 0, o / 0.15) : 0;
    scale = o < 0.15 ? lerp(0.4, 1.18, o / 0.15) : lerp(1.18, 1, (o - 0.15) / 0.1);
    rot = o < 0.15 ? lerp(-6, 2, o / 0.15) : lerp(2, 0, (o - 0.15) / 0.1);
  } else if (S.anim === "pop" && o < 0.16) {
    scale = o < 0.09 ? lerp(0.7, 1.06, o / 0.09) : lerp(1.06, 1, (o - 0.09) / 0.06);
  } else if (S.anim === "bounce") {
    dy = lerp(S.size * 0.6, 0, o / 0.12);
    alpha = Math.min(1, o / 0.06);
  } else if (S.anim === "karaoke") alpha = Math.min(1, o / 0.06);
  const outline = Math.max(4 * K, S.size / 10);
  const shadow = Math.max(2 * K, S.size / 22);
  ctx.font = fontStr(S.font, S.size);
  const space = ctx.measureText(" ").width;
  const widths = visible.map((w) => ctx.measureText(w.t).width);
  const total = widths.reduce((a, b) => a + b, 0) + space * (visible.length - 1);
  let cx = W / 2 - (total * scale) / 2;
  visible.forEach((w, j) => {
    const ww = widths[j] * scale;
    const px = cx + ww / 2;
    cx += ww + space * scale;
    const isActive = j === active;
    let color = "#FFFFFF", s = scale;
    if (w.em) color = sub.emphasis_color || "#FF3B5C";
    else if (isActive) color = sub.highlight || "#FFE500";
    if (isActive && ["jump", "pop", "bounce", "typewriter"].includes(S.anim)) s *= lerp(1, 1.18, (t - w.start) / 0.08);
    if (isActive && w.em && S.anim !== "minimal") s *= 1.25;
    drawText(ctx, w.t, px, y + dy, { font: S.font, size: S.size, color, outline, shadow, scale: s, rot, alpha });
  });
}

// ---------------------------------------------------------------- Komponente

export default function LivePreview({ jobId, data, sourceUrl, mediaUrl, initialTime = 0, onTime, onCaptionDuration, onSocialsDuration, onEditLine, edit, md, source, onTextFrame, children }) {
  const canvas = useRef(null);
  const vA = useRef(null);
  const vB = useRef(null);
  const brollRefs = useRef({});
  const st = useRef({ active: 0, idx: 0, t: initialTime, playing: false, outroAt: 0 });
  const [t, setT] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [capDrag, setCapDrag] = useState(null); // Caption-Ende, während am Griff der Zeitleiste gezogen wird
  const [socDrag, setSocDrag] = useState(null); // Socials-Dauer in Sekunden, während gezogen wird
  useEffect(() => { setCapDrag(null); setSocDrag(null); }, [data]);
  const fontsV = useFonts(data?.fonts);
  const pieces = data?.pieces || [];
  const total = data?.total || 0;
  const soc = data?.socials && socDrag !== null
    ? { ...data.socials, ...(data.outro ? { s1: total + socDrag } : { s0: total - socDrag }) } : data?.socials;
  const outro = data?.outro && socDrag !== null ? socDrag : data?.outro || 0;
  const dur = total + outro;
  // Während des Ziehens gelten die Werte aus `ov`, bis die neuen Daten vom Server da sind
  const [ov, setOv] = useState({});
  useEffect(() => setOv({}), [data]);
  const look = useMemo(() => ({ ...(data?.look || {}), subtitles: { ...(data?.look?.subtitles || {}), ...ov.sub } }), [data, ov.sub]);
  const mask = md?.mask || data?.look?.mask; // Arbeitsstand aus dem Schritt „Layout“ (MaskStudio.useMaskDraft)
  const stage = useRef(null);
  const maskUrl = (name) => (name && look.mask_dir ? `/api/jobs/${encodeURIComponent(jobId)}/maskfile/${look.mask_dir}/${encodeURIComponent(name)}` : null);
  const imageUrls = useMemo(() => [
    mask?.background?.type === "image" ? maskUrl(mask.background.image) : null,
    ...(mask?.layers || []).filter((l) => l.type === "image").map((l) => maskUrl(l.file)),
    data?.caption?.src,
  ].filter(Boolean), [mask, look.mask_dir, data?.caption?.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const imgs = useImages(imageUrls);

  const vids = () => [vA.current, vB.current];
  const cur = () => vids()[st.current.active];
  const other = () => vids()[1 - st.current.active];
  const idxAt = useCallback((time) => {
    let i = 0;
    pieces.forEach((p, j) => { if (p.o0 <= time + 1e-3) i = j; });
    return i;
  }, [pieces]);
  const srcAt = (i, time) => { const p = pieces[i]; return Math.min(p.end - 0.01, p.start + Math.max(0, time - p.o0)); };
  const preloadNext = () => {
    const s = st.current, n = s.idx + 1, o = other();
    if (!o || n >= pieces.length) return;
    const target = srcAt(n, pieces[s.idx].o1);
    if (Math.abs(o.currentTime - target) > 0.04) o.currentTime = target;
  };

  // Untertitel-Einblendungen (neu bei anderen Wörtern/Look/Schriften)
  const subs = useMemo(() => {
    if (!data) return null;
    RATIO = data.font_ratio || {};
    const c = document.createElement("canvas").getContext("2d");
    const measure = (text, font, size) => { c.font = fontStr(font, size); return c.measureText(text).width; };
    return buildSubs(data.words, look.subtitles || {}, measure);
  }, [data, look, fontsV]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = useCallback((time) => {
    const s = st.current;
    const tt = Math.max(0, Math.min(time, Math.max(0, dur - 0.02)));
    s.t = tt;
    if (!pieces.length || !cur()) return;
    if (tt >= total) {
      s.idx = pieces.length - 1;
      cur().currentTime = pieces[s.idx].end - 0.05;
      s.outroAt = performance.now() - (tt - total) * 1000;
    } else {
      s.idx = idxAt(tt);
      cur().currentTime = srcAt(s.idx, tt);
      preloadNext();
    }
    setT(tt);
  }, [pieces, total, dur, idxAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const pause = useCallback(() => {
    st.current.playing = false;
    vids().forEach((v) => v?.pause());
    Object.values(brollRefs.current).forEach((v) => v?.pause?.());
    setPlaying(false);
  }, []);
  const play = useCallback(() => {
    const s = st.current;
    if (s.t >= dur - 0.05) seek(0);
    s.playing = true;
    setPlaying(true);
    if (s.t >= total) { s.outroAt = performance.now() - (s.t - total) * 1000; return; }
    other().muted = true;
    cur().muted = muted;
    cur().play().catch(() => {});
  }, [dur, total, seek, muted]);

  // neue Daten (anderer Schnitt/Look): Position halten
  useEffect(() => {
    if (!data) return;
    const wasPlaying = st.current.playing;
    if (wasPlaying) pause();
    seek(Math.min(st.current.t, Math.max(0, dur - 0.05)));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cur()) cur().muted = muted; }, [muted]);
  useEffect(() => () => pause(), [pause]);

  // Wiedergabe + Zeichnen
  useEffect(() => {
    let raf, lastUi = 0;
    const loop = (now) => {
      const s = st.current;
      if (s.playing && pieces.length) {
        if (s.t < total) {
          const p = pieces[s.idx], v = cur();
          let time = p.o0 + (v.currentTime - p.start);
          if (v.currentTime >= p.end - 1 / 60 || v.ended) {
            const n = s.idx + 1;
            if (n < pieces.length) {
              const o = other();
              const target = srcAt(n, p.o1);
              if (Math.abs(o.currentTime - target) > 0.12) o.currentTime = target;
              o.muted = muted;
              o.play().catch(() => {});
              v.pause();
              v.muted = true;
              s.active = 1 - s.active;
              s.idx = n;
              time = Math.max(p.o1, pieces[n].o0);
              setTimeout(preloadNext, 30);
            } else {
              v.pause();
              time = total;
              s.outroAt = now;
            }
          }
          s.t = Math.min(time, total);
          if (s.t >= total && !(data?.outro > 0)) { pause(); s.t = dur; }
        } else {
          s.t = total + (now - s.outroAt) / 1000;
          if (s.t >= dur) { s.t = dur; pause(); }
        }
        if (now - lastUi > 66) { lastUi = now; setT(s.t); onTime?.(s.t); }
      }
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
    const v = cur();
    const vw = v?.videoWidth, vh = v?.videoHeight;
    const s = st.current;
    const piece = pieces[s.idx];
    const src = source?.current; // Quellbild im Schritt „Layout“ (SourceStage) läuft mit
    if (src && vw) {
      Object.assign(src, { t: v.currentTime, w: vw, h: vh });
      const sc = src.canvas;
      if (sc) {
        const h = Math.round((sc.width * vh) / vw);
        if (sc.height !== h) sc.height = h;
        sc.getContext("2d").drawImage(v, 0, 0, sc.width, sc.height);
      }
    }
    if (vw && mask) {
      const zoomed = piece?.zooms?.some(([a, b]) => time >= a && time < b);
      if (zoomed) {
        const z = 1 + (data.zoom?.staerke || 8) / 100;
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
    for (const b of data.broll || []) {
      const el = brollRefs.current[b.id];
      const inside = time >= b.t0 && time < b.t1;
      if (el && !b.bild) {
        if (inside) {
          const want = b.src_start + (time - b.t0);
          if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
          if (s.playing && el.paused) el.play().catch(() => {});
          if (!s.playing && !el.paused) el.pause();
        } else if (!el.paused) el.pause();
      }
      const [ew, eh] = b.bild ? [el?.naturalWidth, el?.naturalHeight] : [el?.videoWidth, el?.videoHeight];
      if (!inside || !ew) continue;
      const fade = Math.min(0.2, (b.t1 - b.t0) / 3);
      ctx.save();
      ctx.globalAlpha = Math.min(1, (time - b.t0) / fade, (b.t1 - time) / fade);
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
    if (time < total) drawSubs(ctx, subs, time, sub, y, data.bunt_colors || ["#FFE600"]);
    if (soc && time >= soc.s0 && time < soc.s1) drawSocials(ctx, soc, time, sub.font);
    if (data.progress_bar && time <= total) {
      ctx.fillStyle = sub.highlight || "#FFE500";
      ctx.fillRect(0, H - 14 * K, W * Math.min(1, time / Math.max(total, 0.01)), 14 * K);
    }
    // Caption: fertiges Bild vom Backend (cadence/caption.py), dasselbe wie im Render
    const cap = data.caption;
    if (cap && imgs[cap.src] && time < (capDrag ?? cap.until)) {
      const c = capRect(cap, ov.cap);
      ctx.drawImage(imgs[cap.src], c.x * K, c.y * K, c.w * K, c.h * K);
    }
  };

  const toggle = () => (playing ? pause() : play());

  // Untertitel direkt im Bild bearbeiten: Klick auf die eingeblendete Zeile hält an und macht sie zum Textfeld
  const [line, setLine] = useState(null);
  const lineAt = (e) => {
    const r = canvas.current.getBoundingClientRect();
    const y = ((e.clientY - r.top) / r.height) * H;
    const now = st.current.t;
    if (!onEditLine || !subs || now >= total || Math.abs(y - (look.subtitles?.y ?? 0.7) * H) > subs.size * 0.9) return null;
    return lineWords(now);
  };
  const lineWords = (now) => subs?.chunks.find((c) => now >= c.start && now < (c.stop ?? c.end))?.words || null;
  const click = (e) => {
    if (line) return setLine(null);
    const words = lineAt(e);
    if (!words) return toggle();
    pause();
    setLine(words);
  };
  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== "Space" || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(document.activeElement?.tagName)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="lp">
      <div className="lp-stage" ref={stage}>
        <canvas ref={canvas} width={W} height={H} className="lp-canvas" onClick={click}
          onMouseMove={(e) => { const on = !!lineAt(e); e.currentTarget.style.cursor = on ? "text" : ""; e.currentTarget.title = on ? "Klicken, um den Untertitel zu ändern" : ""; }} />
        {!playing && !line && edit === "mask" && mask && [...mask.layers].sort((a, b) => b.dst[2] * b.dst[3] - a.dst[2] * a.dst[3]).map((l) => (
          <Box key={l.id} box={l.dst} container={stage} color={l.type === "image" ? "#fafafa" : cropColor(mask, l)} dashed={l.type === "image"}
            label={l.name || (l.type === "image" ? "Bild" : "Ausschnitt")} selected={md.sel === l.id} onSelect={() => { md.setSel(l.id); md.grab(); }}
            aspect={W / H} snap={snapper(snapLines(mask.layers, l.id))} onChange={(b) => md.drag(md.setLayer(l.id, { dst: b }))} />
        ))}
        {!playing && !line && edit === "text" && t < total && (
          <>
            {data.caption && t < (capDrag ?? data.caption.until) && (() => {
              const c = capRect(data.caption, ov.cap);
              return <TextFrame label="Caption" container={stage} rect={{ cy: (c.y + c.h / 2) / 1920, w: c.w / 1080, h: c.h / 1920 }}
                onChange={(dy, k) => setOv((o) => ({ ...o, cap: { dy, k } }))}
                onEnd={(dy, k) => {
                  const n = capRect(data.caption, { dy, k });
                  onTextFrame?.("caption", { y: clamp01(look.caption.y + (n.y - data.caption.y) / 1920, 0, 0.95), ...(k !== 1 ? { scale: data.caption.scale * k } : {}) });
                }} />;
            })()}
            {subs && <TextFrame label="Untertitel" container={stage} rect={subRect(subs, t, look.subtitles.y ?? 0.7)}
              onClick={() => { const w = lineWords(t); if (w && onEditLine) setLine(w); }}
              onChange={(dy, k) => { const s = data.look.subtitles; setOv((o) => ({ ...o, sub: { y: clamp01((s.y ?? 0.7) + dy, 0.05, 0.95), scale: clamp01((s.scale || 1) * k, 0.3, 3) } })); }}
              onEnd={(dy, k) => { const s = data.look.subtitles; onTextFrame?.("subtitles", k !== 1 ? { scale: clamp01((s.scale || 1) * k, 0.3, 3) } : { y: clamp01((s.y ?? 0.7) + dy, 0.05, 0.95) }); }} />}
          </>
        )}
        {line && <LineEditor words={line} all={data.words} y={look.subtitles?.y ?? 0.7} onClose={() => setLine(null)} onSave={onEditLine} />}
        {!ready && <div className="lp-wait">Video lädt …</div>}
        {!playing && ready && !line && edit !== "mask" && <span className="lp-bigplay"><Play size={26} fill="currentColor" /></span>}
        <video ref={vA} src={sourceUrl} preload="auto" playsInline hidden onLoadedData={() => { setReady(true); seek(st.current.t); }} />
        <video ref={vB} src={sourceUrl} preload="auto" playsInline hidden muted />
        {(data?.broll || []).map((b) => (b.bild ? <img key={b.id} ref={(el) => { brollRefs.current[b.id] = el; }} src={mediaUrl(b.file)} alt="" hidden onLoad={() => seek(st.current.t)} /> :
          <video key={b.id} ref={(el) => { brollRefs.current[b.id] = el; if (el) { el.volume = Math.min(1, b.volume * 2); el.muted = muted || b.volume <= 0; } }}
            src={mediaUrl(b.file)} preload="auto" playsInline hidden />
        ))}
      </div>
      <div className="lp-controls">
        <button className="icon-btn" onClick={() => { pause(); seek(0); }} title="An den Anfang"><SkipBack size={15} /></button>
        <button className="icon-btn primary-ish" onClick={toggle} title="Abspielen/Pause (Leertaste)">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <span className="lp-time">{fmt(t)} / {fmt(dur)}</span>
        <span className="push" />
        <button className="icon-btn" onClick={() => setMuted(!muted)} title={muted ? "Ton an" : "Stumm"}>{muted ? <VolumeX size={15} /> : <Volume2 size={15} />}</button>
      </div>
      <Timeline data={data} t={t} dur={dur} onSeek={(x) => { seek(x); }} capEnd={capDrag ?? data?.caption?.until}
        onCapDrag={setCapDrag} onCapDone={onCaptionDuration}
        soc={soc} outro={outro} onSocDrag={setSocDrag} onSocDone={onSocialsDuration} />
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
  const c = S.chunks.find((x) => t >= x.start && t < (x.stop ?? x.end));
  let w = 0.6;
  if (c) {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = fontStr(S.font, S.size);
    w = Math.min(0.98, (ctx.measureText(c.text || c.words.map((x) => x.t).join("  ")).width * 1.08) / W);
  }
  return { cy: y, w: Math.max(w, 0.12), h: (S.size * 0.95) / H };
}

const snapLines = (layers, id) => {
  const o = layers.filter((l) => l.id !== id).map((l) => l.dst);
  return { x: [0, 0.5, 1, ...o.flatMap((d) => [d[0], d[0] + d[2]])], y: [0, 0.5, 1, ...o.flatMap((d) => [d[1], d[1] + d[3]])] };
};

/** Rahmen um Untertitel/Caption: ziehen = Höhe, Ecken = Größe (bleibt waagerecht mittig), Klick ohne Ziehen = onClick. */
function TextFrame({ label, rect, container, onChange, onEnd, onClick }) {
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
    <div className="lp-frame" title="Ziehen: verschieben · Ecke ziehen: Größe" onPointerDown={start("move")}
      style={{ left: `${(0.5 - rect.w / 2) * 100}%`, top: `${(rect.cy - rect.h / 2) * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}>
      <span className="lp-frame-label">{label}</span>
      {["nw", "ne", "se", "sw"].map((m) => <span key={m} className={`mhandle ${m}`} onPointerDown={start(m)} />)}
    </div>
  );
}

const bare = (w) => w.trim().replace(/^[„“"'(]+|[,.;:!?“”"')]+$/g, "");

/** Alte Wörter ↔ neuer Text → möglichst kleine Korrekturen, damit die Zeiten der übrigen Wörter bleiben. */
function lineChanges(words, text) {
  const neu = text.trim().split(/\s+/).filter(Boolean);
  const eq = (w, n) => bare(w.word) === bare(n);
  const one = (ws, ns) => ({ falsch: ws.map((w) => bare(w.raw || w.word)).join(" "), richtig: ns.join(" "), stelle: ws[0].src });
  if (neu.length === words.length) return words.flatMap((w, i) => (eq(w, neu[i]) ? [] : [one([w], [neu[i]])]));
  let a = 0, b = 0;
  while (a < words.length && a < neu.length && eq(words[a], neu[a])) a += 1;
  while (b < words.length - a && b < neu.length - a && eq(words[words.length - 1 - b], neu[neu.length - 1 - b])) b += 1;
  if (a + b === words.length) { if (a > 0) a -= 1; else b -= 1; } // nur etwas ergänzt: an ein Nachbarwort hängen
  return [one(words.slice(a, words.length - b), neu.slice(a, neu.length - b))];
}

/** Textfeld über der eingeblendeten Untertitelzeile. */
function LineEditor({ words, all, y, onClose, onSave }) {
  const before = words.map((w) => w.word.trim()).join(" ");
  const [text, setText] = useState(before);
  const [everywhere, setEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const changes = lineChanges(words, text);
  const single = changes.length === 1 && changes[0].richtig && !changes[0].falsch.includes(" ") ? changes[0] : null;
  const others = single ? new Set(all.filter((w) => bare(w.word).toLowerCase() === single.falsch.toLowerCase()).map((w) => w.src)).size - 1 : 0;
  const save = async () => {
    if (!changes.length) return onClose();
    setBusy(true);
    const ok = await onSave(single && everywhere ? [{ ...single, stelle: null }] : changes);
    if (ok) onClose(); else setBusy(false);
  };
  return (
    <div className="lp-edit" style={y > 0.75 ? { bottom: `${(1 - y) * 100 - 4}%` } : { top: `${y * 100 - 4}%` }}>
      <div className="lp-edit-row">
        <input autoFocus aria-label="Untertitel ändern" value={text} disabled={busy} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") onClose(); }} />
        <button className="icon-btn sm" disabled={busy} onClick={save} title="Speichern (Enter)"><Check size={14} /></button>
        <button className="icon-btn sm" disabled={busy} onClick={onClose} title="Abbrechen (Esc)"><X size={14} /></button>
      </div>
      {others > 0 && <label className="lp-edit-all"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />„{single.falsch}“ auch an {others === 1 ? "der anderen Stelle" : `den ${others} anderen Stellen`} ändern</label>}
    </div>
  );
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

/** Zeitleiste des fertigen Shorts: Stücke (Jump-Cuts), Zooms, Einstieg, Caption, B-Roll, Abspann, Playhead. */
function Timeline({ data, t, dur, onSeek, capEnd, onCapDrag, onCapDone, soc, outro, onSocDrag, onSocDone }) {
  const ref = useRef(null);
  if (!data || !dur) return null;
  const pct = (x) => `${(x / dur) * 100}%`;
  const at = (e) => {
    const r = ref.current.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  };
  const down = (e) => {
    e.preventDefault();
    onSeek(at(e));
    const move = (ev) => onSeek(at(ev));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Caption-Dauer: rechten Rand ziehen; ganz ans Ende = ganzer Clip (0)
  const capDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    let end = null;
    const move = (ev) => {
      end = Math.round(Math.max(0.5, Math.min(data.total, at(ev))) * 10) / 10;
      if (end > data.total - Math.max(0.3, dur * 0.015)) end = data.total;
      onCapDrag(end);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (end !== null && end !== data.caption.until) onCapDone(end >= data.total ? 0 : end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Socials-Dauer: linken Rand ziehen. Beim Abspann wächst die Zeitleiste mit, der Rand bleibt dabei unter der Maus.
  const socDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    let sec = null;
    const move = (ev) => {
      const r = ref.current.getBoundingClientRect();
      const f = Math.max(0.01, Math.min(1, (ev.clientX - r.left) / r.width));
      sec = data.outro ? data.total * (1 / f - 1) : data.total * (1 - f);
      sec = Math.round(Math.max(1, Math.min(data.outro ? 15 : data.total, sec)) * 10) / 10;
      onSocDrag(sec);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (sec !== null) onSocDone(sec);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const socEnd = soc && Math.min(soc.s1, dur);
  return (
    <div className="lp-tl" ref={ref} onPointerDown={down}>
      <div className="lp-lane">
        {data.caption && <div className="lp-mark hook" style={{ left: 0, width: pct(capEnd) }}>
          {capEnd >= data.total ? "Caption" : `${capEnd > dur * 0.25 ? "Caption " : ""}${capEnd.toFixed(1).replace(".", ",")}${capEnd > dur * 0.1 ? " s" : ""}`}
          {onCapDone && <span className="lp-grip" onPointerDown={capDown} title="Ziehen: wie lange die Caption zu sehen ist" />}
        </div>}
        {(data.broll || []).map((b) => <div key={b.id} className="lp-mark broll" style={{ left: pct(b.t0), width: pct(b.t1 - b.t0) }}>{b.bild ? "Bild" : "B-Roll"}</div>)}
      </div>
      {soc && <div className="lp-lane">
        <div className="lp-mark soc" style={{ left: pct(soc.s0), width: pct(socEnd - soc.s0) }} title={`Socials: ${(socEnd - soc.s0).toFixed(1).replace(".", ",")} s`}>
          {onSocDone && <span className="lp-grip" onPointerDown={socDown} title="Ziehen: wie lange die Socials zu sehen sind" />}
        </div>
        <span className="lp-soc-label" style={{ right: `calc(${((dur - soc.s0) / dur) * 100}% + 6px)` }}>Socials {(socEnd - soc.s0).toFixed(1).replace(".", ",")} s</span>
      </div>}
      <div className="lp-track">
        {data.pieces.map((p, i) => (
          <div key={i} className={`lp-piece ${p.src}`} style={{ left: pct(p.o0), width: pct(p.o1 - p.o0) }} title={p.src === "teaser" ? "Einstieg" : `Stück ${i + 1}`}>
            {p.zooms.map(([a, b], j) => <div key={j} className="lp-zoom" style={{ left: `${((a - p.o0) / (p.o1 - p.o0)) * 100}%`, width: `${((b - a) / (p.o1 - p.o0)) * 100}%` }} />)}
          </div>
        ))}
        {outro > 0 && <div className="lp-piece outro" style={{ left: pct(data.total), width: pct(outro) }} title="Abspann" />}
      </div>
      <div className="lp-head" style={{ left: pct(t) }} />
      <div className="lp-scale"><span>0:00</span><span>{data.pieces.length - 1 - (data.pieces[0]?.src === "teaser" ? 1 : 0)} Jump-Cuts</span><span>{fmt(dur)}</span></div>
    </div>
  );
}
