# Projekt: Cadence (App)

## Current Truth
- **Ziel:** Lokale App, die aus Langvideos fertige Shorts macht (Clip-Auswahl per Claude, Schnitt,
  Untertitel, Retention), Long-Form-Videos produziert und nach Freigabe auf YouTube/TikTok/Instagram/Facebook postet.
- **Stand (2026-12-23):** Läuft lokal (`Cadence starten.cmd`, http://localhost:8000). Fertig:
  **Neue Struktur nach Arbeitsablauf** (Neu erstellen · Übersicht · Videos · Clip-Studio · Planung · Gestaltung ·
  Einstellungen, [[decisions/2026-12-19-app-struktur-studio]]). **Import sucht nur die besten Stellen**, alles Weitere im
  **Clip-Studio mit Live-Vorschau** (Canvas, Playhead, Jump-Cuts live) und geführten Schritten Zuschnitt → Layout →
  Untertitel (KI-Prüfung automatisch) → **Caption & Titel** (Aufhänger im Bild ab dem ersten Frame, KI-Ideen; noch nicht vom User getestet) → B-Roll → Feinschliff → Posten & Rendern; Look pro Video, Clip kann abweichen
  ([[decisions/2026-12-19-clip-studio-live]]; Vorschau gegen Render verglichen, noch nicht vom User getestet).
  Shorts-Pipeline, Weboberfläche im cleanen Dark Mode (shadcn/ui), Upload/Planung YouTube+TikTok mit
  Content-Kalender (Monat/Woche, Drag & Drop, Termine entfernen/verschieben – auch bei YouTube geplante
  Videos; vom User getestet), Tonauswertung + Lacherkennung, OBS-Mehrspur, Long-Form mit Stimmklon
  (ElevenLabs), Retention-Features (Jump-Cuts in Stille, Socials, Fortschrittsbalken; Einstieg vorneweg nur noch
  auf Wunsch), YouTube-Download (nur mit Rechte-Bestätigung), **Referenz-Board** (Ordner pro
  Creator/Thema als Markdown), **Stil-Baukasten** (pro Aspekt, Shorts/Long getrennt, Playbook + Stil im
  Prompt, Stil pro Job umschaltbar), **Schnitt/Tempo im Renderer** (Jump-Cut-Stärke, Punch-in-Zooms),
  **Masken-Editor** (eigene Hochformat-Layouts pro
  Szene statt Presets; vom User angesehen, „gefällt richtig gut“), **B-Roll-Einblendungen** im Clip-Studio
  (manuell + „KI: Stellen finden“ + **YouTube-Suche mit Abschnitts-Download**; noch nicht vom User getestet), Untertitel-Vorlagen **„Bunt“/„Clean“**, Hooks standardmäßig aus (pro Clip selbst wählen), Motion Graphics und Storyboard **entfernt** (gefielen nicht), Clip-Suche bei
  langen Videos abschnittsweise + Zeitleiste der Clip-Lage. YouTube verbunden mit Testkanal „Vince“
  (erweiterte Berechtigung); TikTok noch nicht verbunden; Instagram/Facebook eingebaut, noch nicht mit echtem Konto getestet.
- **Nächste Schritte:**
  - **KI-Stimme:** nur noch ElevenLabs (noch nicht mit echtem Schlüssel getestet). Chatterbox am 2026-12-24 entfernt, klang dem User viel zu künstlich.
  - **Long-Form-Ausbau** ([[decisions/2026-12-24-longform-bildregie]]): Phase 1 (Bildregie) gebaut, vom User testen lassen. Es gibt noch
    keine Gameplay-Aufnahmen und kein eingesprochenes Skript. Phase 2 (Grafiken) eingebaut: Look der ersten
    zwei Vorlagen gefiel dem User „für den Anfang“, die vier weiteren noch nicht gesehen. Phase 3 (Long-Form-Studio) gebaut,
    nur mit Testbildern geprüft, vom User testen lassen. Danach Phase 4 Autopilot.
  - Installer: Rückmeldung von Kilodawe einholen; offen sind Signatur und automatische Updates (`docs/INSTALLER.md`).
  - Analyse: echten Kanal verbinden (vorher „YouTube Analytics API“ aktivieren), Zahlen gegen YouTube Studio prüfen; danach Instagram/TikTok.
  - Clip-Studio mit Live-Vorschau vom User testen lassen (Feedback zu Schritten, Vorschau-Treue, fehlenden Werkzeugen);
    Ideen: Abweichungen Vorschau/Render bei Socials-Icons und Kippen der Bunt-Wörter, Überblendung Einstieg live.
  - Test-Jobs archivieren/ausblenden (Pokémon/obs/podcast-Tests stehen noch unter „Videos“).
  - Masken-Editor vom User testen lassen: echte Maske fürs Trophy-Hour-Overlay bauen, Job damit anlegen.
    Ideen danach: Maske pro Job umschalten (wie Stil), abgerundete Ecken/Rahmen, Gesichtsverfolgung pro Ausschnitt.
  - B-Roll Stufe 3 vom User testen lassen (Storyboard → Einblendung → „Auf YouTube suchen“). Ideen danach: KI schlägt
    die passende Stelle im gefundenen Video vor (Kapitel/Transkript), mehrere Treffer vergleichen.
  - Später: B-Roll auch für Long-Form.
  - Neuen Untertitel-Look „Bunt“, Socials und Korrektur vom User im echten Job prüfen lassen (Job „Trophy Hunter am
    LIMIT“: im Clip-Studio, Tab „Untertitel“ → „KI prüfen“, dann neu rendern).
  - Idee: bestätigte Korrekturen (Spielnamen) als Wörterbuch an Whisper geben (initial_prompt/hotwords).
  - User liefert weitere Short-Referenzen (Stil ist ihm noch „zu basic“) → Ordner im Board, Stil im
    Baukasten bauen, „KI-Vorschlag“ und „Stil analysieren“ echt testen (bisher ohne KI-Aufruf geprüft).
  - Referenzen mit sichtbarer Animation sammeln (Zeitstempel + Bildschirmaufnahme/dichte Bildfolgen), dann
    Motion Graphics neu angehen – danach Schnitt/Tempo + Storyboard
    auch für Long-Form.
  - Schnitt/Tempo-Werte nach Feedback als Startwerte für den Shorts-Stil setzen.
  - Erster echter Job mit Kilodawe-Material (z. B. „Trophy Hour“) über den Storyboard-Ablauf → Shorts mit
    Twitch-CTA, Ergebnis gegen [[content/playbooks/shorts]] prüfen. (Pokémon-Jobs = nur Technik-Tests.)
  - Instagram/Facebook verbinden (Meta-App anlegen, `docs/EINRICHTUNG.md`), ersten echten Post gemeinsam prüfen.
  - TikTok verbinden; Socials eintragen und in echtem Job prüfen.
  - Trophy-Job (87 min) mit der neuen abschnittsweisen Suche neu vorschlagen lassen (User: „später“; vorher
    Freigaben zurücknehmen) und echten KI-Lauf prüfen.
  - Caption vom User testen lassen: Position bei „Facecam oben“ (liegt je nach Textlänge über dem Gesicht), Standard-Look, Ton der KI-Ideen.
  - Hooks (gesprochener Einstieg): User noch unschlüssig, was zum Format passt – Erfahrungen mit der eigenen Auswahl sammeln; alte
    Bait-Hook-Regeln in `highlights.py` ggf. entfernen (Playbook als einzige Wahrheit).
  - Idee: Statistik-Rückkanal (Plattform-Analytics → `content/pieces/` → Learnings).
- **Technik:** siehe `README.md`.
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
- [[decisions/2026-12-19-app-struktur-studio|App-Struktur nach Arbeitsablauf + Clip-Studio]]
- [[decisions/2026-12-19-clip-studio-live|Import nur Stellen, Clip-Studio mit Live-Vorschau]]
- [[decisions/2026-12-24-longform-bildregie|Long-Form: Bildregie, HyperFrames für Grafiken]]
- [[decisions/2026-12-23-caption-ersetzt-hook-text|Caption im Bild ersetzt den Hook-Text]]

## Timeline
Älteres (bis 2026-12-19): [[projects/cadence-app-archiv]] – nur bei Bedarf lesen.

- 2026-12-23 | Schritt „Caption & Titel“ im Clip-Studio: Caption ab dem ersten Bild (Looks „Farbige Wörter“ und „Weißer Kasten“, Farben/Größe/Position/Dauer, pro Video oder Clip), Titel dort änderbar, KI-Ideen für beides; ersetzt den Hook-Text. Referenz „Shorts – Captions“ angelegt. An einer Kopie des Trophy-Jobs gerendert und mit der Vorschau verglichen. Fehler behoben: Titel- oder Statusänderungen markierten gerenderte Clips fälschlich als „geändert“.
- 2026-12-23 | Kontext sparen: Learnings nach Themen geteilt, Timeline archiviert, Lese-Regel im Skill.
- 2026-12-23 | Nach User-Test der Captions: Dauer per Griff am Caption-Balken in der Zeitleiste einstellbar (ganz rechts = ganzer Clip).
- 2026-12-23 | Untertitel von Hand korrigieren: in der Live-Vorschau auf die eingeblendete Zeile klicken und dort ändern/löschen (Wortliste in der Seitenleiste war dem User zu fummelig).
- 2026-12-23 | Elemente direkt in der Vorschau ziehen: Masken-Ebenen (Schritt „Layout“), Untertitel und Caption (Höhe + Größe an den Ecken); Regler für Größe/Position entfernt.
- 2026-12-23 | Instagram und Facebook als Upload-Plattformen (gemeinsamer Meta-Login, Einplanen, Kalender, automatisch verteilen); gegen nachgebauten Meta-Server getestet, kein echter Post.
- 2026-12-23 | Dauer der Socials am Ende in der Zeitleiste ziehen (grüner Balken; über die letzten Sekunden oder als Abspann).
- 2026-12-23 | Facebook bei den Socials am Ende ergänzt (Icon, Feld in den Shorts-Standards).
- 2026-12-23 | Schritt „Layout“ ist jetzt der Masken-Editor: Quelle und Short nebeneinander, sofort sichtbar, speichert selbst, Layout als Vorlage sichern; geänderte Vorlagen werden im Studio übernommen (vorher musste man die Maske ab- und wieder anwählen).
- 2026-12-23 | Eine Beschreibung für alle Videos (Links zu Socials usw.), einzelne Clips können abweichen.
- 2026-12-23 | Menü „Analyse“: lernt aus den eigenen YouTube-Shorts (Zahlen täglich, Vergleich, KI-Vorschläge, Regeln mit Erfolgskontrolle), mit simuliertem Kanal getestet ([[decisions/2026-12-23-analyse-selbstlernend]]).
- 2026-12-23 | Windows-Installer (.msi) für Kilodawe, Version 0.1.0 als GitHub-Release ([[decisions/2026-12-23-windows-installer]]).
- 2026-12-24 | Long-Form Phase 1: Szenenplan per KI, Material pro Szene, Probeschnitt ohne Stimme, Musik, Zooms, Rückfragen statt erfundener Erlebnisse. Mit Testbildern geprüft; echte KI-Stimme und echtes Gameplay noch nicht.
- 2026-12-24 | Long-Form Phase 2: sechs Grafik-Vorlagen über HyperFrames, KI-Vorschläge im Szenenplan, Editor mit Live-Vorschau, Kapitelkarten. Mit Testbildern gerendert.
- 2026-12-24 | Chatterbox samt Aussprache-Wörterbuch und Selbstkontrolle entfernt (Wunsch des Users), KI-Stimme nur noch über ElevenLabs.
- 2026-12-24 | Long-Form Phase 3: Studio mit Live-Vorschau, Zeitachse und Szenen-Werkzeugen; Rendern in Teilen (nur Geändertes neu). Behoben: alte Transkripte wurden bei neuer Aufnahme/Stimme weiterverwendet.
- 2026-12-24 | Clip-Studio: eigene Bilder hochladen und einblenden, Socials um Spotify und Apple Podcasts erweitert, Ähms/Füllwörter/doppelte Wörter herausschneiden (`fuellwoerter.py`). An einer Kopie des Trophy-Jobs gerendert und mit der Vorschau verglichen; noch nicht vom User getestet.
- 2026-12-24 | Version 0.2.0. Installer wird jetzt per GitHub Actions auf Windows gebaut und geprüft (`docs/INSTALLER.md`).
- 2026-12-24 | Long-Form: „KI wählt alles aus“ (Suche, Auswahl, Laden, Rendern in einem Klick), Version 0.3.0. An einer Kopie des Wukong-Projekts komplett durchgelaufen (41 Szenen, gut 9 min).
- 2026-12-24 | Long-Form Phase 4, erster Teil: Stimmwahl (selbst/ElevenLabs), Selbstkontrolle der KI, Feedback-Schleife zu Skript und Vorschau vor dem Rendern. Mit echter KI an der Wukong-Kopie geprüft; ElevenLabs nur nachgestellt (Abo fehlt noch).
- 2026-12-24 | Long-Form: KI sucht kurze Musikstücke auf YouTube je Stelle (Wunsch des Users trotz Content-ID-Hinweis), freigegebene bevorzugt, Quellen in der Beschreibung. Erster Entwurf rief zu viele Videoseiten ab, YouTube sperrte zeitweise; seitdem nur noch die gewählten Stücke.
- 2026-12-24 | Untertitel-Animationen weicher: stetige Federkurve je Wort, feste Wortplätze, Ausblenden vor Pausen; Shorts mit 60 fps, wenn die Quelle es hergibt.
- 2026-12-24 | Clip-Studio-Vorschau: schwarze Bilder an Schnitten behoben (Firefox zeichnet nichts, solange ein Video sucht). Drei Video-Elemente, letztes Bild bleibt stehen. Vorschau immer auch in Firefox testen, der User nutzt ihn.
- 2026-12-24 | Vorschau-Zittern in Firefox behoben: video.currentTime läuft dort nur in groben Schritten, nicht als „neues Bild“-Signal verwenden. Untertitel laufen mit geglätteter Uhr. Bei Änderungen an der Vorschau Schwarz UND Gleichlauf messen.
- 2026-12-24 | Eigentliche Ursache für Schwarz in der Vorschau: Firefox liefert für `hidden`-Videos nach dem Start keine Bilder. Quellvideos deshalb als `.lp-src` (2 px, durchsichtig) statt `hidden`.
- 2026-12-24 | Vorschau stockt an Schnitten nicht mehr: das nächste Stück läuft bis zu 0,5 s vorher stumm mit und wird übers Tempo genau auf den Schnitt gesteuert (`PRE` in `LivePreview.jsx`). Längster Stillstand am Schnitt in Firefox 50 ms statt vorher bis 283 ms.
- 2026-12-25 | 0.6.0: nur Shorts; Untertitel: „20%“/„20.000“ vollständig, Bindestrich am vorderen Wort (`merge_fragments`, gleich in `LivePreview.jsx`).
- 2026-12-25 | Entscheidung des Users: vorerst nur Shorts produzieren. Long-Form in der Oberfläche ausgeblendet, nicht gelöscht (`web/src/umfang.js`). Ebenso die Seiten „Stile“ und „Referenzen“ („das brauchen wir nicht“).
- 2026-12-25 | Clip-Studio: neue Zeitleiste (`web/src/components/Timeline.jsx`, Rechenteil `web/src/timeline.js`, muss zu `broll.lanes/timeline` passen). Spuren für Caption, Socials, Untertitel, Bild & Footage in Ebenen, Video; frei verschiebbar, einrasten, Zoom, Rückgängig. Neue Felder: `broll.spur` (Ebene), `broll.vorab` (Beginn im Einstieg), `look.caption.start`, `opts.socials_start`. Verschieben gilt immer nur für den Clip.
- 2026-12-25 | Socials erschienen nicht, weil keine Kanalnamen gespeichert waren: Zeitleiste und „Feinschliff“ sagen das jetzt deutlich, Namen lassen sich direkt im Clip-Studio eintragen. Jede Spur der Zeitleiste hat eine eigene Farbe.
- 2026-12-25 | Twitch-Import: Streams eines Kanals auflisten, VOD laden, Clip-Suche startet von selbst (`twitch.py`, `TwitchImport.jsx`). Alle 8 geprüften Kilodawe-VODs sind nur für Abonnenten, deshalb Anmeldung per Token. Mit öffentlichem VOD komplett getestet; Abo-VOD mit echter Anmeldung noch offen. Ideen danach: Chat-Spitzen und Zuschauer-Clips auswerten, automatischer Import.
- 2026-12-25 | Updates aus der App (Einstellungen → Updates, Hinweis in der Seitenleiste). Server-Teil gegen nachgebautes GitHub getestet, Startprogramm und Installer-Lauf unter Windows noch offen (Test dafür steckt im Installer-Workflow).
- 2026-12-25 | GitHub-Repo auf Wunsch des Users öffentlich geschaltet (Updates gehen dadurch ohne Schlüssel). Achtung: Kanal-Profil, Notizen und alles, was committet wird, ist öffentlich.
- 2026-12-25 | ChatGPT-Abo als Alternative zu Claude (Einstellungen → KI, über Codex, `llm.ask_codex`); die Einstellung gilt für alle KI-Aufgaben. Mit echtem Codex 0.180 gegen nachgebauten Server getestet; echte Anmeldung, Qualität der Clip-Auswahl und Einrichtung unter Windows noch offen.
- 2026-12-25 | Vorschau hing in Firefox bei mehreren offenen Tabs: Firefox hält Videoabrufe offen und erlaubt nur 6 Verbindungen. Videos gehen jetzt in 256-KB-Stücken raus (`MediaInPieces` in `api.py`; mit 4 MB hing es weiter).
- 2026-12-25 | Installer ohne NVIDIA-Bibliotheken: `gpu.py` lädt sie bei Bedarf nach (Übersicht, Einstellungen → Grafikkarte), ffmpeg „essentials“ statt „full“.
- 2026-12-25 | Clip-Suche nach Mindestwertung statt Anzahl (Wunsch des Users: keine erzwungenen Clips). Feste Skala; an der Trophy-Hour-Folge zweimal geprüft: 20 Kandidaten von 35 bis 74, beide Male dieselben zwei über 70, der Rest höchstens 64. Deshalb Standard 70 statt 75.
- 2026-12-25 | Einführung beim ersten Start, „Erste Schritte“ auf der Übersicht, Hinweis im Clip-Studio.
- 2026-12-25 | Schnell-Patches für 0.5.1: Code-Änderungen ohne Installer in Sekunden beim Kollegen testen (Testkanal, `docs/INSTALLER.md`).
- 2026-12-25 | Gemalte KI-Bilder und Emoji-Sticker als Einblendung ausprobiert und verworfen (passten nicht): nur Zahlen, Kommentare und Zooms.
- 2026-12-25 | Einblendungen neu: große, hochzählende Zahlen und Kommentare mit Animation, im Takt von rund 3 s, höchstens 4 s ohne Ereignis.
- 2026-12-25 | Zooms vergrößern nur noch die Facecam statt des ganzen Shorts, sofern das Layout eine hat.
- 2026-12-25 | Fehler behoben: Die Überblendung nach dem Einstieg verschluckte bis zu 0,35 s Ton am Clipanfang (Vorschau und Render). Einstieg jetzt in der Schnitt-Lupe einstellbar.
- 2026-12-25 | Schnitt-Lupe: jeden Schnitt bildgenau nachstellen, aufheben oder selbst setzen (`handschnitt.py`, `SchnittLupe.jsx`).
- 2026-12-25 | KI-Feinschnitt für Shorts samt Endkontrolle nach dem Rendern (`feinschnitt.py`, `KiFeinschnitt.jsx`), mit Claude und ChatGPT an drei Podcast-Clips getestet. Soundeffekte auf Wunsch des Users vorerst weggelassen. Offen: Bilder schon bei der Clip-Suche nutzen.
- 2026-12-25 | ChatGPT-Abo mit echter Anmeldung getestet (Linux): Clip-Suche, Caption/Titel, B-Roll, Untertitel, Skript, Bilder, Rendern. Bewertet großzügiger als Claude (Trophy-Hour-Folge: 5 statt 2 Clips ab 70). OpenAI API auf Wunsch des Users entfernt, es zählt nur das Abo.
- 2026-12-25 | Version 0.5.0: Twitch-Import, Updates aus der App, ChatGPT-Abo, Socials-Hinweis, farbige Zeitleiste.
- 2026-12-25 | Live-Log in der App; „Von diesem PC“ entfernt, nur noch Hochladen (Wunsch des Users). Codex-Installation scheiterte in der Windows-VM an `OSArchitecture` in PowerShell 5.1, umgangen in `llm.CODEX_WIN`. Danach scheiterten die Verknüpfungen des Installers (vermutlich Redirection Guard), Cadence nutzt Codex deshalb direkt aus `~/.codex/packages/standalone/releases` (`config._codex_releases`). Installation und Anmeldung in der VM vom User bestätigt.
- 2026-12-25 | Erste echte Schnell-Patches über GitHub (Testversionen 1 bis 3 für 0.6.0), Einspielen in der VM klappt. Live-Log mit Schalter „Details“. 0.6.1 steht im Code, ist aber nicht als Release veröffentlicht.
- 2026-12-25 | Clip-Studio und Shorts-Seiten entrümpelt (User: „wird man richtig erschlagen“): sechs Bereiche ohne Nummern statt sieben Schritte, eine Hauptaktion oben rechts, keine Fußleiste. Zuschnitt, Texte und Zooms liegen in der Zeitleiste; Karten zeigen auch ungerendert das Hochformat. Leitlinie: jede Funktion nur an einer Stelle, Erklärtexte in Tooltips.
- 2026-12-26 | Auto-Modus (User: „das fertige Short hinten raus purzelt“), Zooms mit weicher Bewegung und langsamem Heranfahren, Caption für neue Videos immer als weißer Kasten (TikTok). Bild-Rahmen, „Einpassen“, „Rand abschneiden“, „Gameplay vorschlagen“ statt „Stellen finden“.
- 2026-12-26 | Lach-Erkennung von rund 150 auf 7 s verkürzt (73-Minuten-Video, gleiche Ergebnisse): transformers rechnet die Mel-Bänder ohne torchaudio in einer Python-Schleife, `audio_events.features` macht das auf der GPU. Vier statt drei KI-Abschnitte gleichzeitig.
- 2026-12-26 | Video-Vorschau beim Ablegen (`VideoPreview.jsx`), neuer Kopf der Video-Seite mit Schritten (`JobHero.jsx`, Feld `lauf` im Job), Farben im Log (`LogText.jsx`). „Clips dazunehmen“ startet bei Videos im Auto-Modus die Fertigstellung. Caption im Start-Look 5 s.
- 2026-12-26 | Auto-Modus fragt vor dem Schneiden, welche Stellen Shorts werden (Wunsch des Users, abschaltbar). Mehrere Videos auf einmal importieren; Schneiden und Rendern überholt in der Warteschlange die Suche. Log-Schalter heißt „Show Debug Logs“.
- 2026-12-26 | KI-Einblendungen stark reduziert (User: „manchmal schon echt cringe“): keine Kommentare mehr, zweite KI-Prüfung, neues Design als dunkle Karte statt Schwarz-Gelb. An fünf Clips blieben 2 statt 29 Texte. Fortschritt zeigt alle Teilschritte mit Dauer (`jobs._teil`, `JobHero.jsx`). „Neu erstellen“ ohne ausklappbare Einstellungen.
- 2026-12-26 | Beschreibung je Plattform mit wählbaren Kanal-Links (`texte.py`, Auswahl nur in den Einstellungen; die feste „Beschreibung für alle Videos“ ist raus, die KI schreibt je Short eine), TikTok bekommt jetzt auch die Beschreibung. Plattform-Auswahl wird gemerkt. Shorts direkt herunterladen (einzeln oder ZIP). YouTube-ID hängt nicht mehr am Videotitel. Spotify nicht eingebaut: keine Schnittstelle zum Hochladen von Clips gefunden.
- 2026-12-26 | Testversion 5 im Testkanal (Basis 0.6.0): Freigabe vor dem Schneiden, mehrere Videos, neue Einblendungen, Teilschritte, Texte je Plattform, Downloads.
