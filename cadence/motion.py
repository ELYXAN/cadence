"""Motion Graphics für Shorts (Referenz: content/references/shorts-motion-graphics.md).

Punktuelle Effekte, die eine Aussage verstärken – keine Dauerbeschallung:
  kernaussage  – Hintergrund wird unscharf und abgedunkelt, die Aussage steht groß und gestapelt in der Mitte
  zahl         – Zähler-Karte: die Zahl zählt hoch, darunter eine kurze Beschriftung
  markierungen – ein Wort wird beim Sprechen rot umkreist oder durchgestrichen (Strich „zeichnet“ sich)

Die KI schlägt die Effekte pro Clip vor (Text exakt aus dem Transkript); die Zeiten ergeben sich, indem der Text
in den Wortzeiten gesucht wird. Alles ist als ASS (libass) bzw. ein ffmpeg-Overlay umgesetzt.
"""
from __future__ import annotations

import re

from . import llm
from .config import OUT_H, OUT_W

ACCENT = "&H003C3CFF&"     # Rot (BGR) – die eine Akzentfarbe
ACCENT_S = "&H003C3CFF"    # dasselbe ohne abschließendes & (für Style-Zeilen)
MARK_KINDS = ("kreis", "durchstreichen")

SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["kernaussage", "zahl", "markierungen"],
    "description": "Motion Graphics – sparsam: nur wenn es den Clip wirklich stärkt, sonst leer lassen",
    "properties": {
        "kernaussage": {"type": "string", "description": "Die eine stärkste Aussage des Clips, 3-9 Wörter WÖRTLICH aus dem Transkript (zusammenhängend); leer, wenn keine heraussticht"},
        "zahl": {
            "type": "object", "additionalProperties": False, "required": ["text", "wert", "label"],
            "properties": {
                "text": {"type": "string", "description": "Wörtliche Stelle aus dem Transkript, in der die Zahl gesagt wird (2-6 Wörter); leer, wenn keine markante Zahl vorkommt"},
                "wert": {"type": "string", "description": "Die Zahl als Ziffern, z. B. 200, 0,8 %, 94"},
                "label": {"type": "string", "description": "Kurze Beschriftung, max. 3 Wörter, z. B. TODE, STUNDEN, HABEN DIE PLATIN"},
            },
        },
        "markierungen": {
            "type": "array", "maxItems": 2,
            "description": "Max. 2 einzelne Wörter, die beim Sprechen rot markiert werden",
            "items": {
                "type": "object", "additionalProperties": False, "required": ["wort", "art"],
                "properties": {
                    "wort": {"type": "string", "description": "Ein Wort wörtlich aus dem Transkript"},
                    "art": {"type": "string", "enum": list(MARK_KINDS), "description": "kreis = hervorheben, durchstreichen = verneint/widerlegt/„eben nicht“"},
                },
            },
        },
    },
}

PROMPT_RULES = """
Motion Graphics (Feld motion) – sparsam, nur wo es die Aussage verstärkt:
- kernaussage: die EINE Aussage, die hängen bleiben soll (3-9 Wörter, wörtlich, zusammenhängend). Sie wird groß
  über unscharfem Hintergrund eingeblendet. Lieber leer als eine schwache.
- zahl: nur bei einer markanten Zahl (Tode, Stunden, Prozent, Jahre, Trophäen) – wird als Zähler-Karte gezeigt.
- markierungen: höchstens 2 einzelne Wörter: „kreis“ für das Schlüsselwort, „durchstreichen“ für etwas, das
  verneint oder widerlegt wird.
"""


def empty() -> dict:
    return {"kernaussage": "", "zahl": {"text": "", "wert": "", "label": ""}, "markierungen": []}


def clean(m: dict | None) -> dict:
    m = m or {}
    z = m.get("zahl") or {}
    out = {
        "kernaussage": str(m.get("kernaussage") or "").strip()[:90],
        "zahl": {"text": str(z.get("text") or "").strip(), "wert": str(z.get("wert") or "").strip()[:8],
                 "label": str(z.get("label") or "").strip()[:28]},
        "markierungen": [{"wort": str(x.get("wort") or "").strip(), "art": x.get("art") if x.get("art") in MARK_KINDS else "kreis"}
                         for x in (m.get("markierungen") or []) if str(x.get("wort") or "").strip()][:2],
    }
    if not out["zahl"]["wert"]:
        out["zahl"] = {"text": "", "wert": "", "label": ""}
    return out


