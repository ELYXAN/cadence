"""Bewegung der Untertitel: eine stetige Kurve je Wort, über seine ganze Lebensdauer.

`state(item, t)` liefert Position, Größe, Drehung, Farbe und Deckkraft zu jedem Zeitpunkt. Gleiche Formeln in web/src/subMotion.js
(Live-Vorschau) – Änderungen immer an beiden Stellen. `events` übersetzt die Kurve in kurze, lückenlos verbundene ASS-Abschnitte.
Alles federt ohne Sprung: Wird ein Wort mitten in der Bewegung abgelöst, geht es von der erreichten Größe aus weich zurück.

item: text, dx, dy (Abstand zur Zeilenmitte), size, line ("jump"|"pop"|"bounce"|"soft"|"none"), t0, t1 (Zeile sichtbar), fresh (davor war nichts
zu sehen → einblenden), last (danach kommt nichts → ausblenden), show (Wort erscheint), a, b (Wort aktiv), hold (Größe aktiv), tilt (Grad),
wiggle (Schlüsselwort), idle, on (Farben #RRGGBB)
"""
from __future__ import annotations

import math

STEP = 3                 # Abschnittslänge in Hundertstelsekunden (Zeitraster von ASS)
COLOR_IN, COLOR_OUT, BACK = 0.09, 0.16, 0.18


def spring(t: float, peak: float, over: float) -> float:
    """0 → 1, startet ohne Ruck, schwingt nach `peak` Sekunden um den Anteil `over` über."""
    if t <= 0:
        return 0.0
    ln = -math.log(over)
    w = math.pi / peak
    z = ln / peak
    return 1 - math.exp(-z * t) * (math.cos(w * t) + z / w * math.sin(w * t))


def smooth(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


LINES = {  # Zeile herein: (Startgröße, Versatz von unten in Schriftgrößen, Zeit bis zum Überschwinger, Überschwinger)
    "jump": (0.72, 0.55, 0.15, 0.12), "pop": (0.8, 0.0, 0.13, 0.14), "bounce": (1.0, 0.45, 0.16, 0.14), "soft": (0.94, 0.0, 0.14, 0.02), "none": (1.0, 0.0, 0.1, 0.02),
}


def _active(i: dict, e: float) -> tuple[float, float]:
    """(Größe, Drehung) des aktiven Worts, e Sekunden nach Beginn."""
    s = 1 + (i["hold"] - 1) * spring(e, 0.12, 0.3)
    x = max(0.0, e) / 0.08
    r = i["tilt"] * x * math.exp(1 - x)
    if i["wiggle"]:
        r += 5 * math.exp(-max(0.0, e) / 0.16) * math.sin(2 * math.pi * max(0.0, e) / 0.22)
    return s, r


def state(i: dict, t: float) -> tuple[float, float, float, float, float, float]:
    """→ (dx, dy, Größe, Drehung in Grad im Uhrzeigersinn negativ, Farbanteil aktiv 0..1, Deckkraft)"""
    s0, y0, peak, over = LINES[i["line"]]
    k = spring(t - i["t0"], peak, over)
    line, dy = s0 + (1 - s0) * k, y0 * i["size"] * (1 - k)
    if t < i["b"]:
        s, r = _active(i, t - i["a"])
        c = smooth((t - i["a"]) / COLOR_IN) if t > i["a"] else 0.0
    else:
        s, r = _active(i, i["b"] - i["a"])
        back = 1 - smooth((t - i["b"]) / BACK)
        s, r = 1 + (s - 1) * back, r * back
        c = smooth((i["b"] - i["a"]) / COLOR_IN) * (1 - smooth((t - i["b"]) / COLOR_OUT))
    if i["a"] <= i["t0"] and t < i["b"]:
        c = 1.0  # erstes Wort ist von Anfang an farbig
    alpha = smooth((t - i["t0"]) / 0.09) if i["fresh"] else 1.0
    if i["show"] > i["t0"]:  # Schreibmaschine: Wort kommt einzeln dazu
        e = t - i["show"]
        alpha = smooth(e / 0.07)
        s *= 0.8 + 0.2 * spring(e, 0.11, 0.1)
    if i["last"]:
        alpha *= smooth((i["t1"] - t) / 0.1)
    return i["dx"] * line, i["dy"] * line + dy, s * line, r, c, alpha


def _mix(a: str, b: str, x: float) -> str:
    pa, pb = ([int(c[k:k + 2], 16) for k in (1, 3, 5)] for c in (a, b))
    r, g, bl = (round(p + (q - p) * x) for p, q in zip(pa, pb))
    return f"&H{bl:02X}{g:02X}{r:02X}&"


def _clock(cs: int) -> str:
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def events(i: dict, x: float, y: float, style: str, shadow_alpha: int) -> list[str]:
    """Ein Wort → ASS-Zeilen. Jeder Abschnitt läuft gleichförmig vom Anfangs- zum Endzustand, stehende Abschnitte werden zusammengefasst."""
    c0, c1 = round(max(i["t0"], i["show"]) * 100), round(i["t1"] * 100)
    if c1 <= c0:
        return []

    def at(cs: int):
        dx, dy, s, r, c, a = state(i, cs / 100)
        fade = "".join(f"\\{n}a&H{round(255 - (255 - base) * a):02X}&" for n, base in ((1, 0), (3, 0), (4, shadow_alpha)))
        return f"{x + dx:.2f},{y + dy:.2f}", f"\\fscx{s * 100:.1f}\\fscy{s * 100:.1f}\\frz{r:.2f}\\1c{_mix(i['idle'], i['on'], c)}{fade}"

    marks = [*range(c0, c1, STEP), c1]
    states = [at(m) for m in marks]
    out, k = [], 0
    while k < len(marks) - 1:
        n = k + 1
        if states[k] == states[n]:
            while n + 1 < len(marks) and states[n + 1] == states[k]:
                n += 1
        (p, f), (q, g) = states[k], states[n]
        where = f"\\pos({p})" if p == q else f"\\move({p},{q})"
        change = "" if f == g else f"\\t({g})"
        layer = 2 if i["a"] * 100 <= marks[k] < i["b"] * 100 else 1
        out.append(f"Dialogue: {layer},{_clock(marks[k])},{_clock(marks[n])},{style},,0,0,0,,{{\\an5\\q2{where}{f}{change}}}{i['text']}")
        k = n
    return out
