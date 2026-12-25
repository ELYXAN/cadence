"""Einblendungen im Short: hochzählende Zahl oder Kommentar, leicht gekippt, mit Aufplopp-Animation.

Der Stil steht am Vorschlag (clip["feinschnitt"], art "text", Feld "stil"). Bild und Animation kommen für Renderer und Live-Vorschau von
hier: Die Vorschau bekommt dasselbe Bild und dieselbe Kurve (`CURVE`), der Renderer fertige Einzelbilder (`frames`).
"""
from __future__ import annotations

import base64
import io
import math
import re
from functools import lru_cache

from . import caption

STILE = ("zahl", "text")
SS = 2
MAX_W = 900
_ZAHL = re.compile(r"(?<!\w)(?<!-)\d[\d.,:]*(?:\s?(?:%|€|\$|£|[xX]\b|Mio\.?|Mrd\.?|k\b|K\b))?")


def _big(text: str) -> bool:
    """Taugt die Zahl als Blickfang? Einzelne Ziffern ohne Einheit („GTA 4 und 5“) nicht."""
    m = _ZAHL.search(text)
    return bool(m) and len(m.group().strip(" .,:")) > 1


def guess(text: str) -> str:
    """Stil für Texte ohne Angabe: mit Zahl → große Zahl, sonst Kommentar."""
    return "zahl" if _big(text) else "text"


# ---------------------------------------------------------------- Animation

TICK = 60  # alle Zeiten der Animation in 1/60 s


def _curve() -> dict:
    """rein/raus: [Größe, Deckkraft] je 1/60 s, rein mit Überschwinger. zaehlen: so lange steht jede Zwischenzahl."""
    n_in, n_out, c = 17, 8, 2.2
    rein = []
    for k in range(n_in):
        p = k / (n_in - 1) - 1
        rein.append([round(0.35 + 0.65 * (1 + (c + 1) * p ** 3 + c * p ** 2), 3), round(min(1, (k + 1) / 5), 2)])
    raus = [[round(1 - 0.45 * ((k + 1) / n_out) ** 2, 3), round(1 - (k + 1) / (n_out + 1), 2)] for k in range(n_out)]
    return {"rein": rein, "raus": raus, "zaehlen": 4}


CURVE = _curve()