def is_empty(m: dict | None) -> bool:
    m = clean(m)
    return not (m["kernaussage"] or m["zahl"]["wert"] or m["markierungen"])


# ---------------------------------------------------------------- KI-Vorschlag für einen bestehenden Clip

def suggest(clip: dict, words: list[dict]) -> dict:
    text = " ".join(w["word"].strip() for w in words if clip["start"] - 0.05 <= w["start"] <= clip["end"] + 0.05)
    prompt = ("Du bist Short-Form-Editor. Schlage für diesen Short-Clip Motion Graphics vor. Alle Texte müssen "
              "WÖRTLICH im Transkript vorkommen. Deutsch.\n" + PROMPT_RULES +
              f"\nTitel: {clip.get('title', '')}\nTranskript des Clips:\n{text}\n\nAntworte ausschließlich im JSON-Format.")
    return clean(llm.ask("claude", prompt, SCHEMA))


# ---------------------------------------------------------------- Text in Wortzeiten finden

def _norm(w: str) -> str:
    return re.sub(r"[^\wäöüß%]", "", w.lower())


def find_phrase(words: list[dict], phrase: str) -> tuple[float, float, int, int] | None:
    """Sucht die Wortfolge (tolerant: ≥ 70 % Treffer). Liefert (start, end, i_von, i_bis) oder None."""
    target = [t for t in (_norm(x) for x in phrase.split()) if t]
    if not target:
        return None
    toks = [_norm(w["word"]) for w in words]
    best, best_score = None, 0.0
    n = len(target)
    for i in range(len(toks)):
        if toks[i] != target[0] and (i + 1 >= len(toks) or toks[i + 1] != target[min(1, n - 1)]):
            continue
        window = toks[i:i + n]
        score = sum(1 for a, b in zip(window, target) if a == b) / n
        if score > best_score:
            best, best_score = i, score
    if best is None or best_score < 0.7:
        return None
    j = min(len(words) - 1, best + n - 1)
    return words[best]["start"], words[j]["end"], best, j


# ---------------------------------------------------------------- Effekte für den Renderer

def _ts(t: float) -> str:
    t = max(0.0, t)
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def _esc(t: str) -> str:
    return t.replace("\\", "").replace("{", "(").replace("}", ")")


def _stack(text: str, max_chars: int = 11) -> list[str]:
    """Aussage in 2–3 Zeilen umbrechen (gestapelte Typo)."""
    words, lines, cur = text.split(), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > max_chars:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    return lines[:4]


def _num_value(wert: str) -> tuple[float, int, str]:
    """'0,8 %' → (0.8, 1 Nachkommastelle, ' %')"""
    m = re.match(r"\s*([\d.]+(?:,\d+)?)\s*(.*)", wert)
    if not m:
        return 0.0, 0, wert
    raw, suffix = m.group(1), m.group(2)
    dec = len(raw.split(",")[1]) if "," in raw else 0
    try:
        val = float(raw.replace(".", "").replace(",", "."))
    except ValueError:
        val = 0.0
    return val, dec, (" " + suffix if suffix else "")


