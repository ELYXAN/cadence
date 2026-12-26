"""Einblendungen im Short: hochzählende Zahl oder kurzer Text auf einer dunklen Karte, die weich ins Bild kommt.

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
KARTE, RAND, SCHRIFT, AKZENT = (10, 16, 32, 235), (120, 190, 255, 90), "#FFFFFF", "#6CC5FF"   # dunkles Blau wie der Trophy-Hour-Banner
_ZAHL = re.compile(r"(?<!\w)(?<!-)\d[\d.,:]*(?:\s?(?:%|€|\$|£|[xX]\b|Mio\.?|Mrd\.?|k\b|K\b))?")


def _big(text: str) -> bool:
    """Taugt die Zahl als Blickfang? Einzelne Ziffern ohne Einheit („GTA 4 und 5“) nicht."""
    m = _ZAHL.search(text)
    return bool(m) and len(m.group().strip(" .,:")) > 1


def guess(text: str) -> str:
    """Stil für Texte ohne Angabe: mit Zahl → große Zahl, sonst Text."""
    return "zahl" if _big(text) else "text"


# ---------------------------------------------------------------- Animation

TICK = 60  # alle Zeiten der Animation in 1/60 s


def _curve() -> dict:
    """rein/raus: [Größe, Deckkraft] je 1/60 s, rein mit kaum sichtbarem Überschwinger. zaehlen: so lange steht jede Zwischenzahl."""
    n_in, n_out, c = 17, 8, 0.7
    rein = []
    for k in range(n_in):
        p = k / (n_in - 1) - 1
        rein.append([round(0.86 + 0.14 * (1 + (c + 1) * p ** 3 + c * p ** 2), 3), round(min(1, (k + 1) / 5), 2)])
    raus = [[round(1 - 0.08 * ((k + 1) / n_out) ** 2, 3), round(1 - (k + 1) / (n_out + 1), 2)] for k in range(n_out)]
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
def draw(text: str, stil: str) -> tuple:
    """→ RGBA-Bilder (mehrere = hochzählende Zahl, das letzte bleibt stehen), leer ohne Inhalt."""
    from PIL import Image

    raw = [_zahl(t, text) for t in _count(text)] if stil == "zahl" and _big(text) else [_label(text)]
    if raw[-1] is None:
        return ()
    k = min(1 / SS, MAX_W / raw[-1].width)
    size = (max(1, round(raw[-1].width * k)), max(1, round(raw[-1].height * k)))
    return tuple(im.resize(size, Image.LANCZOS) for im in raw)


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


def _card(w: int, h: int):
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(img).rounded_rectangle([0, 0, w - 1, h - 1], radius=26 * SS, fill=KARTE, outline=RAND, width=2 * SS)
    return img


def _zahl(text: str, final: str):
    """Zahl groß, der Rest klein darüber bzw. darunter. Größe und Fläche nach dem Endstand `final`, damit beim Hochzählen nichts springt."""
    from PIL import ImageDraw

    def rows(t: str) -> list:
        plain = caption._EMOJI.sub("", caption.plain(t)).strip()
        m = _ZAHL.search(plain)
        return [(plain[:m.start()].strip(), 46, SCHRIFT), (m.group().strip(), 132, AKZENT), (plain[m.end():].strip(" ,.!"), 46, SCHRIFT)]
    fitted = []
    for (now, _, _), (t, px, c) in zip(rows(text), rows(final)):
        if not t:
            continue
        px *= SS
        while caption._font("farbig", px).getlength(t) > MAX_W * SS * 0.8 and px > 30 * SS:
            px = int(px * 0.94)
        fitted.append((now, t, px, c))
    high = lambda px: px * (0.92 if px > 80 * SS else 1.3)  # noqa: E731
    img = _card(int(max(caption._font("farbig", px).getlength(t) for _, t, px, _ in fitted)) + 88 * SS, int(sum(high(px) for _, _, px, _ in fitted)) + 44 * SS)
    d, y = ImageDraw.Draw(img), 22 * SS
    for t, _, px, c in fitted:
        d.text((img.width / 2, y + high(px) / 2 + px * 0.355), t, font=caption._font("farbig", px), anchor="ms", fill=c)
        y += high(px)
    return _shadow(img, 8 * SS)


def _label(text: str):
    """Kurzer Text, *markierte* Wörter in der Akzentfarbe."""
    from PIL import ImageDraw

    size = 58 * SS
    font, words = caption._font("farbig", size), caption._words(caption.clean_text(text))
    if not words:
        return None

    def width(run):
        em = caption._emoji(run[0], size) if run[1] else None
        return (em.width + size * 0.1 if em else 0) if run[1] else font.getlength(run[0])
    widths, space = [sum(width(r) for r in w) for w in words], font.getlength(" ")
    lines = caption._wrap(widths, space, MAX_W * SS * 0.8)
    step = int(size * 1.2)
    line_w = [sum(widths[a:b]) + space * (b - a - 1) for a, b in lines]
    img = _card(int(max(line_w)) + 72 * SS, step * len(lines) + 40 * SS)
    d = ImageDraw.Draw(img)
    for i, (a, b) in enumerate(lines):
        x, mid = (img.width - line_w[i]) / 2, 20 * SS + (i + 0.5) * step
        for w in words[a:b]:
            for run in w:
                if run[1]:
                    em = caption._emoji(run[0], size)
                    if em:
                        img.alpha_composite(em, (int(x + size * 0.05), int(mid - em.height / 2)))
                else:
                    d.text((x, mid + size * 0.355), run[0], font=font, anchor="ls", fill=AKZENT if run[2] else SCHRIFT)
                x += width(run)
            x += space
    return _shadow(img, 8 * SS)
