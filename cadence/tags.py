"""YouTube-Tags: Das Tag-Feld fasst 500 Zeichen, die KI füllt es bis dahin auf.

YouTube zählt die Kommas mit und bei Tags mit Leerzeichen zwei Anführungszeichen. Feste Tags aus den Einstellungen (`texte.tags`) stehen vorne.
"""
from __future__ import annotations

import re

LIMIT = 500
FULL = 480      # ab hier passt kaum noch ein sinnvoller Tag hinein
ROUNDS = 3      # so oft wird höchstens nachgefragt, bis das Feld voll ist

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["tags"],
          "properties": {"tags": {"type": "array", "items": {"type": "string"}, "description": "Etwa 50 Tags ohne #, die wichtigsten zuerst"}}}

PROMPT = """Du schreibst die Tags für das Tag-Feld eines deutschsprachigen YouTube-Shorts (Suchbegriffe, keine Hashtags).

Liefere etwa 50 verschiedene Tags, die wichtigsten zuerst. Jeder hat 1-4 Wörter und höchstens 30 Zeichen, ohne # und ohne Komma.
- Zuerst das Konkrete aus dem Clip: Spiele, Reihen, Figuren, Personen, Konsolen, das genaue Thema.
- Dann übliche Schreibweisen, Abkürzungen und englische Varianten, nach denen Leute wirklich suchen.
- Dann passende Wortgruppen („PS3 Spiele“, „Platin Trophäe holen“) und zuletzt das Umfeld (Genre, Hobby, Format).
- Alles muss zum Clip oder zum Video passen. Keine Namen oder Spiele, die nicht vorkommen, YouTube wertet irreführende Tags als Spam.
{have}
Video: {video}
Titel des Shorts: {title}
Beschreibung: {description}
Hashtags: {hashtags}

Gesprochener Text:
{text}
"""


def clean(tag: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r'[<>",#]', " ", str(tag or ""))).strip()


def length(tags: list[str]) -> int:
    """Zeichen, wie YouTube sie zählt."""
    return sum(len(t) + (2 if " " in t else 0) for t in tags) + max(0, len(tags) - 1)


def pack(tags: list[str], before: list[str] | None = None) -> list[str]:
    """So viele Tags, wie neben `before` noch hineinpassen. Ein zu langer wird übersprungen, ein kürzerer dahinter passt oft noch."""
    seen, out = {t.lower() for t in before or []}, []
    for t in map(clean, tags):
        if t and t.lower() not in seen and length([*(before or []), *out, t]) <= LIMIT:
            seen.add(t.lower())
            out.append(t)
    return out


def fixed(settings: dict) -> list[str]:
    return pack(settings["texte"]["tags"].split(","))


def fill(clip: dict, video: str, text: str, settings: dict, backend: str, model: str | None, keep: bool = True) -> list[str]:
    """Tags des Clips, aufgefüllt bis zur Grenze; keep=False fängt neu an. Die festen Tags sind schon eingerechnet, stehen aber nicht in der Liste."""
    from . import llm

    base = fixed(settings)
    own = pack(clip.get("tags") or [], base) if keep else []
    for _ in range(ROUNDS):
        used = [*base, *own]
        if length(used) >= FULL:
            break
        res = llm.ask(backend, PROMPT.format(
            have=f"- Diese Tags gibt es schon, liefere nur andere: {', '.join(used)}\n" if used else "", video=video, title=clip.get("title") or "–",
            description=clip.get("description") or "–", hashtags=" ".join(clip.get("hashtags") or []) or "–", text=text[:6000]), SCHEMA, model=model)
        more = pack(res.get("tags") or [], used)
        if not more:
            break
        own += more
    return own
