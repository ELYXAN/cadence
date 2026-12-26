// Rechenteil der Zeitleiste im Clip-Studio (Oberfläche: components/Timeline.jsx). Spiegelt cadence/broll.py:
// out_time, lanes, timeline. So stimmt das Bild sofort nach dem Loslassen, ohne auf den Server zu warten.

export const MIN = { broll: 0.5, caption: 0.5, socials: 1, text: 0.5, zoom: 0.4 };
export const r2 = (x) => Math.round(x * 100) / 100;
export const r3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isImage = (p) => /\.(png|jpe?g|webp)$/i.test(p || "");
const mains = (pieces) => (pieces || []).filter((p) => p.src === "main");

/** Beginn einer Einblendung im fertigen Short (null = außerhalb des Clips). */
export function outTime(b, pieces) {
  const main = mains(pieces);
  if (b.vorab != null) return Math.min(b.vorab, main[0]?.o0 ?? 0);
  for (const s of main) {
    if (b.at >= s.start - 0.05 && b.at < s.end) return s.o0 + Math.max(0, b.at - s.start);
    if (b.at < s.start) return s.o0;
  }
  return null;
}

/** Umkehrung: Zeit im Short → gespeicherte Stelle. Im Einstieg gibt es keine eigene Quellzeit, dort zählt `vorab`. */
export function placeAt(t, pieces) {
  const main = mains(pieces);
  if (!main.length) return { at: 0, vorab: null };
  if (t < main[0].o0 - 0.005) return { at: r2(main[0].start), vorab: r2(Math.max(0, t)) };
  const p = main.filter((x) => x.o0 <= t + 0.005).pop() || main[0];
  return { at: r2(Math.min(p.end - 0.02, p.start + Math.max(0, t - p.o0))), vorab: null };
}

/** Die nächsten Wörter ab einer Quellzeit (Beschriftung „ab …“ in der Liste). */
export const anchorAt = (at, words) => (words || []).filter((w) => !w.teaser && w.src >= at - 0.05).slice(0, 5).map((w) => w.word.trim()).join(" ");

const overlap = (a, b) => a.t0 < b.t1 - 0.005 && b.t0 < a.t1 - 0.005;

/** Ebenen lückenlos nummerieren, unterste zuerst; ohne Ebene: über alles, was sich überlappt. */
export function lanes(entries) {
  const list = entries.map((e) => ({ ...e }));
  const done = list.filter((e) => e.spur != null);
  for (const e of list) {
    if (e.spur != null) continue;
    e.spur = Math.max(0, ...done.filter((d) => overlap(d, e)).map((d) => d.spur + 1));
    done.push(e);
  }
  const rank = [...new Set(list.map((e) => e.spur))].sort((a, b) => a - b);
  return list.map((e) => ({ ...e, spur: rank.indexOf(e.spur) })).sort((a, b) => a.spur - b.spur);
}

/** Gespeicherte Einblendungen → Einträge der Zeitleiste. */
export function entries(items, pieces, total) {
  return lanes((items || []).flatMap((b) => {
    const t0 = b.status === "aktiv" && (b.file || b.platzhalter) ? outTime(b, pieces) : null;
    if (t0 === null || t0 >= total - 0.3) return [];
    return [{ ...b, bild: !b.file || isImage(b.file), t0, t1: Math.min(t0 + b.dur, total) }];
  }));
}

/** Zooms des Feinschnitts → Blöcke der Zeitleiste (Beginn und Ende hängen an der Quellzeit wie in feinschnitt.zooms). */
export function zoomBlocks(fein, pieces, total) {
  return (fein?.items || []).filter((i) => i.art === "zoom" && i.aktiv).flatMap((i) => {
    const main = mains(pieces);
    if (!main.length || i.end <= main[0].start || i.start >= main[main.length - 1].end) return [];
    const t0 = outTime({ at: i.start }, pieces), t1 = Math.min(outTime({ at: i.end }, pieces) ?? total, total);
    return t0 != null && t1 - t0 > 0.05 ? [{ id: i.id, t0: r2(t0), t1: r2(t1), langsam: i.verlauf === "langsam" }] : [];
  });
}
/** Zeitspanne im Short → Quellzeiten. Das Ende gehört zum Stück davor, nicht zum nächsten. */
export const spanAt = (t0, t1, pieces) => ({ start: placeAt(t0, pieces).at, end: r2(placeAt(Math.max(t0, t1 - 0.03), pieces).at + 0.03) });

