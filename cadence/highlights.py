"""Findet die besten Stellen für Shorts im Transkript und schreibt Titel/Texte dazu."""
from __future__ import annotations

from . import audio_features, config, llm, motion, styles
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
                             "description", "hashtags", "hook_text", "teaser_start", "teaser_end", "emphasis", "motion"],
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
                    "motion": motion.SCHEMA,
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
{motion_rules}{style_rules}{audio_rules}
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


# ---------------------------------------------------------------- Lange Videos: abschnittsweise suchen

LONG_VIDEO_SEC = 30 * 60   # ab dieser Länge wird in Abschnitten gesucht
PART_SEC = 20 * 60         # Länge eines Abschnitts
PART_OVERLAP = 90          # Überlappung, damit Clips an Abschnittsgrenzen nicht verloren gehen
PARALLEL = 3               # gleichzeitige KI-Aufrufe

SELECT_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["auswahl"],
    "properties": {"auswahl": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["id", "score"],
        "properties": {"id": {"type": "integer"}, "score": {"type": "integer", "description": "Viral-Potenzial 1-100 im Vergleich aller Kandidaten"}},
    }}},
}

SELECT_PROMPT = """Du bist ein erfahrener Short-Form-Editor für deutschsprachige YouTube Shorts und TikToks.
Aus einem {minutes:.0f}-minütigen Video wurden abschnittsweise Kandidaten für Shorts gesucht (jeder Abschnitt
wurde vollständig gelesen). Wähle jetzt aus ALLEN Kandidaten die {count} besten Shorts aus.

- Maßstab: Funktioniert der Clip ohne Vorwissen, hält er bis zum Ende, löst er Reaktionen aus?
- Bewerte jeden Kandidaten im Vergleich zu allen anderen neu (score 1-100).
- Keine zwei Clips mit fast gleichem Inhalt. Bei gleich guten Kandidaten lieber über das Video verteilen.
{style_rules}
Kandidaten:
{candidates}

Gib die {count} besten als Liste (id, score) zurück, bester zuerst."""


def _slice(transcript: dict, audio: dict | None, a: float, b: float) -> tuple[dict, dict | None]:
    tr = {**transcript, "segments": [s for s in transcript["segments"] if s["end"] > a and s["start"] < b]}
    aud = None
    if audio:
        aud = {**audio, "segments": [f for f in audio.get("segments", []) if f["end"] > a and f["start"] < b],
               "top": [m for m in audio.get("top", []) if m["end"] > a and m["start"] < b]}
    return tr, aud


