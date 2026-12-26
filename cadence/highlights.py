"""Findet die besten Stellen für Shorts im Transkript und schreibt Titel/Texte dazu."""
from __future__ import annotations

from . import audio_features, caption, config, llm, styles, tags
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
                             "description", "hashtags", "tags", "hook_text", "teaser_start", "teaser_end", "emphasis"],
                "properties": {
                    "start": {"type": "number", "description": "Startzeit in Sekunden"},
                    "end": {"type": "number", "description": "Endzeit in Sekunden"},
                    "score": {"type": "integer", "description": "Wertung 0-100 nach der festen Skala"},
                    "title": {"type": "string", "description": "Kurzer, neugierig machender Titel (max. 70 Zeichen)"},
                    "hook": {"type": "string", "description": "Der erste Satz, der sofort fesselt"},
                    "reason": {"type": "string", "description": "Warum diese Stelle funktioniert"},
                    "description": {"type": "string", "description": "Beschreibung unter dem Short, 1-3 Sätze: worum es genau in dieser Stelle geht, gern mit einer Frage an die Zuschauer. Keine Links, Kanalnamen oder Hashtags, die kommen automatisch dazu"},
                    "hashtags": {"type": "array", "items": {"type": "string"}, "description": "Genau 3, das wichtigste zuerst: das Spiel oder Thema dieser Stelle, nichts Allgemeines wie #gaming oder #fyp"},
                    "tags": {"type": "array", "items": {"type": "string"}, "description": "30-40 Suchbegriffe für das Tag-Feld von YouTube, ohne #, die wichtigsten zuerst: Spielname, Reihe, Konsole, Thema, übliche Schreibweisen und Abkürzungen, passende kurze Wortgruppen. Zusammen etwa 500 Zeichen, nichts, was nicht zur Stelle passt"},
                    "hook_text": {"type": "string", "description": "Caption: großer Aufhänger-Text im Bild ab dem ersten Frame, 4-10 Wörter, Ragebait-Potenzial, durch den Clip gedeckt, 1-2 Schlüsselwörter mit *Sternchen*"},
                    "teaser_start": {"type": "number", "description": "Bait-Hook: Start einer provokanten/kontroversen gesprochenen Aussage (ganzer Satz, 1,5-6 s, im Clip oder thematisch passend aus dem restlichen Video), die VOR dem Clip gezeigt wird; -1 wenn keine passt"},
                    "teaser_end": {"type": "number", "description": "Ende des Teasers; -1 wenn keiner"},
                    "emphasis": {"type": "array", "items": {"type": "string"}, "description": "3-8 Schlüsselwörter aus dem gesprochenen Text, die in den Untertiteln hervorgehoben werden (Zahlen, Emotionen, Pointe)"},
                },
            },
        }
    },
}

# Feste Skala statt „besser als die anderen“: Sonst bekäme auch in einem schwachen Video immer etwas eine hohe Wertung
SCALE = """Wertung (score, 0-100) – fester Maßstab, in jedem Video gleich:
- 90-100: außergewöhnlich. Stoppt den Daumen sofort, starke Pointe oder Emotion, wird geteilt und kommentiert. Sehr selten.
- 75-89: stark. Klarer Hook in den ersten Sekunden, ohne Vorwissen verständlich, trägt bis zum Ende. Würdest du ohne Zögern posten.
- 60-74: brauchbar, aber mit einer spürbaren Schwäche (Hook zäh, Mitte hängt, Pointe schwach oder Kontext nötig).
- 40-59: durchschnittliches Gespräch, die meisten wischen weiter.
- unter 40: kein Short.
Sei streng und ehrlich. Viele Videos haben nur ein oder zwei Stellen ab 75, manche keine einzige. Das ist ein richtiges Ergebnis."""

