// Bewegte Bilder in der Live-Vorschau: dieselben Formeln und Maße wie cadence/bildanim.py, Änderungen immer in beiden machen.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const PAD = 60, RADIUS = 28, BLUR = 20, DROP = 10;

/** → {dx: Anteil der Bildbreite, s: Größe, a: Deckkraft} x Sekunden nach Beginn, d = Dauer. */
export function pose(anim, x, d, seite) {
  const rein = Math.min(0.45, d * 0.3), raus = Math.min(0.3, d * 0.25);
  const u = clamp(x / rein, 0, 1), v = clamp((x - d + raus) / raus, 0, 1);
  const e = 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
  const push = (1 + 0.06 * clamp(x / d, 0, 1)) * (1 - 0.6 * v * v);
  if (anim === "zoom") return { dx: 0, s: (0.4 + 0.6 * e) * push, a: Math.min(1, u * 3) * (1 - v * v) };
  return { dx: seite * (1 - e) * 0.9, s: (0.7 + 0.3 * e) * push, a: Math.min(1, u * 4) * (1 - v * v) };
}

const cards = new Map();

/** Bild (oder leerer Platzhalter) mit runden Ecken und Schatten, einmal gezeichnet und dann nur noch bewegt. K = Vorschau-Pixel je Pixel im Short. */
function card(b, el, w, h, K) {
  const key = [b.id, b.file, w | 0, h | 0, b.fit, b.spiel, b.szene].join("|");
  if (cards.has(key)) return cards.get(key);
  if (cards.size > 40) cards.clear();
  const make = (cw, ch) => Object.assign(document.createElement("canvas"), { width: Math.ceil(cw), height: Math.ceil(ch) });
  let iw = w, ih = h;
  if (el && b.fit !== "cover") { const k = Math.min(w / el.naturalWidth, h / el.naturalHeight); iw = el.naturalWidth * k; ih = el.naturalHeight * k; }
  const pic = make(iw, ih), c = pic.getContext("2d");
  if (el) {
    const k = Math.max(iw / el.naturalWidth, ih / el.naturalHeight), dw = el.naturalWidth * k, dh = el.naturalHeight * k;
    c.imageSmoothingQuality = "high";
    c.drawImage(el, (iw - dw) / 2, (ih - dh) / 2, dw, dh);
    const px = c.getImageData(0, 0, pic.width, pic.height).data;
    let clear = false;
    const step = 4 * 7;
    for (let i = 3; i < px.length && !clear; i += step) clear = px[i] < 250 && (i >> 2) % pic.width < pic.width - 2 && i < px.length - pic.width * 8;
    if (!clear && w < 0.99 * 1080 * K) { c.globalCompositeOperation = "destination-in"; c.beginPath(); c.roundRect(0, 0, iw, ih, RADIUS * K); c.fill(); }
  } else {
    c.beginPath(); c.roundRect(2, 2, iw - 4, ih - 4, RADIUS * K);
    c.fillStyle = "rgba(24, 24, 27, 0.88)"; c.fill();
    c.setLineDash([9, 7]); c.lineWidth = 2; c.strokeStyle = "#34d399"; c.stroke();
    c.textAlign = "center"; c.textBaseline = "middle";
    c.font = "600 18px Inter, sans-serif"; c.fillStyle = "#fafafa";
    const rows = [];
    for (const word of (b.spiel || b.szene || "Bild").split(" ")) {
      const last = rows[rows.length - 1];
      if (last && c.measureText(`${last} ${word}`).width <= iw - 20) rows[rows.length - 1] = `${last} ${word}`; else rows.push(word);
    }
    rows.slice(0, 3).forEach((r, i, a) => c.fillText(r, iw / 2, ih * 0.26 + (i - (a.length - 1) / 2) * 22, iw - 16));
  }
  const out = make(w + 2 * PAD * K, h + 2 * PAD * K), o = out.getContext("2d");
  if (el) Object.assign(o, { shadowColor: "rgba(0,0,0,0.5)", shadowBlur: 2 * BLUR * K, shadowOffsetY: DROP * K });
  o.drawImage(pic, (out.width - iw) / 2, (out.height - ih) / 2);
  cards.set(key, out);
  return out;
}

/** ruhig: angehalten und ausgewählt, dann steht das Bild an seinem Platz. */
export function drawBild(ctx, b, el, time, W, H, K, ruhig) {
  const w = b.box[2] * W, h = b.box[3] * H, im = card(b, el, w, h, K);
  const { dx, s, a } = ruhig ? { dx: 0, s: 1, a: 1 } : b.anim ? pose(b.anim, time - b.t0, b.t1 - b.t0, b.seite) : { dx: 0, s: 1, a: Math.min(1, (time - b.t0) / 0.2, (b.t1 - time) / 0.2) };
  ctx.save();
  ctx.globalAlpha = clamp(a, 0, 1);
  ctx.translate(b.box[0] * W + w / 2 + dx * W, b.box[1] * H + h / 2);
  ctx.scale(s, s);
  ctx.drawImage(im, -im.width / 2, -im.height / 2);
  ctx.restore();
}

const ABGANG = 0.25;
export const klangUrl = (klang, seite = -1) => `/api/woosh.wav?klang=${klang || "whoosh"}&seite=${seite}`;

/** Alle Whooshs des Shorts: [{at, url, volume}], Zeiten wie bildanim.mix. */
export function whooshes(list) {
  return (list || []).filter((b) => b.woosh > 0).flatMap((b) => {
    const next = list.some((o) => o !== b && o.woosh > 0 && o.t0 > b.t1 - 0.4 && o.t0 < b.t1 + 0.4);
    const url = klangUrl(b.klang, b.seite);
    return [{ at: b.t0, url, volume: b.woosh }, ...(next ? [] : [{ at: Math.max(b.t0, b.t1 - ABGANG), url: `${url}&raus=true`, volume: b.woosh }])];
  });
}