def build(motion: dict, out_words: list[dict], total: float, layout: str, font: str,
          emphasis: set[str] | None = None) -> dict:
    """Effekte auf der fertigen Zeitachse.

    Liefert {"styles": str, "events": [ASS-Zeilen], "blur": [(t0, t1)], "hide": [(t0, t1)]}
    – hide: Zeitfenster, in denen die normalen Untertitel ausgeblendet werden (Kernaussage steht groß da).
    Markierte Wörter bekommen in out_words das Feld "mark" (gezeichnet vom Untertitel-Renderer).
    """
    m = clean(motion)
    res = {"styles": "", "events": [], "blur": [], "hide": []}
    words = [w for w in out_words if not w.get("teaser")]
    if not words:
        return res
    big = 132
    res["styles"] = (
        f"Style: MgBig,{font},{big},&H00FFFFFF,&H00FFFFFF,&H00141414,&H96000000,-1,0,0,0,100,100,0,0,1,3,8,5,40,40,0,1\n"
        f"Style: MgCard,{font},150,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,40,40,0,1\n"
        f"Style: MgLabel,{font},46,&H00B4B4B4,&H00B4B4B4,&H00000000,&H00000000,-1,0,0,0,100,100,3,0,1,0,0,5,40,40,0,1\n"
        f"Style: MgShape,{font},20,{ACCENT_S},{ACCENT_S},{ACCENT_S},&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n"
    )
    cx = OUT_W // 2

    # 1) Kernaussage: unscharfer Hintergrund + gestapelte große Typo
    hit = find_phrase(words, m["kernaussage"]) if m["kernaussage"] else None
    if hit:
        t0, t1 = max(0.0, hit[0] - 0.08), min(total, hit[1] + 0.45)
        res["blur"].append((t0, t1))
        res["hide"].append((t0, t1))
        lines = _stack(" ".join(w["word"].strip() for w in words[hit[2]:hit[3] + 1]).upper().replace(",", "").replace(".", ""))
        emph = emphasis or set()
        lh = int(big * 1.02)
        y0 = OUT_H // 2 - (len(lines) - 1) * lh // 2
        for k, line in enumerate(lines):
            parts = []
            for word in line.split():
                parts.append(f"{{\\c&H001FD2FF&}}{_esc(word)}{{\\c&HFFFFFF&}}" if _norm(word) in emph else _esc(word))
            delay = 60 + k * 110
            res["events"].append(
                f"Dialogue: 4,{_ts(t0)},{_ts(t1)},MgBig,,0,0,0,,{{\\pos({cx},{y0 + k * lh})\\alpha&HFF&"
                f"\\t({delay},{delay + 140},\\alpha&H00&)\\fscx85\\fscy85\\t({delay},{delay + 160},\\fscx100\\fscy100)"
                f"\\fad(0,160)}}{' '.join(parts)}")

    # 2) Zähler-Karte
    z = m["zahl"]
    hit = find_phrase(words, z["text"]) if z["wert"] and z["text"] else None
    if hit and not any(a <= hit[0] <= b for a, b in res["hide"]):
        t0, t1 = max(0.0, hit[0] - 0.1), min(total, max(hit[1] + 1.6, hit[0] + 2.4))
        cy = int(OUT_H * (0.66 if layout == "gaming" else 0.30))
        w, h = 620, 300
        x0, y0 = cx - w // 2, cy - h // 2
        card = (f"{{\\an7\\pos({x0},{y0})\\p1\\bord2\\3c&H00404040&\\c&H00121212&\\alpha&H06&\\shad0"
                f"\\fad(120,150)\\fscx92\\fscy92\\t(0,140,\\fscx100\\fscy100)}}"
                f"m 24 0 l {w - 24} 0 b {w} 0 {w} 0 {w} 24 l {w} {h - 24} b {w} {h} {w} {h} {w - 24} {h} "
                f"l 24 {h} b 0 {h} 0 {h} 0 {h - 24} l 0 24 b 0 0 0 0 24 0{{\\p0}}")
        res["events"].append(f"Dialogue: 5,{_ts(t0)},{_ts(t1)},MgShape,,0,0,0,,{card}")
        # roter Akzentstreifen oben auf der Karte
        res["events"].append(f"Dialogue: 6,{_ts(t0 + 0.12)},{_ts(t1)},MgShape,,0,0,0,,"
                             f"{{\\an7\\pos({x0 + 40},{y0 + 34})\\p1\\bord0\\shad0\\c{ACCENT}\\fad(0,150)}}m 0 0 l 90 0 90 8 0 8{{\\p0}}")
        val, dec, suffix = _num_value(z["wert"])
        steps = 14
        dur = 0.7
        for s in range(steps + 1):
            a = t0 + 0.12 + dur * s / steps
            b = t0 + 0.12 + dur * (s + 1) / steps if s < steps else t1
            v = val * (1 - (1 - s / steps) ** 3)  # bremst zum Ende ab
            txt = f"{v:,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".") + suffix
            res["events"].append(f"Dialogue: 6,{_ts(a)},{_ts(b)},MgCard,,0,0,0,,{{\\pos({cx},{cy - 22})"
                                 f"{'\\fad(0,150)' if s == steps else ''}}}{_esc(txt)}")
        if z["label"]:
            res["events"].append(f"Dialogue: 6,{_ts(t0 + 0.25)},{_ts(t1)},MgLabel,,0,0,0,,"
                                 f"{{\\pos({cx},{cy + 92})\\fad(150,150)}}{_esc(z['label'].upper())}")

    # 3) Markierungen: Wort-Index merken – gezeichnet wird mit den Untertiteln (dort ist die Wortposition bekannt)
    for mk in m["markierungen"]:
        target = _norm(mk["wort"])
        for i, w in enumerate(out_words):
            if not w.get("teaser") and _norm(w["word"]) == target and not any(a <= w["start"] <= b for a, b in res["hide"]):
                w["mark"] = mk["art"]
                break
    return res


