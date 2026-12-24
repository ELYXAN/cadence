# 2026-12-24: Long-Form – Bildregie zuerst, HyperFrames für Grafiken

**Entscheidung:** Long-Form wird in vier Phasen ausgebaut: 1 Bildregie (Szenenplan), 2 Grafiken, 3 Long-Form-Studio, 4 Autopilot.
Start mit einem Format: Platin-Videos, 8–10 Minuten. Skript und fertiges Video gibt immer ein Mensch frei.

**Warum:** Der Engpass war das Bild: Die Bildideen im Skript wurden beim Rendern ignoriert, B-Roll lief reihum.

**Geprüfte Tools:**
- **HyperFrames** (Apache 2.0): für Grafik-Einblendungen. HTML-Vorlagen, per JSON gefüllt, transparentes WebM, danach ffmpeg.
  Eingebaut in `cadence/grafik/` (feste Version), etwa 5–8 s pro Einblendung. Telemetrie mit `HYPERFRAMES_NO_TELEMETRY=1` aus.
- **rea-video** (Apache 2.0): Analyse von Vorbildern. **Scarlet** (MIT): Schnittregeln als Vorlage, kein Einbau.
- **Remotion** (Lizenzkosten je nach Größe, React), **Tesseract** (eigene Bedingungen), **ArtCraft** (Editor unfertig): nein.

**Regeln:** Die KI erfindet keine Erlebnisse des Creators, sie fragt nach. Eigenes Material kommt zuerst; YouTube-Abschnitte werden
nur nach Klick geladen. KI-Zuordnungen sind Vorschläge und werden erst nach „Übernehmen“ gerendert.

**Ergänzung (2026-12-24, Wunsch des Users):** „KI wählt alles aus“ füllt alle offenen Szenen in einem Zug (`cadence/material.py`) und
rendert das Video. Eine Bestätigung gilt für alle YouTube-Abschnitte, die Auswahl ist sofort aktiv und bleibt pro Szene änderbar.
Die Freigabe des fertigen Videos bleibt beim Menschen.

**Phase 4 (2026-12-24):** Ablauf mit zwei Stopps vor dem Rendern: Skript freigeben, Vorschau freigeben, beide mit Feedback an die KI.
Stimme wahlweise selbst eingesprochen oder ElevenLabs. „KI wählt alles aus“ rendert deshalb nicht mehr sofort, sondern endet in der Vorschau.
Noch offen: Themenvorschläge, mehrere Videos nacheinander, Übergabe an die Planung.

**Betrifft:** [[projects/cadence-app]], [[content/playbooks/longform]]
