"""Findet die besten Stellen für Shorts im Transkript und schreibt Titel/Texte dazu."""
from __future__ import annotations

from . import audio_features, config, llm, styles
from .transcribe import all_words

CLIP_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["clips"],
    "properties": {
        "clips": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["start", "end", "score", "title", "hook", "reason",
                             "description", "hashtags", "hook_text", "teaser_start", "teaser_end", "emphasis"],
                "properties": {
                    "start": {"type": "number", "description": "Startzeit in Sekunden"},
                    "end": {"type": "number", "description": "Endzeit in Sekunden"},
                    "score": {"type": "integer", "description": "Viral-Potenzial 1-100"},
                    "title": {"type": "string", "description": "Kurzer, neugierig machender Titel (max. 70 Zeichen)"},
                    "hook": {"type": "string", "description": "Der erste Satz, der sofort fesselt"},
                    "reason": {"type": "string", "description": "Warum diese Stelle funktioniert"},
                    "description": {"type": "string", "description": "Beschreibung für YouTube/TikTok, 1-3 Sätze"},
                    "hashtags": {"type": "array", "items": {"type": "string"}},
                    "hook_text": {"type": "string", "description": "Bait-Einblendung für die ersten 3 Sekunden: max. 7 Wörter, steile/polarisierende These oder provokante Frage, durch den Clip gedeckt"},
                    "teaser_start": {"type": "number", "description": "Bait-Hook: Start einer provokanten/kontroversen gesprochenen Aussage (ganzer Satz, 1,5-6 s, im Clip oder thematisch passend aus dem restlichen Video), die VOR dem Clip gezeigt wird; -1 wenn keine passt"},
                    "teaser_end": {"type": "number", "description": "Ende des Teasers; -1 wenn keiner"},
                    "emphasis": {"type": "array", "items": {"type": "string"}, "description": "3-8 Schlüsselwörter aus dem gesprochenen Text, die in den Untertiteln hervorgehoben werden (Zahlen, Emotionen, Pointe)"},
                },
            },
        }
    },
}

PROMPT = """Du bist ein erfahrener Short-Form-Editor für deutschsprachige YouTube Shorts und TikToks.
Inhaltstyp: {content_type}.

Unten steht das Transkript eines langen Videos mit Zeitstempeln in Sekunden ([start-end] Text).
Finde die {count} besten Stellen, die als eigenständige Shorts funktionieren.

Regeln:
- Länge je Clip {min_s:.0f}-{max_s:.0f} Sekunden, ideal 30-60 Sekunden.
- Der Clip muss ohne Vorwissen verständlich sein und mit einem starken Hook beginnen
  (Behauptung, Frage, Konflikt, überraschende Aussage) – kein langsames Einleiten.
- Er endet an einem natürlichen Punkt (Pointe, Fazit, Satzende), nicht mitten im Gedanken.
- Bevorzugt: starke Meinungen, Emotionen, Humor, konkrete Tipps, überraschende Fakten, Storys mit Auflösung.
- Clips dürfen sich nicht überschneiden. Start und Ende an Segmentgrenzen aus dem Transkript ausrichten.
- Sortiere nach score absteigend. Titel, Beschreibung und Hashtags auf Deutsch; 3-6 Hashtags mit '#'.

Retention – Zuschauer entscheiden in 1-2 Sekunden, ob sie weiterwischen:
- Der allererste gesprochene Satz ist der Hook. Kein „Hallo“, kein „Also“, kein Kontext-Aufbau, keine Füllwörter
  davor – lieber 2-3 Sekunden später einsteigen, direkt in der Behauptung, Frage oder Situation.
- Öffne eine Neugier-Lücke (Was passiert gleich? Wie geht das aus?) und löse sie erst am Ende auf.
- Ende genau auf der Pointe/Auflösung, ohne Ausklingen – so wird der Clip gern nochmal angesehen (Loop).
- Lieber 25 starke Sekunden als 60 mit Durchhängern. Durchgehend Spannung, keine langen Erklärpassagen.

Bait-Hook – der Kanal ist noch unbekannt, niemand schaut aus Treue. Die ersten 2 Sekunden müssen triggern:
- teaser_start/teaser_end: Suche eine KONTROVERSE, steile oder provokante Aussage des Sprechers – eine Meinung,
  über die man streiten kann („X ist komplett überbewertet“, „Das macht jeder falsch“, „Ich hasse …“), eine
  absurde Behauptung oder ein Satz, der Widerspruch provoziert. Sie wird ganz vorne gezeigt, dann beginnt der Clip.
  Ein ganzer, für sich verständlicher Satz (1,5-6 s), nicht mitten im Wort starten oder enden.
  Sie darf im Clip liegen oder aus einer anderen Stelle des Videos stammen, wenn sie zum Thema des Clips passt.
  Gibt es keine echte steile Aussage, nimm den emotionalsten Moment (Ausruf, Lacher) – sonst -1.
- hook_text: die Einblendung dazu (max. 7 Wörter) – als steile These, provokante Frage oder Behauptung formuliert,
  die zum Kommentieren reizt, z. B. „Diese Platin ist komplett überbewertet“, „Niemand braucht Trophäen-Guides“,
  „Würdest du das auch machen?“. Zuspitzen ist erwünscht, aber durch den Clip gedeckt – keine erfundenen Fakten,
  keine falschen Behauptungen über reale Personen. Keine Emojis.
- Gute Shorts lösen Reaktionen aus: Clips mit Meinung, Widerspruchspotenzial oder „Das kann nicht dein Ernst sein“-
  Momenten bevorzugen – Kommentare und Diskussionen pushen neue Kanäle.
- emphasis: die Wörter, die hängen bleiben sollen – sie werden groß und farbig eingeblendet.
{style_rules}{audio_rules}
Transkript:
{transcript}
"""

