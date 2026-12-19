# Playbook: Shorts (YouTube Shorts & TikTok)

> **Geht wörtlich in jeden KI-Prompt von Cadence** (Clip-Auswahl bzw. Skript) – außer dem Abschnitt „Offene Hypothesen“. Regeln also kurz, eindeutig und umsetzbar formulieren.

Allgemeine Regeln für jeden Short. Wächst aus Feedback (`system/learnings.md`). Die App setzt viele
dieser Regeln automatisch um (Prompt in `cadence/highlights.py`, Renderer in `render.py`/`subtitles.py`) –
wenn sich hier eine Regel ändert, prüfen, ob der Code nachgezogen werden muss.

## Hook (erste 1–3 Sekunden)
- **Stand 2026-12-19: Hooks sind standardmäßig aus.** Kein automatischer Teaser, kein Hook-Banner. Pro Clip im
  Storyboard selbst entscheiden: „Stelle wählen“ (Satz als Einstieg) und optional einen Hook-Text setzen.
- Der Clip selbst muss trotzdem stark beginnen: direkt in der Aussage/Situation, **ohne Szene-Vorwissen**
  verständlich – Ziel sind neue Zuschauer, nicht nur Hardcore-Hunter.
- Wenn ein Einstieg gesetzt wird: ganzer, für sich verständlicher Satz, 1,5–6 s, gern steil oder emotional.
- Hook-Text (falls gesetzt): max. 7 Wörter, These oder provokante Frage.
- Zuspitzen ja, aber **durch den Clip gedeckt** – keine erfundenen Fakten, keine falschen Behauptungen über reale Personen.
- **Kein harter Schnitt** nach dem Hook → weiche Überblendung in den Clip.
- Kein „Hallo“, kein Kontext-Aufbau vor dem Hook.

## Schnitt & Tempo
- Lieber 25 starke Sekunden als 60 mit Durchhängern. Ende genau auf der Pointe (Loop).
- Jump-Cuts **nie auf Kosten von Wörtern**: nur in gemessener Stille schneiden, lieber weniger Schnitte.
- Faustregel: etwa alle 3 Sekunden sollte sich etwas im Bild tun (Schnitt, Einblendung, Zoom). In Cadence über den Stil: „Schnitt/Tempo“ → Punch-in-Zooms (z. B. alle 3 s, ~8–10 %).

## Untertitel
- Standard-Look **„Bunt“** (Wunsch des Users, 2026-12-19): 2–4 Wörter, fette Schrift (Montserrat Black),
  Großbuchstaben, ohne Kommas/Punkte, weiß mit starker schwarzer Kontur. Das **aktive Wort** ploppt elastisch
  auf (85 % → ~124 % → ~110 %), kippt/wölbt sich kurz und wird **farbig – die Farbe wechselt von Wort zu Wort**;
  die anderen Wörter leicht gedimmt. Nachbarwörter dürfen nicht verrutschen.
- **Keine farbigen Kästen oder Balken hinter Text** (weder Untertitel noch Hook-Text noch Socials) – User mag sie nicht.
- Erkennungsfehler (z. B. „Chisera“ statt „Schießerei“, Spielnamen) vor dem Rendern ausbessern – Cadence prüft
  die Clip-Texte automatisch per KI, im Storyboard unter „Untertitel-Korrekturen“ kontrollieren.
- Schlüsselwörter (Zahlen, Emotionen, Pointe) farbig und größer; laute Momente sparsam betonen.
- **Keine blinkenden Effektebenen** (Glow, das bei jedem Wort an/aus geht) – wirkt wie Flackern.

## Motion Graphics
- **Stand 2026-12-19: v1 (Kernaussage mit Blur, Zähler-Karte, rote Kreise) gefiel nicht – Video ohne war besser.**
  Standardmäßig aus. Neue Effekte erst nach Referenzen mit sichtbarer Animation bauen.
- **Sparsam und gezielt:** max. eine Kernaussage, eine Zahl, zwei markierte Wörter pro Short – sie sollen eine
  Aussage verstärken, nicht dauernd laufen. (Umgesetzt in Cadence, Vorschlag durch die KI, im Storyboard prüfen.)
- Kernaussage = der Satz, der hängen bleiben soll; Zähler-Karte nur für markante Zahlen (Tode, Stunden, Prozent);
  Rot nur als einzige Akzentfarbe (umkreisen = wichtig, durchstreichen = widerlegt/„eben nicht“).

## Ende
- Ziel ist Twitch-Wachstum → Socials-Einblendung mit **Twitch zuerst**; wo passend, Hinweis auf den Stream.
- Socials-Einblendung über die letzten ~3 s (Loop bleibt), Abspann nur optional. Look: Plattform-Icon + Handle
  in weißer, fetter Schrift mit Kontur, **kein farbiger Hintergrund**; nie über den Untertiteln.

## Gaming-spezifisch
- Reaktionsclips brauchen 5–15 s Kontext vor dem lauten Moment.
- Lachen/Ausrufe aus der Tonauswertung sind starke Signale, aber der Moment muss auch ohne Spielbild funktionieren.

## Offene Hypothesen (erst mit echten Statistiken bestätigen)
- Bringt der Bait-Hook messbar mehr Durchschauquote als ein Neugier-Hook?
- Fortschrittsbalken: hilft oder lenkt ab?
