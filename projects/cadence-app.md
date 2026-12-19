# Projekt: Cadence (App)

## Current Truth
- **Ziel:** Lokale App, die aus Langvideos fertige Shorts macht (Clip-Auswahl per Claude, Schnitt,
  Untertitel, Retention), Long-Form-Videos produziert und nach Freigabe auf YouTube/TikTok postet.
- **Stand (2026-12-19):** Läuft lokal (`Cadence starten.cmd`, http://localhost:8000). Fertig:
  Shorts-Pipeline, Weboberfläche, Upload/Planung YouTube+TikTok (ungetestet mit echten Konten),
  Tonauswertung + Lacherkennung, OBS-Mehrspur, Stil-Lernen (YouTube Data API), Long-Form mit
  Stimmklon (Chatterbox/ElevenLabs), Retention-Features (Bait-Hook, Jump-Untertitel, Jump-Cuts in
  Stille, Socials am Ende, Fortschrittsbalken), YouTube-Download (nur mit Rechte-Bestätigung),
  Branding „Cadence“.
- **Nächste Schritte:**
  - Erster echter Job mit Kilodawe-Material (z. B. eine Folge „Trophy Hour“) → Shorts mit Twitch-CTA,
    Ergebnis gegen [[content/playbooks/shorts]] prüfen. (Bisherige Pokémon-Jobs = nur Technik-Tests.)
  - YouTube verbinden: Google-App steht im Test-Modus → Testnutzer eintragen oder „App veröffentlichen“
    (siehe `docs/EINRICHTUNG.md`), dann einen echten Upload testen (nur mit Okay).
  - Socials eintragen und in echtem Job prüfen.
  - Bait-Hook-Qualität beobachten; Prompt ggf. schärfen.
  - Idee: Cadence liest `content/playbooks/` und `content/references/` direkt in den Prompt ein
    (eine Wahrheit für Content-Regeln).
  - Idee: Statistik-Rückkanal (Plattform-Analytics → `content/pieces/` → Learnings).
- **Technik:** siehe `README.md`; Fallen und Lehren in [[system/learnings]].
- **Status:** aktiv

## Wichtige Entscheidungen
- [[decisions/2026-12-18-grundsetup|Grundsetup: lokal, Claude-Abo, Freigabe pro Clip]]
- [[decisions/2026-12-18-stil-lernen-fremde-kanaele|Stil-Lernen an erfolgreichen fremden Kanälen]]
- [[decisions/2026-12-18-bait-hook|Bait-Hook statt reinem Neugier-Hook]]
- [[decisions/2026-12-19-name-cadence|Name „Cadence“]]
- [[decisions/2026-12-19-content-os-integrieren|Content OS ins bestehende Projekt integrieren]]

## Timeline
- 2026-12-18 | Phase 1 Pipeline, Phase 2 Weboberfläche, Phase 3 Upload/Planung gebaut.
- 2026-12-18 | Tonauswertung, Lacherkennung (AST-Modell), OBS-Mehrspur, UI-Redesign.
- 2026-12-18 | Stil-Lernen, Long-Form-Pipeline, ElevenLabs, Stimmqualität verbessert.
- 2026-12-18 | Retention v1 (Hook-Banner, Cold Open, Jump-Cuts, Animationen) → Feedback: Wörter abgeschnitten, harter Cut, Flackern.
- 2026-12-18 | Retention v2: Bait-Hook + Überblendung, Jump-Cuts nur in Stille, Glow entfernt, Jump-Animation, Socials.
- 2026-12-18 | YouTube-Download (yt-dlp) mit Rechte-Bestätigung.
- 2026-12-19 | Umbenannt in „Cadence“ (Logo, Texte, Starter). YouTube-Login scheiterte an Google-Test-Modus → Hinweise in App und Doku.
- 2026-12-19 | Content OS eingerichtet (AGENTS.md, INDEX, Playbooks, Skills, Learnings).
- 2026-12-19 | Interview: Content-OS-Dateien für Kilodawe befüllt (Trophy Hunting, Ziel Twitch-Wachstum); Pokémon-Beispiele aus Prompt/UI/Wörterbuch entfernt. Pokémon-Testjobs in `data/jobs` bleiben auf Wunsch erhalten (nur Technik-Tests).
- 2026-12-19 | Privates GitHub-Backup eingerichtet: `ELYXAN/cadence` (privat).
