"""Untertitel von Hand: eigene Zeilen in Lücken und Zeilen mit eigener Länge (Clip-Studio, Zeitleiste).

clip["untertitel"] = [{id, start, end, text, statt}]
  start/end – Zeiten im Original, damit die Zeile an ihrer Stelle bleibt, wenn sich am Schnitt etwas ändert
  statt     – [von, bis] im Original: erkannte Wörter, die diese Zeile ersetzt (None bei einer ergänzten Zeile)
  text ""   – Zeile entfernt, nur `statt` zählt

Vorschau (preview.py) und Renderer (render.py) rufen `apply` mit den Wörtern auf der fertigen Zeitachse auf. Wörter tragen danach „zeile“ = id,
daran trennt subtitles.chunk_words (gleich in LivePreview.jsx, chunkWords).
"""
from __future__ import annotations

import re

MIN_LEN = 0.3
TAIL = 0.15   # so lange bleibt eine Einblendung nach ihrem letzten Wort stehen (subtitles._place)


def clean(items) -> list[dict]:
    out = []
    for i in items or []:
        a, b = round(float(i["start"]), 3), round(float(i["end"]), 3)
        text = re.sub(r"\s+", " ", str(i.get("text") or "")).strip()[:300]
        s = i.get("statt")
        s = [round(float(s[0]), 3), round(float(s[1]), 3)] if s else None
        if b <= a or not (text or s):
            continue
        out.append({"id": re.sub(r"[^\w-]", "", str(i.get("id") or ""))[:16] or f"z{len(out)}", "start": a, "end": b, "text": text, "statt": s})
    return sorted(out, key=lambda i: i["start"])


def _span(item: dict, pieces: list[dict]) -> tuple[float, float] | None:
    """Quellzeiten → fertige Zeitachse. Herausgeschnittenes dazwischen fällt weg."""
    inside = [(max(item["start"], p["start"]), min(item["end"], p["end"]), p) for p in pieces]
    inside = [(a, b, p) for a, b, p in inside if b - a > 0.02]
    if not inside:
        return None
    (a, _, first), (_, b, last) = inside[0], inside[-1]
    return first["o0"] + a - first["start"], last["o0"] + b - last["start"]


def apply(words: list[dict], clip: dict, pieces: list[dict]) -> list[dict]:
    """words: {word, src, start, end, teaser}, start/end auf der fertigen Zeitachse. pieces: {src, start, end, o0} in Reihenfolge."""
    items = clip.get("untertitel") or []
    if not items:
        return words
    out = []
    for teaser in (True, False):
        part = [p for p in pieces if (p["src"] == "teaser") == teaser]
        ws = [w for w in words if bool(w.get("teaser")) == teaser]
        new = []
        for i in items:
            span = _span(i, part)
            if teaser and span and span[1] - span[0] < 0.6 * (i["end"] - i["start"]):
                span = None   # der Einstieg streift die Zeile nur
            if i["text"] and not span:
                continue
            if i["statt"]:
                ws = [w for w in ws if not i["statt"][0] - 0.01 <= w["src"] < i["statt"][1]]
            if not i["text"]:
                continue
            t0, t1 = span[0], max(span[1], span[0] + MIN_LEN)
            ws = [w for w in ws if not t0 < (w["start"] + w["end"]) / 2 < t1]
            tokens = i["text"].split()
            weights = [len(t) + 2 for t in tokens]   # lange Wörter dauern länger
            t, step = t0, (t1 - t0) / sum(weights)
            for n, (token, weight) in enumerate(zip(tokens, weights)):
                end = t + weight * step
                last = n == len(tokens) - 1
                new.append({"word": token, "src": round(i["start"], 3), "start": round(t, 3), "end": round(max(t + 0.05, end - TAIL) if last else end, 3),
                            "teaser": teaser, "zeile": i["id"]})
                t = end
        out += sorted(ws + new, key=lambda w: w["start"])
    return out
