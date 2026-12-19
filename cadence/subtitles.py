"""Untertitel im Short-Stil (ASS, von ffmpeg/libass eingebrannt).

Wenige Wörter pro Einblendung, aktives Wort hervorgehoben, dazu Animationen:
  jump       – jede Zeile springt von unten mit Überschwinger herein, aktives Wort poppt (Standard)
  pop        – Zeile springt federnd auf, aktives Wort wird größer und farbig
  bounce     – Zeile gleitet von unten herein, aktives Wort springt
  typewriter – Wörter erscheinen nacheinander mit kleinem Pop
  karaoke    – ruhig, aktives Wort wird eingefärbt
  minimal    – schlicht, ohne Animation
  clean      – modern/clean (Referenz „Shorts – Untertitel“): 1–2 Wörter, fette Grotesk, Großbuchstaben, weiß mit
               feiner Kontur + weichem Schatten; Schlüsselwort steht allein auf einem Farbbalken (dunkle Schrift)
Betonte Wörter (Schlüsselwörter, laute Stellen) bekommen eine zweite Farbe, werden größer und wackeln kurz.
"""
from __future__ import annotations

import re
from pathlib import Path

from .config import OUT_H, OUT_W

MAX_WORDS = 3
MAX_GAP = 0.6            # längere Pause → neue Einblendung
HIGHLIGHT = "&H0000E5FF&"  # ASS-Farben sind BGR: kräftiges Gelb
FONT = "Arial Black"
FONT_SIZE = 84
FONTS = ["Arial Black", "Impact", "Segoe UI Black", "Bahnschrift", "Verdana"]
ANIMATIONS = ["jump", "pop", "bounce", "typewriter", "karaoke", "minimal", "clean"]
CLEAN_FONTS = ("Segoe UI Black", "Bahnschrift")  # moderne Grotesk; andere Schriften passen nicht zum Clean-Look

