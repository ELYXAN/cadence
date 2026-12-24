"""Untertitel im Short-Stil (ASS, von ffmpeg/libass eingebrannt).

Wenige Wörter pro Einblendung, aktives Wort hervorgehoben, dazu Animationen:
  jump       – jede Zeile springt von unten mit Überschwinger herein, aktives Wort poppt (Standard)
  pop        – Zeile springt federnd auf, aktives Wort wird größer und farbig
  bounce     – Zeile gleitet von unten herein, aktives Wort springt
  typewriter – Wörter erscheinen nacheinander mit kleinem Pop
  karaoke    – ruhig, aktives Wort wird eingefärbt
  minimal    – schlicht, ohne Animation
  clean      – modern/clean (Referenz „Shorts – Untertitel“): 1–2 Wörter, fette Grotesk, Großbuchstaben, weiß mit
               feiner Kontur + weichem Schatten; Schlüsselwort steht allein und farbig (kein Balken mehr)
  bunt       – Standard: 2–4 Wörter, Montserrat Black in Großbuchstaben, starke schwarze Kontur. Das aktive Wort
               ploppt elastisch auf (85 % → 124 % → 110 %), wölbt sich kurz (Kippen/Scheren) und bekommt eine
               Farbe, die von Wort zu Wort wechselt; die anderen Wörter sind leicht gedimmt. Jedes Wort steht
               einzeln positioniert, damit das große aktive Wort die Nachbarn nicht verschiebt.
Betonte Wörter (Schlüsselwörter, laute Stellen) bekommen eine zweite Farbe, werden größer und wackeln kurz.
Keine farbigen Kästen/Balken hinter Text (User mag sie nicht).
"""
from __future__ import annotations

import re
from pathlib import Path

from .config import OUT_H, OUT_W

MAX_WORDS = 3
MAX_GAP = 0.6            # längere Pause → neue Einblendung
HIGHLIGHT = "&H0000E5FF&"  # ASS-Farben sind BGR: kräftiges Gelb
FONT = "Montserrat Black"
FONT_SIZE = 84
# Eigene Schriften liegen in cadence/fonts (SIL OFL, Lizenzen dort) und werden libass per fontsdir übergeben
FONT_DIR = Path(__file__).resolve().parent / "fonts"
_WIN = Path("C:/Windows/Fonts")
FONT_FILES = {
    "Montserrat Black": FONT_DIR / "Montserrat-Black.ttf", "Montserrat ExtraBold": FONT_DIR / "Montserrat-ExtraBold.ttf",
    "Anton": FONT_DIR / "Anton-Regular.ttf", "Inter Black": FONT_DIR / "Inter-Black.ttf",
    "Arial Black": _WIN / "ariblk.ttf", "Impact": _WIN / "impact.ttf", "Segoe UI Black": _WIN / "seguibl.ttf",
    "Bahnschrift": _WIN / "bahnschrift.ttf", "Verdana": _WIN / "verdanab.ttf",
}
FONTS = list(FONT_FILES)
OWN_FONTS = ("Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black")  # schon fett: kein Kunst-Fett
FONT_SCALE = {"Anton": 1.22, "Impact": 1.15}  # schmale Schriften etwas größer, damit sie gleich wirken
ANIMATIONS = ["bunt", "jump", "pop", "bounce", "typewriter", "karaoke", "minimal", "clean"]
# Farben des aktiven Worts im Stil „bunt“ (wechseln von Wort zu Wort)
BUNT_COLORS = ["#FFE600", "#00E5FF", "#FF4FD8", "#7CFF4F", "#FF9A1F", "#B18CFF"]
CLEAN_FONTS = ("Montserrat Black", "Inter Black", "Montserrat ExtraBold", "Segoe UI Black", "Bahnschrift")  # moderne Grotesk


def fontsdir_option() -> str:
    """Zusatz für den ass-Filter, damit libass die Schriften aus cadence/fonts findet."""
    p = str(FONT_DIR).replace("\\", "/").replace(":", "\\:")
    return f":fontsdir='{p}'"


_metrics: dict = {}


def text_width(text: str, font: str, size: float) -> float:
    """Breite eines Texts in Pixeln (Vorschubbreiten aus der Schriftdatei, ohne Kerning)."""
    m = _metrics.get(font)
    if m is None:
        try:
            from fontTools.ttLib import TTFont
            f = TTFont(FONT_FILES[font], lazy=True)
            # libass bezieht die Schriftgröße auf die Zeilenhöhe (usWinAscent + usWinDescent), nicht aufs Em
            cell = f["OS/2"].usWinAscent + f["OS/2"].usWinDescent or f["head"].unitsPerEm
            m = (f.getBestCmap(), f["hmtx"].metrics, cell)
        except Exception:
            m = False
        _metrics[font] = m
    if not m:
        return len(text) * size * 0.62
    cmap, hmtx, cell = m
    total = 0
    for ch in text:
        g = cmap.get(ord(ch))
        total += hmtx[g][0] if g in hmtx else cell * 0.4
    return total * size / cell

