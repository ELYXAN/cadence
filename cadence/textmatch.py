"""Textstellen in den Wortzeiten finden – damit KI-Vorschläge an wörtlichen Zitaten statt an (ungenauen)
Zeitangaben hängen (B-Roll-Anker, Untertitel-Korrekturen)."""
from __future__ import annotations

import re


def norm(w: str) -> str:
    return re.sub(r"[^\wäöüß%]", "", w.lower())


def find_phrase(words: list[dict], phrase: str) -> tuple[float, float, int, int] | None:
    """Sucht die Wortfolge (tolerant: ≥ 70 % Treffer). Liefert (start, end, i_von, i_bis) oder None."""
    target = [t for t in (norm(x) for x in phrase.split()) if t]
    if not target:
        return None
    toks = [norm(w["word"]) for w in words]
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
