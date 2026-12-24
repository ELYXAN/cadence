// Bewegung der Untertitel – gleiche Formeln wie cadence/submotion.py (dort erklärt). Änderungen immer an beiden Stellen.
const COLOR_IN = 0.09, COLOR_OUT = 0.16, BACK = 0.18;

export function spring(t, peak, over) {
  if (t <= 0) return 0;
  const w = Math.PI / peak, z = -Math.log(over) / peak;
  return 1 - Math.exp(-z * t) * (Math.cos(w * t) + (z / w) * Math.sin(w * t));
}
export const smooth = (v) => { const x = Math.min(1, Math.max(0, v)); return x * x * (3 - 2 * x); };

const LINES = { jump: [0.72, 0.55, 0.15, 0.12], pop: [0.8, 0, 0.13, 0.14], bounce: [1, 0.45, 0.16, 0.14], soft: [0.94, 0, 0.14, 0.02], none: [1, 0, 0.1, 0.02] };

function active(i, e) {
  const t = Math.max(0, e), x = t / 0.08;
  let r = i.tilt * x * Math.exp(1 - x);
  if (i.wiggle) r += 5 * Math.exp(-t / 0.16) * Math.sin((2 * Math.PI * t) / 0.22);
  return [1 + (i.hold - 1) * spring(e, 0.12, 0.3), r];
}

/** → [dx, dy, Größe, Drehung (ASS-Richtung), Farbanteil aktiv, Deckkraft] */
export function state(i, t) {
  const [s0, y0, peak, over] = LINES[i.line];
  const k = spring(t - i.t0, peak, over);
  const line = s0 + (1 - s0) * k, dy = y0 * i.size * (1 - k);
  let s, r, c;
  if (t < i.b) {
    [s, r] = active(i, t - i.a);
    c = smooth((t - i.a) / COLOR_IN);
  } else {
    [s, r] = active(i, i.b - i.a);
    const back = 1 - smooth((t - i.b) / BACK);
    s = 1 + (s - 1) * back;
    r *= back;
    c = smooth((i.b - i.a) / COLOR_IN) * (1 - smooth((t - i.b) / COLOR_OUT));
  }
  if (i.a <= i.t0 && t < i.b) c = 1;
  let alpha = i.fresh ? smooth((t - i.t0) / 0.09) : 1;
  if (i.show > i.t0) {
    const e = t - i.show;
    alpha = smooth(e / 0.07);
    s *= 0.8 + 0.2 * spring(e, 0.11, 0.1);
  }
  if (i.last) alpha *= smooth((i.t1 - t) / 0.1);
  return [i.dx * line, i.dy * line + dy, s * line, r, c, alpha];
}

export function mix(a, b, x) {
  const p = (c, k) => parseInt(c.slice(k, k + 2), 16);
  return `rgb(${[1, 3, 5].map((k) => Math.round(p(a, k) + (p(b, k) - p(a, k)) * x)).join(",")})`;
}

const DIM = "#D2D2D2";
const FX = { jump: "jump", pop: "pop", bounce: "bounce", typewriter: "none", karaoke: "none", minimal: "none" };

/** Zeilen → bewegte Wörter, wie subtitles.py `_place`. lines: [{start, end, words: [{t, start, end, em}]}] */
export function place(lines, { anim, size, space, width, maxW, measure, colors, highlight, emphasis }) {
  const out = [];
  let ci = 0;
  lines.forEach((ln, n) => {
    const nxt = n + 1 < lines.length ? lines[n + 1].start : Infinity;
    const prev = n ? out[out.length - 1].t1 : -1;
    const t0 = ln.start, t1 = Math.min(nxt, Math.max(ln.end + 0.15, t0 + 0.3));
    const widths = ln.words.map((w) => measure(w.t));
    const rows = wrap(widths, space, maxW);
    const items = [];
    rows.forEach((row, r) => {
      const total = row.reduce((s, j) => s + widths[j], 0) + space * (row.length - 1);
      let cx = -total / 2;
      row.forEach((j) => {
        const w = ln.words[j];
        const a = Math.min(t1, Math.max(t0, w.start));
        const b = Math.max(a, Math.min(t1, j + 1 < ln.words.length ? Math.max(ln.words[j + 1].start, a + 0.06) : t1 + 1));
        const room = row.length > 1 ? space * 0.35 : (width * 0.93 - total) * 0.35;
        const limit = 1 + (2 * Math.max(room, 0)) / Math.max(widths[j], 1);
        const bunt = anim === "bunt", clean = anim === "clean";
        const sign = ci % 2 ? 1 : -1;
        const calm = clean || anim === "karaoke" || anim === "minimal";
        items.push({
          text: w.t, dx: cx + widths[j] / 2, dy: (r - (rows.length - 1) / 2) * size * 1.1, size,
          line: bunt ? "soft" : clean ? (w.em ? "pop" : "soft") : FX[anim], t0, t1, fresh: anim !== "minimal" && t0 - prev > 0.02, last: anim !== "minimal" && nxt - t1 > 0.02,
          show: anim === "typewriter" ? a : t0, a, b, hold: calm ? 1 : Math.min(w.em ? 1.2 : 1.13, Math.max(1.03, limit)),
          tilt: bunt ? sign * (2 + (ci % 3) * 0.6) : 0, wiggle: !calm && !!w.em,
          idle: clean ? (w.em ? highlight : "#FFFFFF") : bunt ? DIM : w.em ? emphasis : "#FFFFFF",
          on: clean ? (w.em ? highlight : "#FFFFFF") : bunt ? colors[ci % colors.length] : w.em ? emphasis : highlight,
        });
        ci += 1;
        cx += widths[j] + space;
      });
    });
    out.push({ t0, t1, items, words: ln.src || ln.words });
  });
  return out;
}

/** Wortbreiten → Zeilen (Listen von Wortnummern), möglichst gleich lang. */
function wrap(widths, space, maxW) {
  const greedy = (limit) => {
    const rows = [[]];
    let cur = 0;
    widths.forEach((w, j) => {
      const row = rows[rows.length - 1];
      if (row.length && cur + space + w > limit) { rows.push([j]); cur = w; } else { cur += (row.length ? space : 0) + w; row.push(j); }
    });
    return rows;
  };
  const rows = greedy(maxW);
  if (rows.length === 1) return rows;
  for (let k = 50; k < 100; k += 5) { const r = greedy((maxW * k) / 100); if (r.length === rows.length) return r; }
  return rows;
}
