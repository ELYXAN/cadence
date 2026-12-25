"""Caption: der Aufhänger-Text, der ab dem ersten Bild im Short steht (zusätzlich zu den Untertiteln).

Text pro Clip (clip["hook_text"], KI-Vorschlag schon bei der Clip-Suche), Look pro Video bzw. Clip (look["caption"],
siehe look.py). Die Caption wird mit Pillow als ein transparentes PNG gezeichnet; Renderer (overlay) und Live-Vorschau
(Bild auf dem Canvas) benutzen dasselbe Bild – darum sehen beide gleich aus, und farbige Emojis gehen (libass kann das nicht).

Stile (Referenz content/references/shorts-captions.md):
  farbig – fette runde Schrift, weiß mit feiner Kontur; mit *Sternchen* markierte Wörter abwechselnd in zwei Farben
  kasten – schwarzer Text auf weißem, abgerundetem Kasten, der jeder Zeile folgt (TikTok-Look); Markierungen ohne Farbe
"""
from __future__ import annotations

import base64
import io
import re
from functools import lru_cache
from pathlib import Path

from .config import OUT_H, OUT_W

FONT_DIR = Path(__file__).resolve().parent / "fonts" / "caption"  # eigener Ordner: libass soll sie nicht sehen
EMOJI_FONTS = (Path("C:/Windows/Fonts/seguiemj.ttf"), Path("/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"))
EMOJI_FONT = next((f for f in EMOJI_FONTS if f.exists()), EMOJI_FONTS[0])
NOTO_PX = 109  # Noto Color Emoji besteht aus Bildern in genau dieser Größe
STYLES = ("farbig", "kasten")
DEFAULTS = {"on": True, "style": "farbig", "size": "mittel", "y": 0.05, "start": 0, "seconds": 0, "scale": 0,
            "color1": "#F0A060", "color2": "#FFE100"}  # start = Beginn im Short; seconds 0 = bis zum Ende; scale 0 = automatisch
SIZES = {"farbig": {"klein": 62, "mittel": 78, "gross": 96}, "kasten": {"klein": 42, "mittel": 50, "gross": 60}}
MAX_CHARS = 160
SS = 2  # doppelt so groß zeichnen, dann verkleinern (glatte Kanten)

_E = "[\U0001F000-\U0001FAFF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF]"
_EMOJI = re.compile(f"(?:[\U0001F1E6-\U0001F1FF]{{2}}|{_E}[\uFE0F\U0001F3FB-\U0001F3FF]*(?:\u200D{_E}[\uFE0F\U0001F3FB-\U0001F3FF]*)*)")


def clean_text(text) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:MAX_CHARS]


def plain(text: str) -> str:
    return text.replace("*", "")


@lru_cache(maxsize=64)
def _font(style: str, px: int):
    from PIL import ImageFont
    f = ImageFont.truetype(str(FONT_DIR / ("Rubik.ttf" if style == "farbig" else "Inter.ttf")), px)
    if style == "farbig":
        f.set_variation_by_axes([800])
    else:
        f.set_variation_by_axes([32, 650])  # optische Größe, Stärke
    return f