def frames(imgs: list, fps: int, seconds: float) -> tuple[list, str]:
    """(Einzelbilder, ffmpeg-Ausdruck für die Bildnummer ab Beginn). Alle Bilder gleich groß, Mitte = Bildmitte. Gleiche Regeln wie `drawOverlay` in LivePreview.jsx."""
    from PIL import Image

    step, total = TICK // fps, max(2, round(seconds * fps))
    raus = CURVE["raus"][::step][:total - 1]
    stand = total - len(raus)
    n_in = min(stand, -(-max(len(CURVE["rein"]), CURVE["zaehlen"] * (len(imgs) - 1) + 1) // step) + 1)
    last = len(CURVE["rein"]) - 1
    states = [(imgs[min(f * step // CURVE["zaehlen"], len(imgs) - 1)], *CURVE["rein"][min(f * step, last)]) for f in range(n_in)]
    states += [(imgs[-1], s, a) for s, a in raus]
    top = max(s for s, _ in CURVE["rein"])
    w, h = (2 * math.ceil(v * top / 2) for v in imgs[-1].size)
    out, done = [], {}
    for state in states:
        key = (id(state[0]), *state[1:])
        if key not in done:
            im, s, a = state
            im = im if s == 1 else im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.BICUBIC)
            if a < 1:
                im = im.copy()
                im.putalpha(im.getchannel("A").point(lambda v, a=a: round(v * a)))
            done[key] = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            done[key].paste(im, ((w - im.width) // 2, (h - im.height) // 2))
        out.append(done[key])
    end = total - len(states)
    return out, f"if(lt(N\\,{n_in})\\,N\\,N+{end})"  # danach steht das Bild, erst zum Schluss kommen die Ausblend-Bilder


# ---------------------------------------------------------------- Zeichnen

@lru_cache(maxsize=96)
def draw(text: str, stil: str, color: str, side: int) -> tuple:
    """→ RGBA-Bilder (mehrere = hochzählende Zahl, das letzte bleibt stehen), leer ohne Inhalt. side −1/1: Richtung der Kippung."""
    from PIL import Image

    tilt = 4
    if stil == "zahl" and _big(text):
        raw = [_zahl(t, text, color) for t in _count(text)]
    else:
        tilt, raw = 3, [_label(text, color)]
    if raw[-1] is None:
        return ()
    turned = [im.rotate(-side * tilt, resample=Image.BICUBIC, expand=True) for im in raw]
    crop = turned[-1].getbbox()
    out = [im.crop(crop) for im in turned]
    k = min(1 / SS, MAX_W / out[-1].width)
    size = (max(1, round(out[-1].width * k)), max(1, round(out[-1].height * k)))
    return tuple(im if im.size == size else im.resize(size, Image.LANCZOS) for im in out)


@lru_cache(maxsize=96)
def urls(*args) -> tuple[str, ...]:
    """Bilder von `draw` für die Vorschau (WebP, klein genug, um bei jeder Änderung mitzukommen)."""
    out = []
    for im in draw(*args):
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=88, method=2)
        out.append("data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode())
    return tuple(out)


def _count(text: str) -> list[str]:
    """Zwischenstände zum Hochzählen, zuletzt der echte Text. Jahreszahlen, kleine Zahlen und Kommazahlen stehen sofort."""
    m = re.search(r"\d{1,3}(?:\.\d{3})+(?![\d,])|\d+(?![\d.,:]*\d)", _ZAHL.search(text).group())
    if not m or not _ZAHL.search(text).group().startswith(m.group()):
        return [text]
    n, a = int(m.group().replace(".", "")), _ZAHL.search(text).start()
    if n < 10 or (1900 <= n <= 2100 and "." not in m.group()):
        return [text]
    steps = [round(n * (1 - (1 - k / 9) ** 2)) for k in range(1, 9)]
    fmt = (lambda v: f"{v:,}".replace(",", ".")) if "." in m.group() else str
    return [text[:a] + fmt(v) + text[a + len(m.group()):] for v in steps] + [text]


def _shadow(img, px: int):
    """Weicher Schatten nach unten: hebt die Einblendung vom Spiel ab."""
    from PIL import Image, ImageFilter

    out = Image.new("RGBA", (img.width + 4 * px, img.height + 4 * px), (0, 0, 0, 0))
    dark = Image.new("RGBA", img.size, (0, 0, 0, 0))
    dark.putalpha(img.getchannel("A").point(lambda v: v * 150 // 255))
    out.paste(dark, (2 * px, 2 * px + px // 2))
    out = out.filter(ImageFilter.GaussianBlur(px * 0.6))
    out.alpha_composite(img, (2 * px, 2 * px))
    return out


def _zahl(text: str, final: str, color: str):
    """Zahl riesig und farbig, der Rest klein darüber bzw. darunter. Größe und Fläche nach dem Endstand `final`, damit beim Hochzählen nichts springt."""
    from PIL import Image, ImageDraw

    def rows(t: str) -> list:
        plain = caption._EMOJI.sub("", caption.plain(t)).strip()
        m = _ZAHL.search(plain)
        return [(plain[:m.start()].strip(), 68, "#FFFFFF"), (m.group().strip(), 210, color), (plain[m.end():].strip(" ,.!"), 68, "#FFFFFF")]
    fitted = []
    for (now, _, _), (t, px, c) in zip(rows(text), rows(final)):
        if not t:
            continue
        px *= SS
        while caption._font("farbig", px).getlength(t) > MAX_W * SS * 0.92 and px > 30 * SS:
            px = int(px * 0.94)
        fitted.append((now, t, px, c))
    pad = 24 * SS
    w = int(max(caption._font("farbig", px).getlength(t) for _, t, px, _ in fitted)) + 2 * pad
    h = int(sum(px * (0.86 if px > 100 * SS else 1.12) for _, _, px, _ in fitted)) + 2 * pad
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d, y = ImageDraw.Draw(img), pad
    for t, _, px, c in fitted:
        step = px * (0.86 if px > 100 * SS else 1.12)
        d.text((w / 2, y + step / 2 + px * 0.355), t, font=caption._font("farbig", px), anchor="ms", fill=c, stroke_width=int(max(5 * SS, px * 0.055)), stroke_fill="#0A0A0E")
        y += step
    return _shadow(img, 9 * SS)


def _label(text: str, color: str):
    """Kommentar: fette Schrift auf farbigem Schild, *markierte* Wörter auf dunklem Grund."""
    from PIL import Image, ImageDraw

    r, g, b = (int(color[k:k + 2], 16) for k in (1, 3, 5))
    ink = "#0A0A0E" if 0.299 * r + 0.587 * g + 0.114 * b > 120 else "#FFFFFF"
    size = 78 * SS
    font, words = caption._font("farbig", size), caption._words(caption.clean_text(text))
    if not words:
        return None

    def width(run):
        em = caption._emoji(run[0], size) if run[1] else None
        return (em.width + size * 0.1 if em else 0) if run[1] else font.getlength(run[0])
    widths, space = [sum(width(r) for r in w) for w in words], font.getlength(" ")
    lines = caption._wrap(widths, space, MAX_W * SS * 0.86)
    px, py, step = int(size * 0.42), int(size * 0.24), int(size * 1.16)
    line_w = [sum(widths[a:b]) + space * (b - a - 1) for a, b in lines]
    img = Image.new("RGBA", (int(max(line_w)) + 2 * px, step * len(lines) + 2 * py), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, img.width - 1, img.height - 1], radius=int(size * 0.3), fill=color)
    for i, (a, b) in enumerate(lines):
        x, mid = (img.width - line_w[i]) / 2, py + (i + 0.5) * step
        for w, ww in zip(words[a:b], widths[a:b]):
            if any(run[2] and not run[1] for run in w):
                d.rounded_rectangle([x - size * 0.12, mid - step * 0.45, x + ww + size * 0.12, mid + step * 0.45], radius=int(size * 0.18), fill=ink)
            for run in w:
                if run[1]:
                    em = caption._emoji(run[0], size)
                    if em:
                        img.alpha_composite(em, (int(x + size * 0.05), int(mid - em.height / 2)))
                else:
                    d.text((x, mid + size * 0.355), run[0], font=font, anchor="ls", fill=color if run[2] else ink)
                x += width(run)
            x += space
    return _shadow(img, 9 * SS)