/** Clip-Rand um `d` Sekunden (im Short gemessen) verschieben. d > 0: länger, dann zählt die Zeit im Original. */
export function trimEdge(side, d, clip, pieces, total, limit = Infinity) {
  const first = mains(pieces)[0]?.o0 || 0;
  if (side === "start") return d > 0 ? r2(Math.max(0, clip.start - d)) : r2(Math.min(clip.end - 3, d < 0 ? placeAt(first - d, pieces).at : clip.start));
  return d > 0 ? r2(Math.min(limit, clip.end + d)) : r2(Math.max(clip.start + 3, d < 0 ? spanAt(0, total + d, pieces).end : clip.end));
}

/** Kleinste freie Ebene ab `want`, damit sich zwei Einblendungen in derselben Zeile nicht verdecken. */
export function freeLane(want, block, others) {
  let s = Math.max(0, want);
  while (others.some((o) => o.spur === s && overlap(o, block))) s += 1;
  return s;
}

/** Vorschau-Daten mit einer (laufenden) Änderung. */
export function applyChange(data, c) {
  if (!data || !c) return data;
  if (c.kind === "broll") {
    const { kind, id, ...patch } = c; // eslint-disable-line no-unused-vars
    return { ...data, broll: data.broll.map((b) => (b.id === id ? { ...b, ...patch } : b)).sort((a, b) => a.spur - b.spur) };
  }
  if (c.kind === "caption") return data.caption ? { ...data, caption: { ...data.caption, from: c.t0, until: c.t1 } } : data;
  if (c.kind === "text") return { ...data, texts: data.texts.map((x) => (x.id === c.id ? { ...x, t0: c.t0, t1: c.t1 } : x)) };
  if (c.kind === "zoom") return { ...data, zooms: data.zooms.map((x) => (x.id === c.id ? { ...x, t0: c.t0, t1: c.t1 } : x)) };
  if (c.kind === "socials") {
    return data.socials ? { ...data, outro: c.mode === "outro" ? c.t1 - c.t0 : c.keepOutro ? data.outro : 0,
      socials: { ...data.socials, mode: c.mode, s0: c.t0, s1: c.t1 } } : data;
  }
  return data;
}

/** Neue Zeiten beim Ziehen. b: {kind, t0, t1, src_start?, mode?}, d: Sekunden, snap: Zeit → Zeit (oder null). */
export function dragTimes(b, mode, d, { total, snap, srcDur = Infinity }) {
  const min = MIN[b.kind], len = b.t1 - b.t0;
  let guide = null;
  const fit = (x) => { const s = snap?.(x); if (s == null) return x; guide = s; return s; };
  if (b.kind === "socials" && b.mode === "outro") {
    if (mode === "r") return { t0: total, t1: total + clamp(len + d, 1, 15), mode: "outro", guide };
    if (total + d > total - len / 2) return { t0: total, t1: total + len, mode: "outro", guide }; // noch kaum bewegt: bleibt Abspann
    b = { ...b, mode: "overlay" };
  }
  let { t0, t1 } = b;
  if (mode === "move") {
    const n = Math.min(len, total);
    const raw = b.t0 + d, a = snap?.(raw), e = snap?.(raw + n);
    let x = raw;
    if (a != null && (e == null || Math.abs(a - raw) <= Math.abs(e - raw - n))) { x = a; guide = a; } else if (e != null) { x = e - n; guide = e; }
    t0 = clamp(x, 0, total - n);
    if (Math.abs(t0 - x) > 1e-6) guide = null;
    t1 = t0 + n;
  } else if (mode === "l") {
    const lo = b.kind === "broll" && !b.bild ? Math.max(0, b.t0 - (b.src_start || 0)) : 0;
    t0 = clamp(fit(b.t0 + d), lo, Math.min(b.t1, total) - min);
  } else {
    t1 = clamp(fit(b.t1 + d), b.t0 + min, Math.max(b.t0 + min, Math.min(total, b.t0 + srcDur)));
  }
  const out = { t0: r2(t0), t1: Math.abs(t1 - total) < 0.006 ? total : r2(t1), guide };
  if (b.kind === "socials") out.mode = "overlay";
  if (b.kind === "broll") out.src_start = mode === "l" && !b.bild ? r2(Math.max(0, (b.src_start || 0) + out.t0 - b.t0)) : b.src_start;
  return out;
}