@lru_cache(maxsize=64)
def _emoji(text: str, px: int):
    """Ein Emoji als RGBA-Bild, auf seine sichtbare Fläche zugeschnitten (None: Schrift fehlt/kennt es nicht)."""
    from PIL import Image, ImageDraw, ImageFont
    want, px = px, NOTO_PX if EMOJI_FONT.name.startswith("Noto") else px
    try:
        f = ImageFont.truetype(str(EMOJI_FONT), px)
    except OSError:
        return None
    text = text.split("\u200D")[0]  # zusammengesetzte Emojis kann Pillow hier nicht verbinden → Grundfigur zeigen
    im = Image.new("RGBA", (px * 4, px * 3), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((px, px // 2), text, font=f, embedded_color=True)
    box = im.getbbox()
    if not box:
        return None
    im = im.crop(box)
    if px != want:
        im = im.resize((max(1, round(im.width * want / px)), max(1, round(im.height * want / px))), Image.LANCZOS)
    return im


def _words(text: str) -> list[list[tuple[str, bool, int]]]:
    """Text → Wörter aus Stücken (Text, Emoji?, Farbgruppe; 0 = nicht markiert). *mehrere Wörter* sind eine Gruppe."""
    words, cur, group, count = [], [], 0, 0
    for part in re.split(r"(\*| +)", text):
        if not part:
            continue
        if part == "*":
            if group:
                group = 0
            else:
                count += 1
                group = count
        elif part[0] == " ":
            if cur:
                words.append(cur)
            cur = []
        else:
            pos = 0
            for m in _EMOJI.finditer(part):
                if m.start() > pos:
                    cur.append((part[pos:m.start()], False, group))
                cur.append((m.group(), True, group))
                pos = m.end()
            if pos < len(part):
                cur.append((part[pos:], False, group))
    if cur:
        words.append(cur)
    return words


def _wrap(widths: list[float], space: float, max_w: float) -> list[tuple[int, int]]:
    """So wenige Zeilen wie möglich, dabei möglichst gleich lang (kein einzelnes Wort am Ende)."""
    def greedy(limit):
        lines, a, w = [], 0, 0.0
        for i, ww in enumerate(widths):
            if i > a and w + space + ww > limit:
                lines.append((a, i))
                a, w = i, ww
            else:
                w += ww + (space if i > a else 0)
        return lines + [(a, len(widths))]
    n = len(greedy(max_w))
    lo, hi = min(max(widths), max_w), max_w
    for _ in range(14):
        mid = (lo + hi) / 2
        if len(greedy(mid)) <= n:
            hi = mid
        else:
            lo = mid
    return greedy(hi)


def draw(text: str, cfg: dict):
    """→ (RGBA-Bild, x, y, Skalierung) in Pixeln des 1080×1920-Bilds oder None ohne Text."""
    from PIL import Image, ImageDraw, ImageFilter

    cfg = {**DEFAULTS, **(cfg or {})}
    style = cfg["style"] if cfg["style"] in STYLES else "farbig"
    # „GTA 6“, „PS 5“ nicht über zwei Zeilen trennen (geschütztes Leerzeichen)
    words = _words(re.sub(r"\b([A-ZÄÖÜ][\w-]*) (\d[\d.]*)\b", "\\1\u00A0\\2", clean_text(text)))
    if not words:
        return None
    max_w = (OUT_W - 120) * SS
    full = SIZES[style].get(cfg["size"], SIZES[style]["mittel"]) * SS
    # lange Texte schrumpfen, statt das Bild zuzudecken: erst 2 Zeilen versuchen (bis 72 %), dann 3, notfalls 4
    tries = [(n, full * f / 100) for n in (2, 3) for f in range(100, 71, -4)] + [(4, full * f / 100) for f in range(72, 30, -4)]
    if cfg["scale"]:  # selbst gezogene Größe gilt genau, Zeilenzahl ergibt sich; nur zu breite Wörter schrumpfen
        tries = [(99, full * cfg["scale"] * f / 100) for f in range(100, 10, -4)]
    for max_lines, px in tries:
        size = int(px)
        font = _font(style, size)

        def width(run):
            if not run[1]:
                return font.getlength(run[0])
            im = _emoji(run[0], size)
            return im.width + size * 0.12 if im else 0
        space = font.getlength(" ")
        widths = [sum(width(r) for r in w) for w in words]
        lines = _wrap(widths, space, max_w)
        if len(lines) <= max_lines and max(widths) <= max_w:
            break

    step = int(size * (1.16 if style == "farbig" else 1.2))
    pad = int(size * (0.3 if style == "farbig" else 0.42))
    line_w = [sum(widths[a:b]) + space * (b - a - 1) for a, b in lines]
    img = Image.new("RGBA", (int(max(line_w)) + 2 * pad + 2, step * len(lines) + 2 * pad), (0, 0, 0, 0))
    cx = img.width / 2
    if style == "kasten":
        # Kasten folgt den Zeilen; Weichzeichnen + Schwelle rundet Außen- und Innenecken gleichmäßig
        mask = Image.new("L", img.size, 0)
        d = ImageDraw.Draw(mask)
        side, boxes = int(size * 0.36), [w / 2 for w in line_w]
        a = 0  # fast gleich lange Nachbarzeilen bündig machen, sonst entstehen Zacken
        for i in range(1, len(boxes) + 1):
            if i == len(boxes) or abs(boxes[i] - boxes[i - 1]) >= size * 0.5:
                boxes[a:i] = [max(boxes[a:i])] * (i - a)
                a = i
        for i, half in enumerate(boxes):
            top = pad + i * step - (int(size * 0.14) if i == 0 else 0)
            bottom = pad + (i + 1) * step + (int(size * 0.14) if i == len(boxes) - 1 else 0)
            d.rectangle([cx - half - side, top, cx + half + side, bottom], fill=255)
        mask = mask.filter(ImageFilter.GaussianBlur(size * 0.17)).point(lambda v: 255 if v > 127 else 0)
        img.paste((255, 255, 255, 255), (0, 0), mask)

    def paint(target, shadow=False):
        d = ImageDraw.Draw(target)
        off = int(size * 0.05) if shadow else 0
        for i, (a, b) in enumerate(lines):
            x, mid = cx - line_w[i] / 2, pad + (i + 0.5) * step
            base = mid + size * 0.355  # Grundlinie: Großbuchstaben (~0,71 em) mittig in der Zeile
            for w in words[a:b]:
                for run in w:
                    if run[1]:
                        em = _emoji(run[0], size)
                        if em and not shadow:
                            target.alpha_composite(em, (int(x + size * 0.06), int(mid - em.height / 2)))
                    elif style == "kasten":
                        d.text((x, base), run[0], font=font, fill=(12, 12, 12, 255), anchor="ls")
                    else:
                        color = "#FFFFFF" if not run[2] else cfg["color1"] if run[2] % 2 else cfg["color2"]
                        d.text((x + off, base + off), run[0], font=font, anchor="ls",
                               fill=(0, 0, 0, 190) if shadow else color,
                               stroke_width=max(2, int(size * 0.05)), stroke_fill=(0, 0, 0, 190) if shadow else "#000000")
                    x += width(run)
                x += space

    if style == "farbig":
        paint(img, shadow=True)
        img = img.filter(ImageFilter.GaussianBlur(size * 0.04))
        top = Image.new("RGBA", img.size, (0, 0, 0, 0))
        paint(top)
        img.alpha_composite(top)
    else:
        paint(img)
    img = img.resize((round(img.width / SS), round(img.height / SS)), Image.LANCZOS)
    y = round(min(max(float(cfg["y"]), 0.0), 1.0) * OUT_H) - pad // SS
    return img, (OUT_W - img.width) // 2, max(0, min(OUT_H - img.height, y)), round(size / full, 3)


def build(clip: dict, cfg: dict | None, total: float) -> dict | None:
    """Caption dieses Clips: Bild, Position und Anzeigedauer (gemeinsam für Renderer und Vorschau)."""
    cfg = {**DEFAULTS, **(cfg or {})}
    res = draw(clip.get("hook_text") or "", cfg) if cfg["on"] else None
    if not res:
        return None
    img, x, y, scale = res
    start = min(float(cfg["start"] or 0), max(0.0, total - 0.5))
    until = min(start + float(cfg["seconds"]), total) if cfg["seconds"] else total
    return {"img": img, "scale": scale, "x": x, "y": y, "from": round(start, 3), "until": round(until, 3)}


def data_url(img) -> str:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def for_preview(clip: dict, cfg: dict | None, total: float, sub_y: float | None) -> dict | None:
    c = build(clip, cfg, total)
    if not c:
        return None
    img = c["img"]
    overlap = sub_y is not None and c["y"] - 70 < sub_y * OUT_H < c["y"] + img.height + 70
    return {"src": data_url(img), "x": c["x"], "y": c["y"],
            "w": img.width, "h": img.height, "from": c["from"], "until": c["until"], "scale": c["scale"], "ueber_untertiteln": bool(overlap)}


# ---------------------------------------------------------------- KI-Vorschläge

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["captions", "titel"],
    "properties": {
        "captions": {"type": "array", "items": {"type": "string"}, "description": "6 Captions"},
        "titel": {"type": "array", "items": {"type": "string"}, "description": "5 Titel"},
    },
}

RULES = """- Sie steht ab dem ersten Bild im Short und entscheidet, ob jemand bleibt: 4-10 Wörter, höchstens 60 Zeichen,
  sofort verständlich ohne Vorwissen.
- Ragebait-Potenzial: steile Meinung, Seitenhieb, provokante Frage oder absurde Situation, bei der man widersprechen
  oder kommentieren MUSS. Neugier wecken, die Pointe nicht verraten.
- Durch den Clip gedeckt: nichts erfinden, niemandem falsche Aussagen unterschieben, keine Beleidigung von
  Personen oder Gruppen. Gereizt wird über Meinung und Zuspitzung, nicht über Lügen.
- 1-2 Schlüsselwörter mit *Sternchen* markieren (werden farbig), z. B. „Wer *digital* kauft, hat *nichts* verstanden“.
- Höchstens 2 passende Emojis am Ende, oft auch keine. Keine Hashtags, keine Anführungszeichen außen herum."""

PROMPT = """Du schreibst Captions und Titel für deutschsprachige YouTube Shorts und TikToks eines noch unbekannten Kanals.

Caption = der große Text oben im Video:
{rules}
- 6 Vorschläge mit wirklich verschiedenen Ansätzen (Meinung, Frage, Situation „Er …“, Vorwurf, Zahl, Übertreibung).

Titel = Titel des Posts: 5 Vorschläge, max. 70 Zeichen, neugierig machend, gern provokant, ohne Hashtags und
Sternchen, gleiche Ehrlichkeitsregeln. Der Titel soll die Caption ergänzen, nicht wiederholen.
{style_rules}
Bisheriger Titel: {title}
Bisherige Caption: {caption}

Gesprochener Text des Clips:
{text}
"""


def suggest(clip: dict, words: list[dict], backend: str, model: str | None, style: dict | None) -> dict:
    from . import llm, styles
    text = " ".join(w["word"].strip() for w in words if clip["start"] - 0.05 <= w["start"] <= clip["end"] + 0.05)
    res = llm.ask(backend, PROMPT.format(rules=RULES, style_rules=styles.prompt_block(style, "shorts"),
                                         title=clip.get("title", ""), caption=clip.get("hook_text") or "–", text=text),
                  SCHEMA, model=model)
    caps = [c for c in (clean_text(x) for x in res.get("captions") or []) if c]
    titles = [t for t in (plain(clean_text(x))[:100] for x in res.get("titel") or []) if t]
    return {"captions": caps[:8], "titel": titles[:8]}