def mark_shape(art: str, text: str, size: int, x: int, y: int, dur_ms: int) -> str:
    """Roter Kreis (Ellipse) bzw. Strich um/über ein Wort; der Strich wird von links nach rechts „gezeichnet“."""
    w = max(80, int(len(text) * size * 0.66))  # Breite grob aus Zeichenzahl (Segoe UI Black, Großbuchstaben)
    if art == "durchstreichen":
        lw, lh = w + 30, max(8, size // 10)
        x0, y0 = x - lw // 2, y - lh // 2 + size // 12
        shape = f"m 0 0 l {lw} 0 {lw} {lh} 0 {lh}"
        clip_from, clip_to = f"{x0},{y0 - 5},{x0},{y0 + lh + 5}", f"{x0},{y0 - 5},{x0 + lw},{y0 + lh + 5}"
    else:
        rw, rh, t = w // 2 + 46, int(size * 0.78), max(7, size // 13)
        x0, y0 = x - rw, y - rh
        # Ellipsenring: äußere Ellipse im Uhrzeigersinn, innere gegen den Uhrzeigersinn (Loch)
        k = 0.5523
        def ell(cx, cy, ax, ay, rev=False):
            if not rev:
                return (f"m {cx} {cy - ay} b {cx + ax * k:.0f} {cy - ay} {cx + ax} {cy - ay * k:.0f} {cx + ax} {cy} "
                        f"b {cx + ax} {cy + ay * k:.0f} {cx + ax * k:.0f} {cy + ay} {cx} {cy + ay} "
                        f"b {cx - ax * k:.0f} {cy + ay} {cx - ax} {cy + ay * k:.0f} {cx - ax} {cy} "
                        f"b {cx - ax} {cy - ay * k:.0f} {cx - ax * k:.0f} {cy - ay} {cx} {cy - ay}")
            return (f"m {cx} {cy - ay} b {cx - ax * k:.0f} {cy - ay} {cx - ax} {cy - ay * k:.0f} {cx - ax} {cy} "
                    f"b {cx - ax} {cy + ay * k:.0f} {cx - ax * k:.0f} {cy + ay} {cx} {cy + ay} "
                    f"b {cx + ax * k:.0f} {cy + ay} {cx + ax} {cy + ay * k:.0f} {cx + ax} {cy} "
                    f"b {cx + ax} {cy - ay * k:.0f} {cx + ax * k:.0f} {cy - ay} {cx} {cy - ay}")
        shape = ell(rw, rh, rw, rh) + " " + ell(rw, rh, rw - t, rh - t, rev=True)
        clip_from, clip_to = f"{x0},{y0},{x0},{y0 + 2 * rh}", f"{x0},{y0},{x0 + 2 * rw},{y0 + 2 * rh}"
    return (f"{{\\an7\\pos({x0},{y0})\\p1\\bord0\\shad0\\c{ACCENT}\\clip({clip_from})"
            f"\\t(0,{min(260, dur_ms)},\\clip({clip_to}))}}{shape}{{\\p0}}")