// ---------------------------------------------------------------- Schnitte von Hand (cadence/handschnitt.py)

const minus = (spans, holes) => holes.reduce((list, [x, y]) => list.flatMap(([a, b, ...r]) => [[a, Math.min(b, x), ...r], [Math.max(a, y), b, ...r]].filter(([p, q]) => q - p > 1e-6)), spans);

/** Schnitt `old` {a, b} auf `next` {a, b} stellen. auto: automatische Lücken. → neuer Wert für clip.handschnitt */
export function moveCut(hand, auto, old, next) {
  const hull = [Math.min(old.a, next.a), Math.max(old.b, next.b)];
  const own = !(auto || []).some(([a, b]) => a <= old.b + 0.03 && b >= old.a - 0.03);
  const now = next.b - next.a > 0.002 ? [[next.a, next.b]] : [];
  const kept = minus([hull], now);
  return {
    rein: [...minus(hand?.rein || [], [hull]), ...kept.flatMap(([a, b]) => (auto || []).map(([x, y]) => [Math.max(a, x), Math.min(b, y)]).filter(([p, q]) => q - p > 1e-6))],
    raus: [...minus(hand?.raus || [], [hull]), ...minus(now, auto || []).map(([a, b]) => [a, b, own])],
  };
}

export const cutId = (c) => c.rand || r2((c.a + c.b) / 2);
/** Gewählter Schnitt: nach dem Verschieben liegt seine Mitte etwas anders. */
export const findCut = (cuts, id) => (cuts || []).find((c) => c.rand === id)
  || (typeof id === "number" ? (cuts || []).filter((c) => !c.rand && id >= c.a - 0.25 && id <= c.b + 0.25).sort((p, q) => Math.abs(cutId(p) - id) - Math.abs(cutId(q) - id))[0] : null) || null;

/** Untertitel für die Zeitleiste: Zeilen (eine von Hand gesetzte ist ein Block, auch wenn sie in mehreren Einblendungen läuft) und die Lücken dazwischen. */
export function subBlocks(shown, total, pieces) {
  const main = pieces?.find((p) => p.src === "main")?.o0 || 0; // Grenze zwischen Einstieg und Clip, darüber geht keine Zeile
  const lines = [];
  for (const l of shown || []) {
    const zeile = l.words[0]?.zeile, last = lines[lines.length - 1], teaser = !!l.words[0]?.teaser;
    if (zeile && last?.zeile === zeile && last.teaser === teaser) { last.t1 = l.t1; last.words = [...last.words, ...l.words]; } else lines.push({ t0: l.t0, t1: l.t1, words: l.words, zeile, teaser });
  }
  const gaps = [];
  lines.forEach((l, i) => {
    l.text = l.words.map((w) => w.word.trim()).join(" ");
    l.key = l.zeile || `w${l.words[0]?.src}`;
    l.id = `${l.key}${l.teaser ? "t" : ""}`;
    const a = lines[i - 1], b = lines[i + 1];
    l.left = a?.teaser === l.teaser ? a : null; // Nachbarn, die beim Ziehen Platz machen
    l.right = b?.teaser === l.teaser ? b : null;
    l.prev = Math.min(l.t0, l.left ? l.left.t1 : l.teaser ? 0 : main);
    l.next = Math.max(l.t1, l.right ? l.right.t0 : l.teaser ? main : total);
    if (!l.left && l.t0 - l.prev >= 0.4) gaps.push([l.prev, l.t0]);
    if (l.next - l.t1 >= 0.4) gaps.push([l.t1, l.next]);
  });
  if (!lines.length && total) gaps.push([main, total]);
  return { lines, gaps };
}

/** Zeitspanne im Short → Quellzeiten, auch im Einstieg (untertitel.py rechnet zurück). */
export function sourceSpan(t0, t1, pieces) {
  const at = (t) => { const p = (pieces || []).filter((x) => x.o0 <= t + 0.001).pop() || pieces[0]; return Math.min(p.end, p.start + Math.max(0, t - p.o0)); };
  return { start: r3(at(t0)), end: r3(at(t1 - 0.01) + 0.01) };
}