PROMPT = """Du bist ein erfahrener Short-Form-Editor für deutschsprachige YouTube Shorts und TikToks.
Inhaltstyp: {content_type}.

Unten steht das Transkript eines langen Videos mit Zeitstempeln in Sekunden ([start-end] Text).
Finde die Stellen, die als eigenständige Shorts funktionieren, und bewerte jede.

{scale}
- Es gibt keine Wunschzahl: Qualität entscheidet, nicht Menge. Nichts strecken oder schönreden, um mehr Clips zu liefern.
- Stellen unter 40 weglassen. Findest du nichts, gib eine leere Liste zurück. Höchstens {limit} Stellen (Obergrenze, kein Ziel).

Regeln:
- Länge je Clip {min_s:.0f}-{max_s:.0f} Sekunden, ideal 30-60 Sekunden.
- Der Clip muss ohne Vorwissen verständlich sein und mit einem starken Hook beginnen
  (Behauptung, Frage, Konflikt, überraschende Aussage) – kein langsames Einleiten.
- Er endet an einem natürlichen Punkt (Pointe, Fazit, Satzende), nicht mitten im Gedanken.
- Bevorzugt: starke Meinungen, Emotionen, Humor, konkrete Tipps, überraschende Fakten, Storys mit Auflösung.
- Clips dürfen sich nicht überschneiden. Start und Ende an Segmentgrenzen aus dem Transkript ausrichten.
- Sortiere nach score absteigend. Titel, Beschreibung und Hashtags auf Deutsch; 3 Hashtags mit '#', dazu Tags ohne '#'.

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
- hook_text: die Caption, der große Text oben im Video:
{caption_rules}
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
    laut = {}
    if audio:
        laut = {round(f["start"], 2): f["tags"] for f in audio.get("segments", []) if f["tags"]}
    lines = []
    for s in transcript["segments"]:
        t = laut.get(round(s["start"], 2))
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
PARALLEL = 4               # gleichzeitige KI-Aufrufe

RATE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["bewertungen"],
    "properties": {"bewertungen": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["id", "score", "doppelt"],
        "properties": {"id": {"type": "integer"}, "score": {"type": "integer", "description": "Wertung 0-100 nach der festen Skala"},
                       "doppelt": {"type": "boolean", "description": "true, wenn ein anderer, besserer Kandidat fast denselben Inhalt hat"}},
    }}},
}

RATE_PROMPT = """Du bist ein erfahrener und strenger Short-Form-Editor für deutschsprachige YouTube Shorts und TikToks.
Aus einem {minutes:.0f}-minütigen Video wurden abschnittsweise Kandidaten für Shorts gesucht. Bewerte JEDEN Kandidaten neu.

{scale}
- Maßstab ist alles, was Zuschauer in ihrem Feed sehen, nicht die anderen Kandidaten hier.
- Lies den Text so, als kennst du weder Kanal noch Video. Titel und Hook können mehr versprechen, als der Text hält.
- Haben mehrere Kandidaten fast denselben Inhalt: beim besten doppelt=false, bei den anderen doppelt=true.
{ton_rules}{style_rules}
Kandidaten:
{candidates}

Gib für jeden Kandidaten id, score und doppelt zurück."""


RATE_TON = """- Der Ton zählt mit. Im Text stehen Markierungen aus der Tonspur vor der Stelle, an der es passiert: {{Lachen}}, {{Ausruf}} (Jubel, Schreien, Frust),
  {{laut}}, {{sehr laut}}, {{schnell}}. „Ton“ fasst sie zusammen, Energie geht von 0 bis 100.
  Echte Reaktionen sieht man dem Text oft nicht an: Lachen direkt nach einer Pointe oder ein Ausbruch an der entscheidenden Stelle belegt, dass der Moment
  wirkt, und hebt die Wertung um etwa 5 bis 15 Punkte. Voraussetzung ist, dass Zuschauer verstehen, worüber gelacht oder gerufen wird.
  Höflichkeitslachen, bloße Lautstärke oder schnelles Reden allein bringen nichts. 
  Kein Lachen und keine Markierung ist kein Mangel: Eine ruhige Stelle mit starker Aussage bekommt genau die Wertung, die sie nach dem Text verdient.
