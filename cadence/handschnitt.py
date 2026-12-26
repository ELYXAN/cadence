"""Schnitte von Hand nachstellen (Schnitt-Lupe im Clip-Studio, web/src/components/SchnittLupe.jsx).

Die Schnittliste entsteht automatisch aus Pausen, Füllwörtern und KI-Feinschnitt. Von Hand gespeichert wird nur die Abweichung davon,
in Sekunden des QUELLVIDEOS: clip["handschnitt"] = {"rein": [[a, b]], "raus": [[a, b, frei]]}
  rein – wäre automatisch weg, bleibt aber
  raus – kommt zusätzlich weg. frei=True: eigener Schnitt; sonst Verlängerung eines automatischen, gilt nur, solange es den gibt
So bleiben Korrekturen gültig, wenn sich an anderer Stelle etwas ändert. Die Rechnung beim Ziehen macht der Browser (timeline.js: moveCut).
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import numpy as np

TOUCH = 0.03       # so nah gilt eine Verlängerung noch als Teil des automatischen Schnitts
MIN_PIECE = 0.04   # kürzere Reste zwischen zwei Schnitten wären nur ein Knacks


def clean(h) -> dict | None:
    if not isinstance(h, dict):
        return None

    def spans(items, free: bool) -> list:
        out = []
        for i in (items or [])[:200]:
            a, b = round(float(i[0]), 3), round(float(i[1]), 3)
            if b - a >= 0.002:
                out.append([a, b, bool(i[2]) if len(i) > 2 else False] if free else [a, b])
        return sorted(out)

    res = {"rein": spans(h.get("rein"), False), "raus": spans(h.get("raus"), True)}
    return res if res["rein"] or res["raus"] else None


def clean_teaser(t) -> dict | None:
    """Einstieg: {"start", "end", "genau"?}. genau = von Hand gestellt, wird nicht mehr auf Wortgrenzen gezogen."""
    if not isinstance(t, dict):
        return None
    a, b = round(max(0.0, float(t["start"])), 3), round(float(t["end"]), 3)
    if b - a < 0.3:
        raise ValueError("Der Einstieg ist zu kurz.")
    return {"start": a, "end": b, **({"genau": True} if t.get("genau") else {})}


def _union(spans) -> list[list[float]]:
    out: list[list[float]] = []
    for a, b in sorted((s[0], s[1]) for s in spans):
        if out and a <= out[-1][1] + 1e-6:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def _minus(spans, holes) -> list[list[float]]:
    out = [[a, b] for a, b in spans]
    for x, y in _union(holes):
        out = [p for a, b in out for p in ([a, min(b, x)], [max(a, y), b]) if p[1] - p[0] > 1e-6]
    return out


def gaps(pieces: list[dict], clip: dict) -> list[list[float]]:
    """Was vom Clip fehlt, auch am Anfang und Ende."""
    return _minus([[float(clip["start"]), float(clip["end"])]], [(p["start"], p["end"]) for p in pieces if p["src"] == "main"])


def apply(pieces: list[dict], clip: dict) -> list[dict]:
    """Automatische Schnittliste + Korrekturen von Hand."""
    h = clip.get("handschnitt")
    if not h:
        return pieces
    auto = gaps(pieces, clip)
    extra = [s for s in h["raus"] if s[2] or any(s[0] <= b + TOUCH and s[1] >= a - TOUCH for a, b in auto)]
    keep = _minus([[float(clip["start"]), float(clip["end"])]], _minus(auto, h["rein"]) + extra)
    main = [{"src": "main", "start": round(a, 4), "end": round(b, 4)} for a, b in keep if b - a >= MIN_PIECE]
    return [p for p in pieces if p["src"] != "main"] + main if main else pieces


def switched_on(old: dict | None, new: dict) -> list[dict]:
    """Vorschläge, die mit dieser Änderung (wieder) schneiden sollen."""
    on = {i["id"] for i in (old or {}).get("items", []) if i["aktiv"]}
    return [i for i in new["items"] if i["aktiv"] and i["id"] not in on and i.get("art") not in ("zoom", "text")]


def release(h: dict, items: list[dict]) -> dict:
    """Von Hand Zurückgeholtes dort freigeben, wo ein Vorschlag gerade eingeschaltet wurde, sonst bliebe der Klick ohne Wirkung."""
    return {**h, "rein": [s for s in h["rein"] if not any(s[0] < i["end"] and s[1] > i["start"] for i in items)]}


def restored(clip: dict, item: dict) -> bool:
    """Wurde ein herausgeschnittenes Füllwort von Hand größtenteils zurückgeholt? Dann gehört es wieder in die Untertitel."""
    h = clip.get("handschnitt")
    return bool(h) and sum(max(0.0, min(b, item["end"]) - max(a, item["start"])) for a, b in h["rein"]) > 0.6 * (item["end"] - item["start"])


def fit_words(words: list[dict], pieces: list[dict], clip: dict) -> list[dict]:
    """Untertitelwörter, die ein Schnitt anschneidet, auf ihr Stück kürzen, statt sie zu verschlucken. Whisper dehnt Wörter oft über eine Pause,
    deshalb behält ein Wort an einer Pause immer seinen Platz. Von Hand oder von der KI Weggeschnittenes verschwindet dagegen."""
    from . import feinschnitt

    main = [p for p in pieces if p["src"] == "main"]
    if not main:
        return words
    gone, out = [(s[0], s[1]) for s in (clip.get("handschnitt") or {}).get("raus", [])] + feinschnitt.cuts(clip), []
    for w in words:
        s, e = w["start"], w["end"]
        if e <= clip["start"] or s >= clip["end"] or any(p["start"] <= s and e <= p["end"] for p in main):
            out.append(w)
            continue
        a, b = max(((max(s, p["start"]), min(e, p["end"])) for p in main), key=lambda x: x[1] - x[0])
        if any(x < e and y > s for x, y in gone):
            out.append({**w, "start": a, "end": b} if b - a >= max(0.05, 0.35 * (e - s)) else w)
        elif b - a >= 0.05:
            out.append({**w, "start": a, "end": b})
        else:   # ganz in der Pause: ans nächste Stück
            at, before = min([(p["end"], True) for p in main] + [(p["start"], False) for p in main], key=lambda x: abs(x[0] - (s + e) / 2))
            out.append({**w, "start": at - 0.1, "end": at} if before else {**w, "start": at, "end": at + 0.1})
    return out


def listing(pieces: list[dict], out_pieces: list[dict], clip: dict, total: float) -> list[dict]:
    """Alle Schnittstellen für die Zeitleiste. a/b: Lücke in der Quelle, o: Stelle im Short, von/bis: Nachbarstücke, rand: Clip-Anfang/-Ende."""
    from . import feinschnitt, fuellwoerter

    start, end = float(clip["start"]), float(clip["end"])
    main = [(p, o["o0"]) for p, o in zip(pieces, out_pieces) if p["src"] == "main"]
    if not main:
        return []
    ki, wort, own = feinschnitt.cuts(clip), fuellwoerter.cuts(clip), [s for s in (clip.get("handschnitt") or {}).get("raus", []) if s[2]]

    def item(a, b, o, von, bis, rand=None) -> dict:
        art = next((n for n, spans in (("ki", ki), ("wort", wort), ("hand", own)) if any(s[0] < b - 0.01 and s[1] > a + 0.01 for s in spans)), "pause")
        return {"a": round(a, 3), "b": round(b, 3), "o": round(o, 3), "von": round(von, 3), "bis": round(bis, 3), "art": art, "rand": rand}

    first, last = main[0], main[-1]
    teaser = [{"a": round(p["start"], 3), "b": round(p["end"], 3), "o": 0.0, "von": round(first[0]["start"], 3), "bis": round(first[0]["end"], 3),
               "art": "einstieg", "rand": "einstieg"} for p in pieces[:1] if p["src"] == "teaser"]  # hier ist a–b das, was läuft; von/bis: der Clip danach
    return [*teaser, item(start, first[0]["start"], first[1], start, first[0]["end"], "start"),
            *[item(p["end"], q["start"], o, p["start"], q["end"]) for (p, _), (q, o) in zip(main, main[1:])],
            item(last[0]["end"], end, total, last[0]["start"], end, "ende")]


# ---------------------------------------------------------------- Tonspur

RATE = 200  # Werte je Sekunde: 5 ms


@lru_cache(maxsize=12)
def wave(video: str, a: float, b: float, track) -> dict:
    """Lautstärke-Verlauf für die Schnitt-Lupe, 0–255 als base64."""
    import base64

    from .render import read_audio

    sr = 16000
    mono = np.abs(read_audio(Path(video), a, b, sr=sr, track=track)).max(axis=1)
    n = sr // RATE
    peaks = mono[: len(mono) // n * n].reshape(-1, n).max(axis=1) if len(mono) >= n else np.zeros(1, np.float32)
    top = max(float(np.percentile(peaks, 99.5)), 0.02)
    return {"start": a, "rate": RATE, "peaks": base64.b64encode((np.clip(peaks / top, 0, 1) ** 0.7 * 255).astype(np.uint8).tobytes()).decode()}
