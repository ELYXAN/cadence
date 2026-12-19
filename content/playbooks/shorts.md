# Playbook: Shorts (YouTube Shorts & TikTok)

> **Geht wörtlich in jeden KI-Prompt von Cadence** (Clip-Auswahl bzw. Skript) – außer dem Abschnitt „Offene Hypothesen“. Regeln also kurz, eindeutig und umsetzbar formulieren.

Allgemeine Regeln für jeden Short. Wächst aus Feedback (`system/learnings.md`). Die App setzt viele
dieser Regeln automatisch um (Prompt in `cadence/highlights.py`, Renderer in `render.py`/`subtitles.py`) –
wenn sich hier eine Regel ändert, prüfen, ob der Code nachgezogen werden muss.

## Hook (erste 1–3 Sekunden)
- Muss **ohne Szene-Vorwissen** verständlich sein – Ziel sind neue Zuschauer, nicht nur Hardcore-Hunter.
- Kanal ist unbekannt → **Bait-Hook**: kontroverse, steile oder provokante Aussage vorneweg
  („X ist komplett überbewertet“, „Das macht jeder falsch“). Ganzer Satz, 1,5–6 s.
- Hook-Text als Einblendung: max. 7 Wörter, These oder provokante Frage, reizt zum Kommentieren.
- Zuspitzen ja, aber **durch den Clip gedeckt** – keine erfundenen Fakten, keine falschen Behauptungen über reale Personen.
- **Kein harter Schnitt** nach dem Hook → weiche Überblendung in den Clip.
- Kein „Hallo“, kein Kontext-Aufbau vor dem Hook.

## Schnitt & Tempo
- Lieber 25 starke Sekunden als 60 mit Durchhängern. Ende genau auf der Pointe (Loop).
- Jump-Cuts **nie auf Kosten von Wörtern**: nur in gemessener Stille schneiden, lieber weniger Schnitte.
- Faustregel: etwa alle 3 Sekunden sollte sich etwas im Bild tun (Schnitt, Einblendung, Zoom). In Cadence über den Stil: „Schnitt/Tempo“ → Punch-in-Zooms (z. B. alle 3 s, ~8–10 %).

## Untertitel
- Springen sichtbar rein (Animation „Jump“) – hält Aufmerksamkeit.
- Schlüsselwörter (Zahlen, Emotionen, Pointe) farbig und größer; laute Momente sparsam betonen.
- **Keine blinkenden Effektebenen** (Glow, das bei jedem Wort an/aus geht) – wirkt wie Flackern.

## Ende
- Ziel ist Twitch-Wachstum → Socials-Einblendung mit **Twitch zuerst**; wo passend, Hinweis auf den Stream.
- Socials-Einblendung über die letzten ~3 s (Loop bleibt), Abspann nur optional.

## Gaming-spezifisch
- Reaktionsclips brauchen 5–15 s Kontext vor dem lauten Moment.
- Lachen/Ausrufe aus der Tonauswertung sind starke Signale, aber der Moment muss auch ohne Spielbild funktionieren.

## Offene Hypothesen (erst mit echten Statistiken bestätigen)
- Bringt der Bait-Hook messbar mehr Durchschauquote als ein Neugier-Hook?
- Fortschrittsbalken: hilft oder lenkt ab?