"""


def _marked_text(transcript: dict, audio: dict | None, start: float, end: float, limit: int = 200) -> str:
    """Gesprochener Text eines Kandidaten, mit Markierungen der Tonanalyse vor dem jeweiligen Satz."""
    tags = {round(f["start"], 2): f["tags"] for f in (audio or {}).get("segments", []) if f["tags"]}
    out, count = [], 0
    for s in transcript["segments"]:
        ws = [w["word"].strip() for w in s["words"] if start <= w["start"] <= end][:limit - count]
        if ws:
            t = tags.get(round(s["start"], 2))
            out.append((f"{{{', '.join(t)}}} " if t else "") + " ".join(ws))
            count += len(ws)
    return " ".join(out)


def _slice(transcript: dict, audio: dict | None, a: float, b: float) -> tuple[dict, dict | None]:
    tr = {**transcript, "segments": [s for s in transcript["segments"] if s["end"] > a and s["start"] < b]}
    aud = None
    if audio:
        aud = {**audio, "segments": [f for f in audio.get("segments", []) if f["end"] > a and f["start"] < b],
               "top": [m for m in audio.get("top", []) if m["end"] > a and m["start"] < b]}
    return tr, aud


def _limit(seconds: float) -> int:
    """Obergrenze der Kandidaten je KI-Aufruf (etwa einer je 2 Minuten), damit Antworten nicht ausufern."""
    return max(3, min(12, round(seconds / 120)))


def _search_long(transcript, audio, duration, ask, backend, model, style_rules, log, report=None) -> list[dict]:
    """Jeden Abschnitt vollständig durchsuchen, dann alle Kandidaten mit demselben Maßstab bewerten."""
    from concurrent.futures import ThreadPoolExecutor

    n_parts = max(2, round(duration / PART_SEC))
    step = duration / n_parts
    ranges = [(max(0.0, i * step - PART_OVERLAP), min(duration, (i + 1) * step + PART_OVERLAP)) for i in range(n_parts)]
    log(f"Langes Video ({duration / 60:.0f} min): suche in {n_parts} Abschnitten …")

    done = []
    if report:
        report(0, n_parts + 1)

    def one(i_rng):
        i, (a, b) = i_rng
        tr, aud = _slice(transcript, audio, a, b)
        note = (f"(Hinweis: Dies ist Abschnitt {i + 1} von {n_parts} des Videos, Minute {a / 60:.0f}–{b / 60:.0f}. "
                f"Suche nur in DIESEM Abschnitt; Zeiten bleiben die Zeiten des ganzen Videos.)\n")
        found = ask(tr, aud, b - a, note)
        log(f"  Abschnitt {i + 1}/{n_parts} (Min. {a / 60:.0f}–{b / 60:.0f}): {len(found)} Kandidaten")
        done.append(i)
        if report:
            report(len(done), n_parts + 1)
        return [c for c in found if a - 5 <= float(c.get("start", -1)) <= b + 5]

    with ThreadPoolExecutor(max_workers=PARALLEL) as pool:
        cands = [c for part in pool.map(one, enumerate(ranges)) for c in part]
    # Doppelte aus den Überlappungen entfernen (bessere Bewertung gewinnt)
    cands.sort(key=_score, reverse=True)
    unique = []
    for c in cands:
        if not any(float(c["start"]) < float(o["end"]) and float(o["start"]) < float(c["end"]) for o in unique):
            unique.append(c)
    if len(unique) < 2:
        return unique
    lines = []
    for i, c in enumerate(unique):
        a, b = float(c["start"]), float(c["end"])
        ton = audio_features.ton_line(audio, a, b)
        lines.append(f"[{i}] Minute {a / 60:.1f}, {b - a:.0f} s\n"
                     f"    Titel: {c.get('title')}\n    Hook: {c.get('hook')}\n" + (f"    Ton: {ton}\n" if ton else "")
                     + f"    Text: {_marked_text(transcript, audio, a, b)}")
    log(f"Schlussrunde: {len(unique)} Kandidaten aus dem ganzen Video werden mit demselben Maßstab bewertet …")
    rated = llm.ask(backend, RATE_PROMPT.format(minutes=duration / 60, scale=SCALE, style_rules=style_rules, ton_rules=RATE_TON.format() if audio else "",
                                                candidates="\n".join(lines)), RATE_SCHEMA, model=model)
    by_id = {r["id"]: r for r in rated.get("bewertungen", []) if isinstance(r.get("id"), int)}
    out = []
    for i, c in enumerate(unique):
        r = by_id.get(i)
        if r and r.get("doppelt"):
            log(f"  verworfen (gleicher Inhalt wie ein besserer Clip): {c.get('title')}")
            continue
        out.append({**c, "score": r["score"]} if r else c)
    return out


def _score(c: dict) -> int:
    return max(0, min(100, int(c.get("score") or 0)))


def find_highlights(transcript: dict, backend: str = "claude", min_score: int = config.DEFAULT_MIN_SCORE,
                    content_type: str = "Podcast / Interview", model: str | None = None, log=print,
                    audio: dict | None = None, gaming: bool = False, style: dict | None = None, step=None) -> tuple[list[dict], list[dict]]:
    """Gibt (Vorschläge ab min_score, brauchbare Stellen darunter) zurück, beide nach Wertung sortiert.

    Die KI kennt min_score nicht, sonst würde sie Wertungen knapp darüber vergeben. step(erledigt, gesamt) meldet jede fertige KI-Abfrage."""
    min_s, max_s = styles.clip_length(style) or (config.MIN_CLIP_SEC, config.MAX_CLIP_SEC)
    style_rules = styles.prompt_block(style, "shorts")
    if style:
        log(f"Stilprofil „{style['name']}“ wird angewendet")
    words = all_words(transcript)
    duration = float(transcript.get("duration") or (words[-1]["end"] if words else 0))

    if not words:
        log("Im Video wird nicht gesprochen, deshalb gibt es keine Vorschläge.")
        return [], []

    def ask(tr: dict, aud: dict | None, seconds: float, note: str = "") -> list[dict]:
        rules = AUDIO_RULES.format(focus=FOCUS["gaming" if gaming else "default"], top=format_top(aud)) if aud else ""
        prompt = PROMPT.format(content_type=content_type, scale=SCALE, limit=_limit(seconds), min_s=min_s, max_s=max_s,
                               transcript=note + format_transcript(tr, aud), audio_rules=rules,
                               style_rules=style_rules, caption_rules=caption.RULES)
        return llm.ask(backend, prompt, CLIP_SCHEMA, model=model).get("clips", [])

    if duration <= LONG_VIDEO_SEC:
        log(f"Suche die besten Stellen mit {llm.NAMES.get(llm.resolve(backend), backend)} …")
        ordered = ask(transcript, audio, duration)
    else:
        ordered = _search_long(transcript, audio, duration, ask, backend, model, style_rules, log, step)

    ordered = sorted(({**c, "score": _score(c)} for c in ordered), key=_score, reverse=True)

    from . import lernen
    rules = [r["id"] for r in lernen.active_rules() if r["bereich"] not in lernen.MANUELL and not r.get("test")]
    clips: list[dict] = []
    for raw in ordered:
        c = snap_to_words(dict(raw), words, duration)
        length = c["end"] - c["start"]
        if length < min_s * 0.75 or length > max_s * 1.2:
            log(f"  verworfen (Länge {length:.0f}s): {c.get('title')}")
            continue
        if any(c["start"] < o["end"] and o["start"] < c["end"] for o in clips):
            log(f"  verworfen (überschneidet sich): {c.get('title')}")
            continue
        c["hashtags"] = [h if h.startswith("#") else f"#{h}" for h in c.get("hashtags", [])][:3]
        c["tags"] = tags.pack(c.get("tags") or [])
        c["status"] = "vorgeschlagen"
        if rules:
            c["regeln"] = rules  # für die Erfolgskontrolle (lernen.rule_result)
        c["hook_text"] = caption.clean_text(c.get("hook_text"))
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
    good = [c for c in clips if c["score"] >= min_score]
    rest = clips[len(good):]
    log(f"{len(good)} {'Clip' if len(good) == 1 else 'Clips'} mit Wertung {min_score} oder höher"
        + (f", {len(rest)} darunter (beste {rest[0]['score']})." if rest else "."))
    return good, rest
