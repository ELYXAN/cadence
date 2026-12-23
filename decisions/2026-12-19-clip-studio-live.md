# 2026-12-19: Import sucht nur Stellen – alles Weitere im Clip-Studio mit Live-Vorschau

**Entscheidung:**
- **Schritt 1 (Import)** fragt nur Video, Anzahl Clips, KI und Tonspuren ab und sucht die besten Stellen. Startformat
  ist automatisch „Facecam oben, Spiel unten“ (Facecam erkannt, ohne Facecam „ganzes Bild“) als Maske im Job.
  Kein Rendern, keine Untertitel-Prüfung beim Import.
- **Clip-Studio** mit **Live-Vorschau im Browser** (Canvas, Playhead, Jump-Cuts live) statt Storyboard-Standbildern
  und geführten Schritten: Zuschnitt → Layout → Untertitel → B-Roll → Feinschliff → Posten & Rendern. **Rendern nur
  im letzten Schritt.**
- **Look pro Video, Clip kann abweichen** (Maske, Untertitel-Look, Schnitt/Tempo, Extras): `job.look` / `clip.look`,
  eine Wahrheit für Renderer und Vorschau (`cadence/look.py`, `cadence/preview.py`).
- **KI-Untertitelprüfung** startet automatisch beim Schritt „Untertitel“ (Korrektur gleich in der Vorschau sichtbar),
  spätestens beim Rendern für noch ungeprüfte Clips.
- **Motion Graphics und Storyboard entfernt.**

**Warum:** User-Feedback nach dem ersten Blick ins Studio: Rendern war sofort möglich, bevor man irgendetwas
angepasst hatte; Einstellungen beim Import ließen sich nicht beurteilen, weil man das Ergebnis nicht sah; das
Storyboard (Standbilder) „eignet sich nicht, um genau zu bestimmen, was gut aussieht“. Motion Graphics v1 gefiel nicht.

**Verworfene Alternativen:** Probe-Renders mit ffmpeg bei jeder Änderung (pixelgenau, aber 10–30 s Wartezeit pro
Änderung); Einstellungen pro Clip statt pro Video (zu viel Klickarbeit bei 8+ Clips); Maske weiter beim Import
wählen (User will sie im Studio mit Vorschau wählen).

**Grenzen:** Die Vorschau baut Untertitel-Animationen und Socials im Browser nach – Timing, Größe, Position und
Zeilenaufteilung sind wie im Render (verglichen), Feinheiten (Kanten, Kippen/Scheren, Icons) können abweichen.
Überblendung Einstieg → Clip ist in der Vorschau ein harter Schnitt.

**Betrifft:** projects/cadence-app, [[decisions/2026-12-19-app-struktur-studio]]
