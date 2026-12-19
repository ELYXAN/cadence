# Projekt: Cadence (App)

## Current Truth
- **Ziel:** Lokale App, die aus Langvideos fertige Shorts macht (Clip-Auswahl per Claude, Schnitt,
  Untertitel, Retention), Long-Form-Videos produziert und nach Freigabe auf YouTube/TikTok postet.
- **Stand (2026-12-19):** Läuft lokal (`Cadence starten.cmd`, http://localhost:8000). Fertig:
  Shorts-Pipeline, Weboberfläche im cleanen Dark Mode (shadcn/ui), Upload/Planung YouTube+TikTok mit
  Content-Kalender (Monat/Woche, Drag & Drop, Termine entfernen/verschieben – auch bei YouTube geplante
  Videos; vom User getestet), Tonauswertung + Lacherkennung, OBS-Mehrspur, Long-Form mit Stimmklon
  (Chatterbox/ElevenLabs), Retention-Features (Jump-Cuts in Stille, Socials, Fortschrittsbalken; Bait-Hook/Hook-Banner nur noch
  auf Wunsch), YouTube-Download (nur mit Rechte-Bestätigung), **Referenz-Board** (Ordner pro
  Creator/Thema als Markdown), **Stil-Baukasten** (pro Aspekt, Shorts/Long getrennt, Playbook + Stil im
  Prompt, Stil pro Job umschaltbar), **Schnitt/Tempo im Renderer** (Jump-Cut-Stärke, Punch-in-Zooms),
  **Storyboard vor dem Rendern** (Standard für neue Jobs), Untertitel-Vorlage **„Clean“** (Standard), Hooks standardmäßig aus (pro Clip selbst wählen), Motion Graphics v1 eingebaut, aber **standardmäßig aus** (gefiel dem User nicht), Clip-Suche bei
  langen Videos abschnittsweise + Zeitleiste der Clip-Lage. YouTube verbunden mit Testkanal „Vince“
  (erweiterte Berechtigung); TikTok noch nicht verbunden.
- **Nächste Schritte:**
  - User liefert weitere Short-Referenzen (Stil ist ihm noch „zu basic“) → Ordner im Board, Stil im
    Baukasten bauen, „KI-Vorschlag“ und „Stil analysieren“ echt testen (bisher ohne KI-Aufruf geprüft).
  - Referenzen mit sichtbarer Animation sammeln (Zeitstempel + Bildschirmaufnahme/dichte Bildfolgen), dann
    Motion Graphics neu angehen – danach Schnitt/Tempo + Storyboard
    auch für Long-Form.
  - Schnitt/Tempo-Werte nach Feedback als Startwerte für den Shorts-Stil setzen.
  - Erster echter Job mit Kilodawe-Material (z. B. „Trophy Hour“) über den Storyboard-Ablauf → Shorts mit
    Twitch-CTA, Ergebnis gegen [[content/playbooks/shorts]] prüfen. (Pokémon-Jobs = nur Technik-Tests.)
  - TikTok verbinden; Socials eintragen und in echtem Job prüfen.
  - Trophy-Job (87 min) mit der neuen abschnittsweisen Suche neu vorschlagen lassen (User: „später“; vorher
    Freigaben zurücknehmen) und echten KI-Lauf prüfen.
  - Hooks: User noch unschlüssig, was zum Format passt – Erfahrungen mit der eigenen Auswahl sammeln; alte
    Bait-Hook-Regeln in `highlights.py` ggf. entfernen (Playbook als einzige Wahrheit).
  - Idee: Statistik-Rückkanal (Plattform-Analytics → `content/pieces/` → Learnings).
- **Technik:** siehe `README.md`; Fallen und Lehren in [[system/learnings]].
- **Status:** aktiv

## Wichtige Entscheidungen
- [[decisions/2026-12-18-grundsetup|Grundsetup: lokal, Claude-Abo, Freigabe pro Clip]]
- [[decisions/2026-12-18-stil-lernen-fremde-kanaele|Stil-Lernen an erfolgreichen fremden Kanälen]]
- [[decisions/2026-12-18-bait-hook|Bait-Hook statt reinem Neugier-Hook]]
- [[decisions/2026-12-19-name-cadence|Name „Cadence“]]
- [[decisions/2026-12-19-content-os-integrieren|Content OS ins bestehende Projekt integrieren]]
- [[decisions/2026-12-19-ui-dark-shadcn|Oberfläche im Dark Mode nach shadcn/ui]]
- [[decisions/2026-12-19-referenz-board|Referenz-Board und Stil-Baukasten]]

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
- 2026-12-19 | UI-Redesign: cleanes Dark Mode nach shadcn/ui (zinc), monochromes Logo, Referenzen ui-shadcn + ui-contentos-kalender-dark angelegt. Serverstart (`cli.py`) namensunabhängig gemacht; Preview-Konfiguration heißt jetzt „cadence-web“.
- 2026-12-19 | Python-Paket vollständig in `cadence` umbenannt (Ordner, CLI, Starter, launch.json, Doku).
- 2026-12-19 | Content-Kalender in „Planung“: Monats-/Wochenansicht, Drag & Drop zum Verschieben, Spalte „Nicht eingeplant“ mit Einplan-Dialog, Plattform-Filter; Listenansicht bleibt.
- 2026-12-19 | Termine im Kalender entfernen: ×-Knopf, Dialog-Button, Zurückziehen in „Nicht eingeplant“ (mit Rückfrage). Bei YouTube geplante Videos lassen sich jetzt verschieben/zurücknehmen (Video bleibt privat) – braucht erweiterte Google-Berechtigung.
- 2026-12-19 | YouTube-Testkanal gewechselt (KUS_SWAT_ → „Vince“, mit erweiterter Berechtigung). Eigene Datums-/Uhrzeit-Auswahl im shadcn-Stil statt Browser-Pickern.
- 2026-12-19 | Referenz-Board (content/references/*.md als Wahrheit, Screenshots, Aspekte, KI-Vorschlag) und Stil-Baukasten (pro Aspekt Referenzen, Shorts/Long getrennt, Standard je Format). Playbooks fließen jetzt in jeden KI-Prompt.
- 2026-12-19 | Referenzen zu Ordnern umgebaut (pro Creator/Thema: viele Links + Screenshots, Tags/Aspekte einmal pro Ordner, Video-Notizen, Zusammenführen) nach User-Feedback „doppelte Arbeit“.
- 2026-12-19 | Stil pro Job/Projekt sichtbar und umschaltbar (nur speichern / neu rendern / neue Vorschläge); „Standard“ wird beim Anlegen festgeschrieben. Vorbereitung für Renderer-Kopplung.
- 2026-12-19 | Renderer an Stil gekoppelt: Jump-Cut-Stärke (Aus/Sanft/Normal/Stark) und Punch-in-Zooms aus „Schnitt/Tempo“. Alte Job-Pfade (Ordner contentfabrik) werden automatisch auf data/ umgebogen.
- 2026-12-19 | Storyboard-Schritt vor dem Rendern (Standard für neue Jobs): Schnittplan + Standbilder je Clip ohne KI, in ~5–10 s; Freigabe pro Clip rendert nur diesen.
- 2026-12-19 | Retro: Current Truth aufgeräumt (Kalender + YouTube-Zurücknehmen vom User getestet, Testkanal „Vince“), alles committet und gepusht.
- 2026-12-19 | Referenzen „Shorts – Untertitel“ und „Shorts – Motion Graphics“ aus 6 angesehenen Shorts angelegt. Hooks standardmäßig aus + eigene Hook-Auswahl im Storyboard; Untertitel-Vorlage „Clean“ als Standard.
- 2026-12-19 | Motion Graphics v1: KI schlägt pro Clip Kernaussage, Zahl und Markierungen vor (wörtlich aus dem Transkript), Renderer setzt Blur-Overlay, Zähler-Karte und rote Kreise/Striche um; Bearbeitung im Storyboard.
- 2026-12-19 | Feedback: Motion Graphics v1 nicht gut, Video ohne besser → standardmäßig aus.
- 2026-12-19 | Lange Videos (> 30 min): Clip-Suche abschnittsweise (~20 min) + Schlussrunde, damit jeder Teil gründlich gelesen wird; Zeitleiste „Lage der Clips im Video“ im Job. Anlass: Trophy-Job (87 min) hatte keine Clips aus der zweiten Hälfte.
- 2026-12-19 | Retro: Stand aufgeräumt, alles committet und gepusht.