def _search_long(transcript, audio, count, duration, ask, backend, model, style_rules, log) -> list[dict]:
    """Jeden Abschnitt vollständig durchsuchen, dann aus allen Kandidaten die besten wählen."""
    from concurrent.futures import ThreadPoolExecutor

    n_parts = max(2, round(duration / PART_SEC))
    step = duration / n_parts
    per_part = max(3, -(-count * 2 // n_parts))  # aufgerundet: insgesamt ca. doppelt so viele Kandidaten wie gebraucht
    ranges = [(max(0.0, i * step - PART_OVERLAP), min(duration, (i + 1) * step + PART_OVERLAP)) for i in range(n_parts)]
    log(f"Langes Video ({duration / 60:.0f} min): suche in {n_parts} Abschnitten je {per_part} Kandidaten …")

    def one(i_rng):
        i, (a, b) = i_rng
        tr, aud = _slice(transcript, audio, a, b)
        note = (f"(Hinweis: Dies ist Abschnitt {i + 1} von {n_parts} des Videos, Minute {a / 60:.0f}–{b / 60:.0f}. "
                f"Suche die besten Stellen in DIESEM Abschnitt; Zeiten bleiben die Zeiten des ganzen Videos.)\n")
        found = ask(tr, aud, per_part, note)
        log(f"  Abschnitt {i + 1}/{n_parts} (Min. {a / 60:.0f}–{b / 60:.0f}): {len(found)} Kandidaten")
        return [dict(c, abschnitt=i + 1) for c in found if a - 5 <= float(c.get("start", -1)) <= b + 5]

    with ThreadPoolExecutor(max_workers=PARALLEL) as pool:
        cands = [c for part in pool.map(one, enumerate(ranges)) for c in part]
    # Doppelte aus den Überlappungen entfernen (bessere Bewertung gewinnt)
    cands.sort(key=lambda c: -int(c.get("score", 0)))
    unique = []
    for c in cands:
        if not any(float(c["start"]) < float(o["end"]) and float(o["start"]) < float(c["end"]) for o in unique):
            unique.append(c)
    if len(unique) <= count:
        return unique
    words = all_words(transcript)
    lines = []
    for i, c in enumerate(unique):
        text = " ".join(w["word"].strip() for w in words if c["start"] <= w["start"] <= c["end"])
        text = " ".join(text.split()[:70])
        lines.append(f"[{i}] Minute {float(c['start']) / 60:.1f}, {float(c['end']) - float(c['start']):.0f} s, "
                     f"Abschnitt-Score {c.get('score')}\n    Titel: {c.get('title')}\n    Hook: {c.get('hook')}\n"
                     f"    Warum: {c.get('reason')}\n    Text: {text} …")
    log(f"Schlussrunde: {len(unique)} Kandidaten aus dem ganzen Video, wähle die besten {count} …")
    sel = llm.ask(backend, SELECT_PROMPT.format(minutes=duration / 60, count=count, style_rules=style_rules,
                                                candidates="\n".join(lines)), SELECT_SCHEMA, model=model)
    chosen, seen = [], set()
    for item in sel.get("auswahl", []):
        i = item.get("id")
        if isinstance(i, int) and 0 <= i < len(unique) and i not in seen:
            seen.add(i)
            chosen.append(dict(unique[i], score=int(item.get("score") or unique[i].get("score", 0))))
    # Reserve: falls Clips später wegen Länge/Überschneidung wegfallen, rücken die nächstbesten nach
    rest = [c for i, c in enumerate(unique) if i not in seen]
    return chosen + rest


def find_highlights(transcript: dict, backend: str = "claude", count: int = config.DEFAULT_CLIP_COUNT,
                    content_type: str = "Podcast / Interview", model: str | None = None, log=print,
                    audio: dict | None = None, gaming: bool = False, style: dict | None = None) -> list[dict]:
    min_s, max_s = styles.clip_length(style) or (config.MIN_CLIP_SEC, config.MAX_CLIP_SEC)
    style_rules = styles.prompt_block(style, "shorts")
    if style:
        log(f"Stilprofil „{style['name']}“ wird angewendet")
    words = all_words(transcript)
    duration = float(transcript.get("duration") or (words[-1]["end"] if words else 0))

    def ask(tr: dict, aud: dict | None, n: int, note: str = "") -> list[dict]:
        rules = AUDIO_RULES.format(focus=FOCUS["gaming" if gaming else "default"], top=format_top(aud)) if aud else ""
        prompt = PROMPT.format(content_type=content_type, count=n, min_s=min_s, max_s=max_s,
                               transcript=note + format_transcript(tr, aud), audio_rules=rules,
                               style_rules=style_rules, motion_rules=motion.PROMPT_RULES)
        return llm.ask(backend, prompt, CLIP_SCHEMA, model=model).get("clips", [])

    if duration <= LONG_VIDEO_SEC:
        log(f"Suche die besten Stellen mit Backend '{backend}' …")
        ordered = sorted(ask(transcript, audio, count), key=lambda c: -int(c.get("score", 0)))
    else:
        ordered = _search_long(transcript, audio, count, duration, ask, backend, model, style_rules, log)

    clips: list[dict] = []
    for raw in ordered:
        if len(clips) >= count:
            break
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
        c.pop("abschnitt", None)
        c["emphasis"] = [e.strip() for e in c.get("emphasis", []) if e.strip()][:10]
        c["motion"] = motion.clean(c.get("motion"))
        ton = audio_features.clip_energy(audio, c["start"], c["end"])
        if ton:
            c["ton"] = ton
        clips.append(c)
    for i, c in enumerate(clips, 1):
        c["id"] = i
    log(f"{len(clips)} Clips vorgeschlagen.")
    return clips