# vertikale Position der Untertitel je Layout (Mitte der Zeile, in Pixeln)
POSITION_Y = {"face": 1340, "center": 1340, "fit": 1500, "gaming": 690}
SIZES = {"klein": 66, "mittel": 84, "gross": 104}


def _base_size(style: dict) -> float:
    """Grundgröße × freie Skalierung (im Clip-Studio per Ziehen gesetzt)."""
    return SIZES.get(style.get("size", "mittel"), FONT_SIZE) * float(style.get("scale") or 1)


def _ts(t: float) -> str:
    t = max(0.0, t)
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def _escape(text: str) -> str:
    return text.replace("\\", "").replace("{", "(").replace("}", ")")


_CONTINUATION = re.compile(r"^([.,]\d|[^\w]+$)")  # ".000" nach "20" oder reine Satzzeichen


def merge_fragments(words: list[dict]) -> list[dict]:
    """Fügt Whisper-Bruchstücke wie '20' + '.000' wieder zu einem Wort zusammen."""
    merged: list[dict] = []
    for w in words:
        if merged and _CONTINUATION.match(w["word"]):
            prev = merged[-1]
            merged[-1] = dict(prev, word=prev["word"] + w["word"], end=max(prev["end"], w["end"]))
        else:
            merged.append(dict(w))
    return merged


def chunk_words(words: list[dict], max_words: int = MAX_WORDS) -> list[list[dict]]:
    words = merge_fragments(words)
    chunks, cur = [], []
    for w in words:
        if cur and (len(cur) >= max_words or w["start"] - cur[-1]["end"] > MAX_GAP
                    or cur[-1]["word"].endswith((".", "!", "?")) or w.get("teaser") != cur[-1].get("teaser")):
            chunks.append(cur)
            cur = []
        cur.append(w)
    if cur:
        chunks.append(cur)
    return chunks


def hex_to_ass(color: str, fallback: str = HIGHLIGHT) -> str:
    """#RRGGBB → ASS-Farbe &H00BBGGRR&."""
    c = (color or "").lstrip("#")
    if len(c) != 6 or any(ch not in "0123456789abcdefABCDEF" for ch in c):
        return fallback
    return f"&H00{c[4:6]}{c[2:4]}{c[0:2]}&".upper()


def _y_for(layout: str, position: str, height: int) -> int:
    if layout == "gaming" and position == "mitte":
        return int(690 * height / OUT_H)  # an der Trennlinie zwischen Facecam und Spiel
    rel = {"oben": 0.25, "mitte": POSITION_Y.get(layout, 1340) / OUT_H, "unten": 0.83}.get(position, 0.70)
    return int(rel * height)


def _norm_word(w: str) -> str:
    return re.sub(r"[^\wäöüß]", "", w.lower())


def _is_emphasis(word: dict, emph: set[str]) -> bool:
    n = _norm_word(word["word"])
    return bool(n) and (n in emph or word.get("loud", False))