# vertikale Position der Untertitel je Layout (Mitte der Zeile, in Pixeln)
POSITION_Y = {"face": 1340, "center": 1340, "fit": 1500, "gaming": 690}
SIZES = {"klein": 66, "mittel": 84, "gross": 104}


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
              extra_styles: str = "", hide: list[tuple[float, float]] | None = None) -> Path:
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
    y = _y_for(layout, style.get("position", "mitte"), height)
    x = width // 2
    hl = hex_to_ass(style.get("highlight", ""))
    em = hex_to_ass(style.get("emphasis_color", "#FF3B5C"), "&H005C3BFF&")
    size = int(SIZES.get(style.get("size", "mittel"), FONT_SIZE) * min(width, height) / OUT_W)
    font = style.get("font") if style.get("font") in FONTS else FONT
    upper = bool(style.get("uppercase"))
    anim = style.get("animation") if style.get("animation") in ANIMATIONS else "jump"
    max_words = max(1, min(6, int(style.get("words") or MAX_WORDS)))
    emph = {_norm_word(part) for e in (emphasis or []) for part in e.split()} - {""}
    outline = max(4, size // 10)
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
Style: Short,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,{outline},{max(2, size // 22)},5,60,60,0,1
Style: Title,{font},{int(size * 1.15)},&H00FFFFFF,&H00FFFFFF,&H00000000,&HA0000000,-1,0,0,0,100,100,0,0,3,18,0,5,80,80,0,1
Style: Hook,{font},{int(size * 0.92)},&H00FFFFFF,&H00FFFFFF,{em},&H00000000,-1,0,0,0,100,100,1,0,3,{int(size * 0.28)},0,5,70,70,0,1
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
            if _is_emphasis(w, emph) or w.get("mark"):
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
    size = int(SIZES.get(style.get("size", "mittel"), FONT_SIZE) * 1.3 * min(width, height) / OUT_W)  # groß wie in den Referenzen
    font = style.get("font") if style.get("font") in CLEAN_FONTS else CLEAN_FONTS[0]
    box = hex_to_ass(style.get("highlight") or "#FFD21F", "&H001FD2FF&").rstrip("&")
    max_words = max(1, min(2, int(style.get("words") or 2)))
    styles = (
        # weiß, feine dunkle Kontur, weicher halbtransparenter Schatten
        f"Style: Clean,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00141414,&H90000000,-1,0,0,0,100,100,0,0,1,"
        f"{max(2, size // 30)},{max(3, size // 14)},5,60,60,0,1\n"
        # Schlüsselwort: dunkle Schrift auf Farbbalken (BorderStyle 3 = Kasten, Outline = Innenabstand)
        f"Style: CleanKey,{font},{size},&H00141414,&H00141414,{box},&H00000000,-1,0,0,0,100,100,0,0,3,"
        f"{max(8, size // 5)},0,5,60,60,0,1\n"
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
        mark = chunk[0].get("mark") if len(chunk) == 1 else None
        key = len(chunk) == 1 and _is_emphasis(chunk[0], emph) and not mark
        if key:  # Balken ploppt auf: 80 % → 106 % → 100 %
            fx = "\\fscx80\\fscy80\\t(0,90,\\fscx106\\fscy106)\\t(90,160,\\fscx100\\fscy100)"
        else:    # dezent: kurz einblenden und von 92 % auf 100 %
            fx = "\\fad(70,0)\\fscx92\\fscy92\\t(0,110,\\fscx100\\fscy100)"
        stop = min(nxt, max(end + 0.12, start + 0.25))  # nie mit der nächsten Einblendung überlappen
        lines.append(f"Dialogue: 1,{_ts(start)},{_ts(max(stop, start + 0.08))},"
                     f"{'CleanKey' if key else 'Clean'},,0,0,0,,{{\\pos({x},{y}){fx}}}{text}")
        if mark:  # Motion Graphics: rot umkreisen / durchstreichen
            from .motion import mark_shape
            dur = max(stop, start + 0.08) - start
            lines.append(f"Dialogue: 2,{_ts(start)},{_ts(start + dur)},MgShape,,0,0,0,,"
                         + mark_shape(mark, text, size, x, y, int(dur * 1000)))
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


def hook_events(text: str, duration: float, width: int = OUT_W, height: int = OUT_H, y_rel: float = 0.12) -> list[str]:
    """Hook-Banner für die ersten Sekunden: springt auf, bleibt, blendet aus."""
    if not text:
        return []
    t = _escape(text.upper())
    y = int(height * y_rel)
    return [f"Dialogue: 2,{_ts(0.05)},{_ts(duration)},Hook,,0,0,0,,"
            f"{{\\pos({width // 2},{y})\\fscx40\\fscy40\\t(0,140,\\fscx108\\fscy108)\\t(140,220,\\fscx100\\fscy100)"
            f"\\fad(0,250)}}{t}"]


def title_event(text: str, start: float, end: float, width: int, height: int) -> str:
    """Kapitel-Einblendung (Titelkarte) für Long-Form-Videos."""
    t = _escape(text)
    return (f"Dialogue: 1,{_ts(start)},{_ts(end)},Title,,0,0,0,,"
            f"{{\\pos({width // 2},{int(height * 0.16)})\\fad(250,250)}}{t}")


# Socials: farbige Badges je Plattform (Markenfarben, Text in Weiß)
SOCIALS = {
    "youtube": ("YouTube", "&H003300FF&"), "twitch": ("Twitch", "&H00FF4691&"), "tiktok": ("TikTok", "&H00101010&"),
    "instagram": ("Instagram", "&H006C30E1&"), "x": ("X", "&H00101010&"), "kick": ("Kick", "&H0018FC53&"),
}


def socials_events(socials: dict, start: float, end: float, width: int = OUT_W, height: int = OUT_H,
                   y_rel: float = 0.22, headline: str = "", font: str = FONT) -> tuple[str, list[str]]:
    """Einblendung der Social-Media-Kanäle. Liefert (zusätzliche Styles, Events)."""
    items = [(k, v.strip()) for k, v in socials.items() if k in SOCIALS and isinstance(v, str) and v.strip()]
    if not items:
        return "", []
    size = int(64 * min(width, height) / OUT_W)
    styles = "".join(
        f"Style: S_{k},{font},{size},&H00FFFFFF,&H00FFFFFF,{color},&H00000000,-1,0,0,0,100,100,0,0,3,{size // 3},0,5,60,60,0,1\n"
        for k, (_, color) in SOCIALS.items())
    styles += f"Style: S_head,{font},{int(size * 1.25)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,{size // 9},2,5,60,60,0,1\n"
    events, x = [], width // 2
    y = int(height * y_rel)
    step = int(size * 1.9)
    if headline:
        events.append(f"Dialogue: 3,{_ts(start)},{_ts(end)},S_head,,0,0,0,,"
                      f"{{\\pos({x},{y})\\fscx50\\fscy50\\t(0,160,\\fscx108\\fscy108)\\t(160,240,\\fscx100\\fscy100)\\fad(0,200)}}{_escape(headline)}")
        y += int(step * 1.2)
    for n, (k, handle) in enumerate(items):
        label = SOCIALS[k][0]
        delay = 120 + n * 110  # Badges fliegen nacheinander ein
        events.append(f"Dialogue: 3,{_ts(start)},{_ts(end)},S_{k},,0,0,0,,"
                      f"{{\\move({x - width},{y},{x},{y},{delay},{delay + 220})\\fad(0,200)}}{_escape(label)}  {_escape(handle)}")
        y += step
    return styles, events


def dim_event(start: float, end: float, width: int = OUT_W, height: int = OUT_H, alpha: str = "60") -> str:
    """Abdunkeln des Bilds (z. B. im Abspann), als ASS-Zeichnung."""
    return (f"Dialogue: 2,{_ts(start)},{_ts(end)},Short,,0,0,0,,{{\\an7\\pos(0,0)\\bord0\\shad0\\c&H000000&"
            f"\\alpha&H{alpha}&\\fad(250,0)\\p1}}m 0 0 l {width} 0 {width} {height} 0 {height}{{\\p0}}")