AUDIO_RULES = """
Tonanalyse: Hinter den Zeitstempeln stehen Markierungen aus der Analyse der Tonspur, z. B. {{sehr laut, schnell}}.
Sie zeigen, wo der Sprecher deutlich lauter oder schneller als üblich ist ({{laut}}, {{sehr laut}}, {{schnell}}),
und wo ein Audio-Modell im Ton Lachen oder aufgeregte Ausrufe (Jubeln, Schreien, Frust) erkannt hat ({{Lachen}}, {{Ausruf}}) –
auch wenn davon nichts im Transkript steht. Das sind emotionale Momente, die man im reinen Text leicht übersieht.
{{Lachen}} ist ein besonders starkes Signal für lustige Stellen.
- Nutze sie als starken Hinweis auf Reaktionsmomente. {focus}
- Ein Reaktionsclip braucht Kontext: Beginne 5-15 Sekunden vor dem lauten Moment, damit man versteht, worauf
  reagiert wird, und ende kurz nach der Reaktion.
- Markierungen allein machen keinen guten Clip: Der Moment muss auch ohne das Spielbild verständlich oder lustig sein.
- Mische Reaktionsmomente und gute Erzählungen, statt nur eins von beiden zu wählen.

Energiereichste Abschnitte laut Tonanalyse (Start-Ende in Sekunden):
{top}
"""

FOCUS = {
    "gaming": "Bei Gaming-Videos sind Reaktionen auf das Spielgeschehen (knapper Sieg, Verlust, seltener Fang, "
              "Wutausbruch, Jubel) oft die besten Shorts – auch wenn der Text allein unscheinbar wirkt.",
    "default": "Lachen und hitzige Passagen sind oft die stärksten Stellen.",
}


def format_transcript(transcript: dict, audio: dict | None = None) -> str:
    tags = {}
    if audio:
        tags = {round(f["start"], 2): f["tags"] for f in audio.get("segments", []) if f["tags"]}
    lines = []
    for s in transcript["segments"]:
        t = tags.get(round(s["start"], 2))
        mark = f" {{{', '.join(t)}}}" if t else ""
        lines.append(f"[{s['start']:.1f}-{s['end']:.1f}]{mark} {s['text']}")
    return "\n".join(lines)