def write_ass(words: list[dict], clip_start: float, clip_end: float, out: Path, layout: str = "face",
              style: dict | None = None, width: int = OUT_W, height: int = OUT_H,
              extra_events: list[str] | None = None, emphasis: list[str] | None = None,
              extra_styles: str = "", hide: list[tuple[float, float]] | None = None,
              sub_y: float | None = None) -> Path:
    """Schreibt eine .ass-Datei mit Zeiten relativ zum Clipstart.

    style: position oben/mitte/unten, highlight #RRGGBB, uppercase, words, size,
           animation (pop|bounce|typewriter|karaoke|minimal), font, emphasis_color.
    emphasis: Schlüsselwörter, die extra hervorgehoben werden. Wörter mit "loud": True ebenso.
    """
    style = style or {}
    words = [dict(w, start=w["start"] - clip_start, end=w["end"] - clip_start)
             for w in words if w["end"] > clip_start and w["start"] < clip_end]
    if hide:  # z. B. während einer großen Kernaussage (Motion Graphics) keine normalen Untertitel
        words = [w for w in words if not any(a <= w["start"] < b for a, b in hide)]
    # eigene Maske: Position aus der Maske hat Vorrang vor oben/mitte/unten des Stils
    y = int(sub_y * height) if sub_y is not None else _y_for(layout, style.get("position", "mitte"), height)
    x = width // 2
    hl = hex_to_ass(style.get("highlight", ""))
    em = hex_to_ass(style.get("emphasis_color", "#FF3B5C"), "&H005C3BFF&")
    size = int(_base_size(style) * min(width, height) / OUT_W)
    font = style.get("font") if style.get("font") in FONTS else FONT
    upper = bool(style.get("uppercase"))
    anim = style.get("animation") if style.get("animation") in ANIMATIONS else "jump"
    max_words = max(1, min(6, int(style.get("words") or MAX_WORDS)))
    emph = {_norm_word(part) for e in (emphasis or []) for part in e.split()} - {""}
    outline = max(4, size // 10)
    bold = 0 if font in OWN_FONTS else -1
    # Laute Wörter nur sparsam betonen (max. eins alle 2,5 s), damit Betonung wirkt
    last_loud = -10.0
    for w in words:
        if w.get("loud") and _norm_word(w["word"]) not in emph:
            if w["start"] - last_loud >= 2.5 and len(_norm_word(w["word"])) >= 4:
                last_loud = w["start"]
            else:
                w["loud"] = False

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Short,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,{bold},0,0,0,100,100,1,0,1,{outline},{max(2, size // 22)},5,60,60,0,1
Style: Title,{font},{int(size * 1.15)},&H00FFFFFF,&H00FFFFFF,&H00000000,&HA0000000,-1,0,0,0,100,100,0,0,3,18,0,5,80,80,0,1
{extra_styles}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    def word_text(w: dict, active: bool) -> str:
        txt = _escape(w["word"].upper() if upper else w["word"])
        if _is_emphasis(w, emph):
            if active and anim != "minimal":
                return (f"{{\\c{em}\\fscx125\\fscy125\\t(0,60,\\frz4)\\t(60,120,\\frz-3)\\t(120,180,\\frz0)}}"
                        f"{txt}{{\\r}}")
            return f"{{\\c{em}}}{txt}{{\\r}}"
        if active:
            if anim in ("jump", "pop", "bounce", "typewriter"):
                return f"{{\\c{hl}\\fscx100\\fscy100\\t(0,80,\\fscx118\\fscy118)}}{txt}{{\\r}}"
            return f"{{\\c{hl}}}{txt}{{\\r}}"
        return txt

    if anim == "clean":
        return _write_clean(words, out, header, style, x, y, width, height, emph, extra_events)
    if anim == "bunt":
        return _write_bunt(words, out, header, style, x, y, width, height, emph, extra_events)

    lines = list(extra_events or [])
    for chunk in chunk_words(words, max_words):
        chunk_end = chunk[-1]["end"]
        for i, w in enumerate(chunk):
            start = w["start"]
            end = chunk[i + 1]["start"] if i + 1 < len(chunk) else chunk_end
            if end <= start:
                end = start + 0.05
            visible = chunk[: i + 1] if anim == "typewriter" else chunk
            parts = [word_text(o, j == i) for j, o in enumerate(visible)]
            # Einstiegsanimation der Zeile läuft auch über die Folge-Events weiter (Zeitversatz o),
            # sonst bricht sie ab, wenn das erste Wort sehr kurz ist.
            o = int(round((start - chunk[0]["start"]) * 1000))
            pos, intro = _line_intro(anim, x, y, size, o)
            text = f"{{{pos}{intro}}}" + " ".join(parts)
            lines.append(f"Dialogue: 1,{_ts(start)},{_ts(end)},Short,,0,0,0,,{text}")
    out.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    return out


def _clean_chunks(words: list[dict], emph: set[str], max_words: int) -> list[list[dict]]:
    """1–2 Wörter pro Einblendung; Schlüsselwörter stehen immer allein (sie bekommen den Farbbalken)."""
    out = []
    for chunk in chunk_words(words, max_words):
        cur = []
        for w in chunk:
            if _is_emphasis(w, emph):
                if cur:
                    out.append(cur)
                out.append([w])
                cur = []
            else:
                cur.append(w)
        if cur:
            out.append(cur)
    return out


def _write_clean(words, out: Path, header: str, style: dict, x: int, y: int, width: int, height: int,
                 emph: set[str], extra_events) -> Path:
    size = int(_base_size(style) * 1.3 * min(width, height) / OUT_W)  # groß wie in den Referenzen
    font = style.get("font") if style.get("font") in CLEAN_FONTS else CLEAN_FONTS[0]
    box = hex_to_ass(style.get("highlight") or "#FFD21F", "&H001FD2FF&").rstrip("&")
    max_words = max(1, min(2, int(style.get("words") or 2)))
    styles = (
        # weiß, feine dunkle Kontur, weicher halbtransparenter Schatten
        f"Style: Clean,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00141414,&H90000000,-1,0,0,0,100,100,0,0,1,"
        f"{max(2, size // 30)},{max(3, size // 14)},5,60,60,0,1\n"
        # Schlüsselwort: farbige Schrift mit derselben Kontur (früher Farbbalken – User mag keine Kästen)
        f"Style: CleanKey,{font},{size},{box},{box},&H00141414,&H90000000,-1,0,0,0,100,100,0,0,1,"
        f"{max(2, size // 30)},{max(3, size // 14)},5,60,60,0,1\n"
    )
    header = header.replace("[Events]", styles.replace("\\n", "\n") + "\n[Events]")
    lines = list(extra_events or [])
    chunks = _clean_chunks(words, emph, max_words)
    for ci, chunk in enumerate(chunks):
        start, end = chunk[0]["start"], chunk[-1]["end"]
        nxt = chunks[ci + 1][0]["start"] if ci + 1 < len(chunks) else end + 0.3
        # wie in den Referenzen: ohne Kommas/Punkte (Frage- und Ausrufezeichen bleiben)
        text = " ".join(re.sub(r"[,.;:]+$", "", _escape(w["word"]).strip()).upper() for w in chunk).strip()
        if not text:
            continue
        key = len(chunk) == 1 and _is_emphasis(chunk[0], emph)
        if key:  # Balken ploppt auf: 80 % → 106 % → 100 %
            fx = "\\fscx80\\fscy80\\t(0,90,\\fscx106\\fscy106)\\t(90,160,\\fscx100\\fscy100)"
        else:    # dezent: kurz einblenden und von 92 % auf 100 %
            fx = "\\fad(70,0)\\fscx92\\fscy92\\t(0,110,\\fscx100\\fscy100)"
        stop = min(nxt, max(end + 0.12, start + 0.25))  # nie mit der nächsten Einblendung überlappen
        lines.append(f"Dialogue: 1,{_ts(start)},{_ts(max(stop, start + 0.08))},"
                     f"{'CleanKey' if key else 'Clean'},,0,0,0,,{{\\pos({x},{y}){fx}}}{text}")
    out.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    return out


def _bunt_chunks(words: list[dict], max_words: int, font: str, size: int, max_w: float) -> list[list[dict]]:
    """Einblendungen mit 2–4 Wörtern, die in eine Zeile passen (zu breite werden geteilt)."""
    out = []
    for chunk in chunk_words(words, max_words):
        cur, cur_w = [], 0.0
        for w in chunk:
            ww = text_width(w["_t"], font, size) * 1.1
            if cur and cur_w + ww > max_w:
                out.append(cur)
                cur, cur_w = [], 0.0
            cur.append(w)
            cur_w += ww + text_width(" ", font, size) * 1.6
        if cur:
            out.append(cur)
    return out


def _write_bunt(words, out: Path, header: str, style: dict, x: int, y: int, width: int, height: int,
                emph: set[str], extra_events) -> Path:
    font = style.get("font") if style.get("font") in FONT_FILES else FONT
    size = int(_base_size(style) * 1.35 * FONT_SCALE.get(font, 1.0) * min(width, height) / OUT_W)
    bold = 0 if font in OWN_FONTS else -1
    outline = max(5, size // 11)
    styles = (f"Style: Bunt,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,{bold},0,0,0,100,100,0,0,1,"
              f"{outline},{max(3, size // 16)},5,40,40,0,1\n")
    header = header.replace("[Events]", styles + "\n[Events]")
    for w in words:  # wie in den Referenzen: Großbuchstaben, ohne Kommas/Punkte (? und ! bleiben)
        w["_t"] = _escape(re.sub(r"[,.;:]+$", "", w["word"].strip()).upper())
    words = [w for w in words if w["_t"]]
    max_words = max(2, min(4, int(style.get("words") or 3)))
    space = text_width(" ", font, size) * 1.6  # etwas Luft, damit das große aktive Wort die Nachbarn kaum berührt
    dim, white = "&H00D2D2D2&", "&H00FFFFFF&"
    lines, color_i = list(extra_events or []), 0
    chunks = _bunt_chunks(words, max_words, font, size, width - 140)
    for ci, chunk in enumerate(chunks):
        start = chunk[0]["start"]
        nxt = chunks[ci + 1][0]["start"] if ci + 1 < len(chunks) else chunk[-1]["end"] + 0.3
        stop = min(nxt, max(chunk[-1]["end"] + 0.15, start + 0.3))
        widths = [text_width(w["_t"], font, size) for w in chunk]
        cx = x - (sum(widths) + space * (len(chunk) - 1)) / 2
        for i, w in enumerate(chunk):
            px, cx = int(cx + widths[i] / 2), cx + widths[i] + space
            a = max(start, w["start"])
            b = min(stop, chunk[i + 1]["start"] if i + 1 < len(chunk) else stop)
            if b - a < 0.06:
                b = min(stop, a + 0.06)
            pos = f"\\an5\\pos({px},{y})"
            intro = f"\\fad(60,0)\\fscx92\\fscy92\\t(0,110,\\fscx100\\fscy100)"
            if a > start:  # vor dem Sprechen: gedimmt (die ganze Zeile erscheint zusammen)
                lines.append(f"Dialogue: 1,{_ts(start)},{_ts(a)},Bunt,,0,0,0,,{{{pos}\\1c{dim}{intro}}}{w['_t']}")
                intro = ""
            col = hex_to_ass(BUNT_COLORS[color_i % len(BUNT_COLORS)])
            color_i += 1
            rot = (-1 if color_i % 2 else 1) * (1.5 + (color_i % 3) * 0.6)  # 1,5–2,7°, abwechselnd
            big = _is_emphasis(w, emph)
            peak, hold = (134, 118) if big else (124, 110)
            # lange Wörter nur so weit wachsen lassen, wie Platz zu den Nachbarn (bzw. zum Bildrand) ist
            room = space * 1.1 if len(chunk) > 1 else (width - 80 - widths[i]) / 2
            limit = 100 + 200 * max(room, 0) / max(widths[i], 1)
            peak, hold = int(min(peak, max(106, limit))), int(min(hold, max(103, limit * 0.9)))
            # Reinhüpfen: 85 % → Überschwinger → federt auf ~110 %; dabei kurz gekippt/geschert (Wölbung)
            fx = (f"\\fscx85\\fscy85\\frz{rot:.1f}\\frx14\\fax{0.06 if rot > 0 else -0.06}"
                  f"\\t(0,90,\\fscx{peak}\\fscy{peak}\\frx0\\fax0)"
                  f"\\t(90,220,\\fscx{hold}\\fscy{hold}\\frz{rot / 3:.1f})")
            if big:  # Schlüsselwort: kurzes Wackeln
                fx += "\\t(220,300,\\frz3)\\t(300,380,\\frz-2)\\t(380,440,\\frz0)"
            lines.append(f"Dialogue: 2,{_ts(a)},{_ts(b)},Bunt,,0,0,0,,{{{pos}\\1c{col}{intro}{fx}}}{w['_t']}")
            if b < stop - 0.02:  # danach: zurück auf 100 % und gedimmt
                lines.append(f"Dialogue: 1,{_ts(b)},{_ts(stop)},Bunt,,0,0,0,,"
                             f"{{{pos}\\1c{white}\\fscx{hold}\\fscy{hold}\\t(0,90,\\fscx100\\fscy100\\1c{dim})}}{w['_t']}")
    out.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    return out


def _line_intro(anim: str, x: int, y: int, size: int, o: int) -> tuple[str, str]:
    """Position und Einstiegs-Animation einer Untertitelzeile; o = ms seit Beginn der Zeile."""
    pos = f"\\pos({x},{y})"
    if anim == "jump" and o < 260:
        # Springt von unten rein: klein → Überschwinger → normal, mit kurzer Drehung
        pos = f"\\move({x},{y + int(size * 0.9)},{x},{y},{-o},{150 - o})"
        return pos, (f"\\fscx40\\fscy40\\frz-6\\t({-o},{150 - o},\\fscx118\\fscy118\\frz2)"
                     f"\\t({150 - o},{250 - o},\\fscx100\\fscy100\\frz0)")
    if anim == "pop" and o < 160:
        return pos, f"\\fscx70\\fscy70\\t({-o},{90 - o},\\fscx106\\fscy106)\\t({90 - o},{150 - o},\\fscx100\\fscy100)"
    if anim == "bounce" and o < 130:
        return f"\\move({x},{y + int(size * 0.6)},{x},{y},{-o},{120 - o})", ""
    if anim in ("bounce", "karaoke") and o == 0:
        return pos, "\\fad(60,0)"
    return pos, ""


def title_event(text: str, start: float, end: float, width: int, height: int) -> str:
    """Kapitel-Einblendung (Titelkarte) für Long-Form-Videos."""
    t = _escape(text)
    return (f"Dialogue: 1,{_ts(start)},{_ts(end)},Title,,0,0,0,,"
            f"{{\\pos({width // 2},{int(height * 0.16)})\\fad(250,250)}}{t}")


# Socials: Plattform-Icon (ASS-Vektorzeichnung, Markenfarbe) + Handle in weißer, fetter Schrift – keine Kästen.
# Icons in einem 100×100-Raster gezeichnet; Teile mit "W" werden weiß darübergelegt (z. B. Play-Dreieck).
def _poly(points, scale: float, ox: float, oy: float) -> str:
    """Punkte (x, y) → ASS-Zeichnung „m … l …“ im 100er-Raster."""
    pts = [f"{ox + x * scale:.2f} {oy + y * scale:.2f}" for x, y in points]
    return "m " + pts[0] + " l " + " ".join(pts[1:])


def _glitch(frame: str, inner: str, eyes: str, size: float = 54.0) -> list[tuple[str, str]]:
    """Twitch-Glitch mittig in einer 100er-Kachel: oben links abgeschrägt, Zipfel unten links, innen hell, zwei Augen."""
    k = size / 24
    ox, oy = 50 - 12 * k, 50 - 12 * k
    outer = [(6, 0), (1.714, 4.286), (1.714, 19.714), (6.857, 19.714), (6.857, 24), (11.143, 19.714), (14.571, 19.714), (22.286, 12), (22.286, 0)]
    face = [(6.857, 1.714), (20.571, 1.714), (20.571, 11.143), (17.143, 14.571), (13.714, 14.571), (10.714, 17.571), (10.714, 14.571), (6.857, 14.571)]
    eye = lambda x0, x1: [(x0, 4.714), (x1, 4.714), (x1, 9.857), (x0, 9.857)]  # noqa: E731
    return [(frame, _poly(outer, k, ox, oy)), (inner, _poly(face, k, ox, oy)),
            (eyes, _poly(eye(11.571, 13.286), k, ox, oy)), (eyes, _poly(eye(16.286, 18.0), k, ox, oy))]


_RR = "m 22 0 l 78 0 b 90 0 100 10 100 22 l 100 78 b 100 90 90 100 78 100 l 22 100 b 10 100 0 90 0 78 l 0 22 b 0 10 10 0 22 0"
SOCIALS = {
    "youtube": ("YouTube", "#FF0033", [
        ("c", "m 18 12 l 82 12 b 94 12 100 20 100 32 l 100 68 b 100 80 94 88 82 88 l 18 88 b 6 88 0 80 0 68 l 0 32 b 0 20 6 12 18 12"),
        ("W", "m 40 30 l 70 50 l 40 70")]),
    # App-Kachel wie gewünscht: lila abgerundetes Quadrat, darin der Glitch schwarz mit weißer Innenfläche und
    # schwarzen Augen (Glitch-Proportionen aus dem 24er-Original, siehe _glitch)
    "twitch": ("Twitch", "#9146FF", [("c", _RR), *_glitch("#000000", "W", "#000000")]),
    "tiktok": ("TikTok", "#FFFFFF", [
        ("#25F4EE", "m 50 4 l 64 4 b 66 18 76 28 92 30 l 92 44 b 80 44 70 40 64 34 l 64 70 b 64 88 50 100 34 100 b 16 100 4 88 4 72 b 4 54 20 42 40 44 l 40 58 b 28 56 18 62 18 72 b 18 80 26 86 34 86 b 44 86 50 80 50 70"),
        ("#FE2C55", "m 56 8 l 70 8 b 72 22 82 32 98 34 l 98 48 b 86 48 76 44 70 38 l 70 74 b 70 92 56 104 40 104 b 22 104 10 92 10 76 b 10 58 26 46 46 48 l 46 62 b 34 60 24 66 24 76 b 24 84 32 90 40 90 b 50 90 56 84 56 74"),
        ("W", "m 53 6 l 67 6 b 69 20 79 30 95 32 l 95 46 b 83 46 73 42 67 36 l 67 72 b 67 90 53 102 37 102 b 19 102 7 90 7 74 b 7 56 23 44 43 46 l 43 60 b 31 58 21 64 21 74 b 21 82 29 88 37 88 b 47 88 53 82 53 72")]),
    "instagram": ("Instagram", "#E1306C", [
        ("c", _RR),
        ("W", "m 50 26 b 64 26 74 36 74 50 b 74 64 64 74 50 74 b 36 74 26 64 26 50 b 26 36 36 26 50 26 m 50 36 b 42 36 36 42 36 50 b 36 58 42 64 50 64 b 58 64 64 58 64 50 b 64 42 58 36 50 36"),
        ("W", "m 76 18 b 80 18 82 20 82 24 b 82 28 80 30 76 30 b 72 30 70 28 70 24 b 70 20 72 18 76 18")]),
    "facebook": ("Facebook", "#1877F2", [
        ("c", _RR),
        ("W", "m 52 100 l 52 62 l 38 62 l 38 47 l 52 47 l 52 36 b 52 22 60 14 74 14 l 84 14 l 84 28 l 76 28 b 70 28 67 31 67 37 l 67 47 l 83 47 l 81 62 l 67 62 l 67 100")]),
    "x": ("X", "#FFFFFF", [
        ("c", "m 4 0 l 32 0 l 96 100 l 68 100"), ("c", "m 86 0 l 98 0 l 18 100 l 4 100")]),
    "kick": ("Kick", "#53FC18", [
        ("c", _RR), ("#000000", "m 24 20 l 42 20 l 42 42 l 58 20 l 78 20 l 56 50 l 78 80 l 58 80 l 42 58 l 42 80 l 24 80")]),
    "spotify": ("Spotify", "#1ED760", [
        ("c", "m 50 0 b 77.6 0 100 22.4 100 50 b 100 77.6 77.6 100 50 100 b 22.4 100 0 77.6 0 50 b 0 22.4 22.4 0 50 0"),
        ("#000000", "m 73 72.2 b 72 73.7 70.3 74.2 68.8 73.2 b 57 66 42.3 64.5 24.7 68.5 b 23 69 21.5 67.8 21 66.2 b 20.5 64.5 21.8 63 23.3 62.5 b 42.3 58.2 58.8 60 71.8 68 b 73.5 68.8 73.7 70.7 73 72.2 m 79 58.5 b 77.8 60.2 75.5 61 73.7 59.8 b 60.2 51.5 39.7 49 24 54 b 22 54.5 19.7 53.5 19.2 51.5 b 18.7 49.5 19.7 47.2 21.7 46.7 b 40 41.3 62.5 44 78 53.5 b 79.5 54.3 80.2 56.8 79 58.5 m 79.5 44.5 b 63.5 35 36.8 34 21.5 38.8 b 19 39.5 16.5 38 15.8 35.8 b 15 33.2 16.5 30.8 18.8 30 b 36.5 24.7 65.8 25.7 84.3 36.8 b 86.5 38 87.3 41 86 43.3 b 84.8 45 81.8 45.7 79.5 44.5")]),
    # App-Kachel: Kopf, Körper und zwei Funkbögen
    "applepodcasts": ("Apple Podcasts", "#B150E2", [
        ("c", _RR),
        ("W", "m 24.0 77.0 l 20.0 73.2 l 16.6 68.9 l 13.8 64.2 l 11.7 59.1 l 10.3 53.8 l 9.6 48.4 l 9.6 42.9 l 10.4 37.4 l 11.9 32.1 l 14.2 27.1 l 17.1 22.4 l 20.5 18.2 l 24.6 14.5 l 29.1 11.3 l 34.0 8.8 l 39.1 7.0 l 44.5 5.9 l 50.0 5.5 l 55.5 5.9 l 60.9 7.0 l 66.0 8.8 l 70.9 11.3 l 75.4 14.5 l 79.5 18.2 l 82.9 22.4 l 85.8 27.1 l 88.1 32.1 l 89.6 37.4 l 90.4 42.9 l 90.4 48.4 l 89.7 53.8 l 88.3 59.1 l 86.2 64.2 l 83.4 68.9 l 80.0 73.2 l 76.0 77.0 l 71.5 71.7 l 74.8 68.5 l 77.6 64.9 l 79.9 61.0 l 81.7 56.8 l 82.9 52.5 l 83.4 47.9 l 83.4 43.4 l 82.7 38.9 l 81.5 34.5 l 79.6 30.4 l 77.3 26.5 l 74.4 23.0 l 71.0 19.9 l 67.3 17.3 l 63.3 15.2 l 59.0 13.7 l 54.5 12.8 l 50.0 12.5 l 45.5 12.8 l 41.0 13.7 l 36.7 15.2 l 32.7 17.3 l 29.0 19.9 l 25.6 23.0 l 22.7 26.5 l 20.4 30.4 l 18.5 34.5 l 17.3 38.9 l 16.6 43.4 l 16.6 47.9 l 17.1 52.5 l 18.3 56.8 l 20.1 61.0 l 22.4 64.9 l 25.2 68.5 l 28.5 71.7"),
        ("W", "m 30.6 64.1 l 28.5 61.4 l 26.7 58.5 l 25.2 55.4 l 24.2 52.2 l 23.6 48.8 l 23.5 45.4 l 23.8 42.0 l 24.5 38.6 l 25.7 35.4 l 27.3 32.4 l 29.2 29.6 l 31.5 27.0 l 34.1 24.8 l 36.9 22.9 l 40.0 21.5 l 43.2 20.4 l 46.6 19.7 l 50.0 19.5 l 53.4 19.7 l 56.8 20.4 l 60.0 21.5 l 63.1 22.9 l 65.9 24.8 l 68.5 27.0 l 70.8 29.6 l 72.7 32.4 l 74.3 35.4 l 75.5 38.6 l 76.2 42.0 l 76.5 45.4 l 76.4 48.8 l 75.8 52.2 l 74.8 55.4 l 73.3 58.5 l 71.5 61.4 l 69.4 64.1 l 64.3 59.3 l 65.9 57.4 l 67.2 55.2 l 68.2 52.9 l 69.0 50.5 l 69.4 48.1 l 69.5 45.5 l 69.3 43.0 l 68.7 40.6 l 67.9 38.2 l 66.7 36.0 l 65.3 33.9 l 63.6 32.1 l 61.7 30.4 l 59.6 29.0 l 57.4 27.9 l 55.0 27.1 l 52.5 26.7 l 50.0 26.5 l 47.5 26.7 l 45.0 27.1 l 42.6 27.9 l 40.4 29.0 l 38.3 30.4 l 36.4 32.1 l 34.7 33.9 l 33.3 36.0 l 32.1 38.2 l 31.3 40.6 l 30.7 43.0 l 30.5 45.5 l 30.6 48.1 l 31.0 50.5 l 31.8 52.9 l 32.8 55.2 l 34.1 57.4 l 35.7 59.3"),
        ("W", "m 50 36 b 55.5 36 60 40.5 60 46 b 60 51.5 55.5 56 50 56 b 44.5 56 40 51.5 40 46 b 40 40.5 44.5 36 50 36"),
        ("W", "m 50 58 b 59 58 62 62 61 69 l 58 85 b 57 90 55 92 50 92 b 45 92 43 90 42 85 l 39 69 b 38 62 41 58 50 58")]),
}


def socials_times(cfg: dict, total: float) -> tuple[float, float, float]:
    """(Abspann-Länge, Beginn, Ende) der Socials – gemeinsam für Vorschau und Renderer.
    cfg["seconds"] = selbst gezogene Dauer, 0 = automatisch (letzte 3 s bzw. 2,5 s Abspann)."""
    sec = float(cfg.get("seconds") or 0)
    if cfg.get("mode") == "outro":
        outro = min(sec, 15.0) or 2.5
        return outro, total, total + outro
    return 0.0, (max(0.0, total - sec) if sec else max(total * 0.75, total - 3.0)), total + 0.1


def socials_events(socials: dict, start: float, end: float, width: int = OUT_W, height: int = OUT_H,
                   y_rel: float = 0.22, headline: str = "", font: str = FONT) -> tuple[str, list[str]]:
    """Einblendung der Social-Media-Kanäle: Überschrift, darunter je Plattform Icon + Handle.
    Liefert (zusätzliche Styles, Events)."""
    items = [(k, v.strip()) for k, v in socials.items() if k in SOCIALS and isinstance(v, str) and v.strip()]
    if not items:
        return "", []
    font = font if font in OWN_FONTS else FONT
    size = int(62 * FONT_SCALE.get(font, 1.0) * min(width, height) / OUT_W)
    outline = max(4, size // 10)
    styles = (f"Style: S_row,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,1,"
              f"{outline},{max(3, size // 16)},4,40,40,0,1\n"
              f"Style: S_head,{font},{int(size * 1.2)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,1,"
              f"{outline},{max(3, size // 14)},5,40,40,0,1\n"
              f"Style: S_icon,{font},10,&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,1,"
              f"{max(3, size // 14)},{max(2, size // 20)},7,0,0,0,1\n")
    icon = int(size * 1.05)
    gap = int(size * 0.35)
    texts = [_escape(h) for _, h in items]
    block = max(icon + gap + text_width(t, font, size) for t in texts)
    left = int(width / 2 - block / 2)
    events, y = [], int(height * y_rel)
    step = int(size * 1.6)
    if headline:
        events.append(f"Dialogue: 3,{_ts(start)},{_ts(end)},S_head,,0,0,0,,"
                      f"{{\\pos({width // 2},{y})\\fscx60\\fscy60\\t(0,150,\\fscx106\\fscy106)\\t(150,240,\\fscx100\\fscy100)\\fad(0,200)}}"
                      f"{_escape(headline.upper())}")
        y += int(step * 1.15)
    for n, ((k, _), t) in enumerate(zip(items, texts)):
        delay = 160 + n * 120  # Zeilen gleiten nacheinander herein
        # Icon: Zeichnung mit \an7 im 100er-Raster → linke obere Ecke so setzen, dass es mittig zur Zeile sitzt
        events += _icon_draw(k, left, y, icon, start, end, delay)
        events.append(f"Dialogue: 3,{_ts(start)},{_ts(end)},S_row,,0,0,0,,"
                      f"{{\\move({left + icon + gap - 70},{y},{left + icon + gap},{y},{delay},{delay + 260})\\fad(160,200)}}{t}")
        y += step
    return styles, events


def _icon_draw(key: str, left: int, y: int, px: int, start: float, end: float, delay: int) -> list[str]:
    """Icon links bei `left`, vertikal mittig zu y, px groß (Zeichnung im 100er-Raster, skaliert per \fscx)."""
    _, color, parts = SOCIALS[key]
    top = y - px // 2
    sc = px  # 100 Einheiten → px Pixel entspricht \fscx = px (Prozent)
    ev = []
    for col, path in parts:
        c = hex_to_ass("#FFFFFF" if col == "W" else (color if col == "c" else col))
        ev.append(f"Dialogue: 4,{_ts(start)},{_ts(end)},S_icon,,0,0,0,,"
                  f"{{\\an7\\move({left - 70},{top},{left},{top},{delay},{delay + 260})\\fad(160,200)\\1c{c}"
                  f"{'\\bord0\\shad0' if col != 'c' else ''}"
                  f"\\fscx{sc}\\fscy{sc}\\p1}}{path}{{\\p0}}")
    return ev


def dim_event(start: float, end: float, width: int = OUT_W, height: int = OUT_H, alpha: str = "60") -> str:
    """Abdunkeln des Bilds (z. B. im Abspann), als ASS-Zeichnung."""
    return (f"Dialogue: 2,{_ts(start)},{_ts(end)},Short,,0,0,0,,{{\\an7\\pos(0,0)\\bord0\\shad0\\c&H000000&"
            f"\\alpha&H{alpha}&\\fad(250,0)\\p1}}m 0 0 l {width} 0 {width} {height} 0 {height}{{\\p0}}")
