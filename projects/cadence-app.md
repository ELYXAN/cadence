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
  **Storyboard vor dem Rendern** (Standard für neue Jobs), **Masken-Editor** (eigene Hochformat-Layouts pro
  Szene statt Presets; vom User angesehen, „gefällt richtig gut“), **B-Roll-Einblendungen** im Storyboard
  (manuell + „KI: Stellen finden“; noch nicht vom User getestet), Untertitel-Vorlage **„Clean“** (Standard), Hooks standardmäßig aus (pro Clip selbst wählen), Motion Graphics v1 eingebaut, aber **standardmäßig aus** (gefiel dem User nicht), Clip-Suche bei
  langen Videos abschnittsweise + Zeitleiste der Clip-Lage. YouTube verbunden mit Testkanal „Vince“
  (erweiterte Berechtigung); TikTok noch nicht verbunden.
- **Nächste Schritte:**
  - Masken-Editor vom User testen lassen: echte Maske fürs Trophy-Hour-Overlay bauen, Job damit anlegen.
    Ideen danach: Maske pro Job umschalten (wie Stil), abgerundete Ecken/Rahmen, Gesichtsverfolgung pro Ausschnitt.
  - B-Roll Stufe 3 (vom User gewünscht): Cadence sucht zu KI-Vorschlägen selbst auf YouTube (Walkthrough-Kanäle,
    reines Gameplay ohne Facecam, gute Qualität), zeigt Treffer mit Vorschau; nach Freigabe durch den User wird nur
    der passende Abschnitt geladen (yt-dlp `--download-sections`) und eingesetzt. Rechte-Risiko (Content ID) ist
    dem User bekannt – Freigabe bleibt Pflicht. VODs scheiden aus (nach 60 Tagen weg).
  - Später: B-Roll auch für Long-Form.
  - Neuen Untertitel-Look „Bunt“, Socials und Korrektur vom User im echten Job prüfen lassen (Job „Trophy Hunter am
    LIMIT“: im Storyboard „KI prüfen“, dann neu rendern).
  - Idee: bestätigte Korrekturen (Spielnamen) als Wörterbuch an Whisper geben (initial_prompt/hotwords).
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
- [[decisions/2026-12-19-eigene-masken|Eigene Masken pro Szene statt nur Presets]]
- [[decisions/2026-12-19-b-roll-einblendungen|Gameplay als B-Roll pro Clip statt Masken-Hintergrund]]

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
- 2026-12-19 | Masken-Editor: eigene 9:16-Layouts pro Szene (Ausschnitte ziehen/platzieren mit Einrasten, Füllen/Einpassen, Facecam suchen, Hintergrund unscharf/Farbe/Bild, eigene Bilder/Logos, Untertitel-Position, echte ffmpeg-Vorschau). Auswahl bei „Neues Video“, Kopie im Job; Renderer, Storyboard und Untertitel nutzen die Maske. Mit Trophy-Clip getestet (auch mit Zooms). Beispielmaske „Trophy Hour – Beispiel“ angelegt.
- 2026-12-19 | Masken: Hintergrund „Gameplay“ (Video stumm in Schleife, Startpunkt je Clip verschieden). Getestet mit Trophy-Cam oben + Pokémon-Gameplay unten.
- 2026-12-19 | Gameplay-Hintergrund wieder ausgebaut (User: Gameplay gehört zum Video, nicht zur Maske). Stattdessen B-Roll-Einblendungen pro Clip im Storyboard: Material, Startpunkt, Länge, Ton, Startwort, freier Platz; „KI: Stellen finden“ mit Spiel/Szene/YouTube-Suchbegriff. Mit Trophy-Clip gerendert (Vollbild + Bild-in-Bild), UI im Testjob geprüft und zurückgesetzt.
- 2026-12-19 | Untertitel-Stil „Bunt“ als Standard (aktives Wort ploppt farbig auf, Farbe wechselt, keine Kästen), eigene Schriften (Montserrat, Anton, Inter), Socials mit Icons ohne roten Hintergrund, rotes Test-Banner der Beispielmaske ersetzt (auch im Job „Trophy Hunter am LIMIT“), KI-Korrektur der Untertitel vor dem Rendern (getestet: „Chisera → Schießerei“), Download-Dateinamen = Originaltitel, „Neues Video“ merkt sich Eingaben.
- 2026-12-19 | Retro: Masken, B-Roll, Untertitel „Bunt“, Korrektur, Socials, Download-Namen dokumentiert; alles committet und gepusht.