def format_top(audio: dict) -> str:
    return "\n".join(f"- {m['start']:.0f}-{m['end']:.0f} (Energie {m['energy']:.2f}; {', '.join(m['tags']) or 'lebhaft'})"
                      for m in audio.get("top", [])) or "- keine auffälligen Abschnitte"


def snap_to_words(clip: dict, words: list[dict], duration: float) -> dict:
    """Richtet Start/Ende an echten Wortgrenzen aus und gibt etwas Luft."""
    start, end = float(clip["start"]), float(clip["end"])
    inside = [w for w in words if w["start"] >= start - 0.4 and w["end"] <= end + 0.6]
    if inside:
        start, end = inside[0]["start"], inside[-1]["end"]
    clip["start"] = round(max(0.0, start - 0.15), 2)
    clip["end"] = round(min(duration, end + 0.35), 2)
    return clip


def find_highlights(transcript: dict, backend: str = "claude", count: int = config.DEFAULT_CLIP_COUNT,
                    content_type: str = "Podcast / Interview", model: str | None = None, log=print,
                    audio: dict | None = None, gaming: bool = False, style: dict | None = None) -> list[dict]:
    audio_rules = ""
    if audio:
        audio_rules = AUDIO_RULES.format(focus=FOCUS["gaming" if gaming else "default"], top=format_top(audio))
    min_s, max_s = styles.clip_length(style) or (config.MIN_CLIP_SEC, config.MAX_CLIP_SEC)
    prompt = PROMPT.format(content_type=content_type, count=count, min_s=min_s,
                           max_s=max_s, transcript=format_transcript(transcript, audio),
                           audio_rules=audio_rules, style_rules=styles.prompt_block(style, "shorts"))
    if style:
        log(f"Stilprofil „{style['name']}“ wird angewendet")
    log(f"Suche die besten Stellen mit Backend '{backend}' …")
    data = llm.ask(backend, prompt, CLIP_SCHEMA, model=model)

    words = all_words(transcript)
    duration = float(transcript.get("duration") or (words[-1]["end"] if words else 0))
    clips: list[dict] = []
    for raw in sorted(data.get("clips", []), key=lambda c: -int(c.get("score", 0))):
        c = snap_to_words(dict(raw), words, duration)
        length = c["end"] - c["start"]
        if length < min_s * 0.75 or length > max_s * 1.2:
            log(f"  verworfen (Länge {length:.0f}s): {c.get('title')}")
            continue
        if any(c["start"] < o["end"] and o["start"] < c["end"] for o in clips):
            log(f"  verworfen (überschneidet sich): {c.get('title')}")
            continue
        c["hashtags"] = [h if h.startswith("#") else f"#{h}" for h in c.get("hashtags", [])]
        c["status"] = "vorgeschlagen"
        c["hook_text"] = (c.get("hook_text") or "").strip()[:60]
        ts, te = float(c.get("teaser_start", -1) or -1), float(c.get("teaser_end", -1) or -1)
        if ts >= 0 and te > ts:
            t = snap_to_words({"start": ts, "end": te}, words, duration)
            t_len = t["end"] - t["start"]
            inside = c["start"] - 1 <= t["start"] and t["end"] <= c["end"] + 1
            # im Clip: nicht direkt der Anfang (sonst doppelt); außerhalb: thematisch passende Stelle aus dem Video
            if 1.0 <= t_len <= 6.5 and (t["start"] > c["start"] + 2 if inside else True):
                c["teaser"] = {"start": t["start"], "end": t["end"]}
        c.pop("teaser_start", None)
        c.pop("teaser_end", None)
        c["emphasis"] = [e.strip() for e in c.get("emphasis", []) if e.strip()][:10]
        ton = audio_features.clip_energy(audio, c["start"], c["end"])
        if ton:
            c["ton"] = ton
        clips.append(c)
    for i, c in enumerate(clips, 1):
        c["id"] = i
    log(f"{len(clips)} Clips vorgeschlagen.")
    return clips
