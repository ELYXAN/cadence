# Learnings

Der **Verbesserungsmotor**: Was aus Korrekturen und Zusammenarbeit gelernt wurde – und was sich dadurch
im System geändert hat. Wird vor allem über `skills/retro/SKILL.md` gepflegt. Nur anhängen.

Format: `- JJJJ-MM-TT | Was gelernt | Warum | Was im System geändert`

- 2026-12-18 | ffmpeg 9.1 hängt bei loudnorm/alimiter mit Video | reproduzierbar | Ton wird in numpy gepegelt, Bild/Ton getrennt gerendert, ffmpeg immer mit `-nostdin` (render.py, README)
- 2026-12-18 | ASS-Untertitel-Filter braucht relativen Dateinamen + cwd im Arbeitsordner | Windows-Pfade brechen den Filter | render.py
- 2026-12-18 | Chatterbox-Stimme: Atempausen, falsche Aussprache, Störgeräusche | User-Feedback „klingt künstlich“ | Textnormalisierung, Aussprache-Wörterbuch, Selbstkontrolle mit Wiederholungen, Zuschnitt auf Wörter (voices.py, textnorm.py, [[content/playbooks/longform]])
- 2026-12-18 | Whisper-Wortzeiten sind für Jump-Cuts zu ungenau – in „Lücken“ wird teils gesprochen | Wörter wurden abgeschnitten | Schnitte nur in gemessener Stille (−18 dB unter p90, Spielsound läuft mit) (render.py, [[content/playbooks/shorts]])
- 2026-12-18 | Glow-Ebene, die pro Wort an/aus geht, wirkt im Player wie Flackern | User sah „Lichtblitze“ | Glow entfernt; Regel „keine blinkenden Effektebenen“ im Shorts-Playbook
- 2026-12-18 | Hook muss bei unbekanntem Kanal kontrovers baiten, kein harter Schnitt danach | User-Feedback | Bait-Hook-Prompt + xfade (highlights.py, render.py), [[decisions/2026-12-18-bait-hook]]
- 2026-12-18 | Untertitel sollen sichtbar reinspringen | Aufmerksamkeitsspanne | Animation „jump“ als Standard (subtitles.py)
- 2026-12-18 | drawbox mit Zeitausdruck `t` scheitert in ffmpeg 9.1 | „out of range“ | Fortschrittsbalken als overlay mit eval=frame
- 2026-12-18 | Der User testet die App parallel | Neustart würde laufende Jobs killen | vor Server-Neustart `/api/jobs` und `/api/projects` prüfen ([[skills/cadence-entwickeln/SKILL]])
- 2026-12-19 | Google-OAuth im Test-Modus blockt nicht eingetragene Konten (403 access_denied) und leitet nicht zurück | YouTube-Verbinden scheiterte | Fehlermeldung + Hinweis in App, Abschnitt in docs/EINRICHTUNG.md
- 2026-12-19 | lucide-react enthält keine Markenlogos (z. B. Youtube) | Build brach ab | neutrale Icons verwenden
- 2026-12-19 | Kontext lag im Claude-Memory statt im Projekt | neue Chats/andere Agenten hatten ihn nicht | Content OS eingerichtet, Memory nur noch Verweis ([[decisions/2026-12-19-content-os-integrieren]])
- 2026-12-19 | Antworten kurz, scanbar, Essenz zuerst; Rückfragen erwünscht | Wunsch des Users | SOUL.md „Antworten“
- 2026-12-19 | Pokémon-Material war nur Test, echter Content ist Trophy Hunting (Kilodawe) | Korrektur des Users | kanal.md, USER.md, Prompt-Beispiele, Wörterbuch, Long-Form-Platzhalter
- 2026-12-19 | Ohne Backup wäre bei Datenverlust alles weg | Wunsch des Users | privates GitHub-Repo; Retro committet und pusht automatisch (skills/retro)
- 2026-12-19 | Paketordner umbenannt, aber `uvicorn.run("contentfabrik.api:app")`, Starter und launch.json nicht | Server startete nicht | uvicorn-Pfad nutzt `__package__`; Preview-Konfig „cadence-web“; danach Umbenennung überall abgeschlossen – bei Umbenennungen immer auch Strings (uvicorn, Starter, launch.json, Doku) per grep prüfen
- 2026-12-19 | UI-Stil: clean, neutral-dunkel, kaum Farbe (shadcn) statt Verläufe/Glows | Wunsch des Users mit Referenzen | styles.css neu, [[decisions/2026-12-19-ui-dark-shadcn]]
- 2026-12-19 | UI-Tests mit Posts dürfen nie echte Termine anlegen – YouTube lädt beim Einplanen sofort hoch | Konto ist verbunden | Kalender mit im Browser abgefangenem fetch (Beispiel-Posts) getestet; Regel in [[skills/cadence-entwickeln/SKILL]]
- 2026-12-19 | YouTube-Posts werden beim Einplanen sofort hochgeladen – „Termin entfernen“ ging für sie gar nicht (Scope nur youtube.upload) | User fand kein Löschen | Scope youtube.force-ssl, `youtube.set_publish_at`, Zurücknehmen = Video bleibt privat (nie löschen); Token wird mit seinen eigenen Scopes geladen
- 2026-12-19 | Native Datums-/Zeit-Picker des Browsers lassen sich nicht stylen und brechen den shadcn-Look | User-Feedback mit Screenshot | eigene `DatePicker`/`TimePicker`/`DateTimePicker` (web/src/components/Pickers.jsx); keine `input type=date/time/datetime-local` mehr verwenden
- 2026-12-19 | Wenn App und Agenten dieselben Markdown-Dateien schreiben, darf die App nichts verlieren, was sie nicht versteht | Gefahr beim Referenz-Board | Parser behält unbekannte Abschnitte und Baustein-Zeilen, Platzhalter `_offen_` zählen als leer (references.py)
- 2026-12-19 | Sammel-Features nach dem echten Arbeitsablauf schneiden: der User sammelt pro Creator, nicht pro Video | „ein Eintrag pro Video“ war doppelte Arbeit | Referenzen = Ordner mit vielen Links/Bildern, Metadaten einmal pro Ordner ([[decisions/2026-12-19-referenz-board]])
- 2026-12-19 | Ein „Standard“-Verweis, der erst beim Rendern aufgelöst wird, ändert alte Jobs still | Frage des Users zur Stil-Kopplung | Stil wird beim Anlegen festgeschrieben (`styles.fix_choice`), in Job/Projekt sichtbar und umschaltbar
- 2026-12-19 | Jobs speichern absolute Videopfade – nach Umbenennen des Projektordners fand „Neu rendern“ die Datei nicht | beim Test-Rendern bemerkt | `config.relocate` sucht fehlende Dateien unterhalb des aktuellen data/ (jobs._read_meta)
- 2026-12-19 | Zoom-Wechsel nur im Bild, nie den Ton in Stücke teilen | Audio-Fades an Nicht-Schnitten würden Knackser erzeugen | zoom_plan teilt nur die Videosegmente (render.py)
- 2026-12-19 | Erst günstig zeigen, dann teuer rendern | Wunsch des Users nach Storyboard vor dem Schnitt | storyboard.py: gleiche Schnittlogik wie render, nur Einzelbilder; Einzelbilder per Sprung (0,3 s) statt Durchlauf über den Clip (60 s → 6 s)
- 2026-12-19 | Bei fremden Video-Referenzen sieht die KI ohne Screenshots/Notizen nichts | Ordner „Shorts“ hatte nur Links | Shorts im Browser-Fenster angesehen, Standbilder + Beschreibung pro Video in die Ordner; nach Aspekt getrennte Ordner
- 2026-12-19 | Automatische Hooks passen nicht sicher zum Format – User will selbst entscheiden | „Hooks erstmal weg“ | Teaser/Hook-Banner standardmäßig aus, Auswahl pro Clip im Storyboard (Playbook angepasst)
- 2026-12-19 | Ein von der Vorschau gestarteter Server kann als Waise weiterlaufen und alten Code ausliefern | preview_start meldete „reused“ | vor dem Testen prüfen, wem Port 8000 gehört (Kommandozeile); eigene Waisen beenden
- 2026-12-19 | KI-Effekte über wörtliche Textstellen statt Zeitangaben verankern | KI-Zeitangaben sind ungenau, Text lässt sich in den Wortzeiten finden | motion.find_phrase (≥70 % Treffer); Felder „wörtlich aus dem Transkript“ im Schema
- 2026-12-19 | Motion Graphics v1 nach Standbildern gebaut – gefiel nicht, ohne war besser | Standbilder zeigen keine Animation/Timing; Effekte wirkten aufgesetzt | standardmäßig aus; vor neuen Effekten Referenzen mit Bewegung (dichte Bildfolgen/Video-Ausschnitte) und Zeitstempel der gemochten Stellen holen
- 2026-12-19 | Ein KI-Aufruf über 87 min Transkript liest nicht alles gleich gründlich (Clips nur aus der ersten Hälfte) | Frage des Users zur Analyse | ab 30 min abschnittsweise Suche + Schlussrunde (highlights._search_long), Zeitleiste der Clip-Lage im Job
- 2026-12-19 | Bilder lassen sich im filter_complex per `movie='C\:/pfad/bild.png'` laden (Doppelpunkt maskiert, Hochkommas, Leerzeichen ok); ein Standbild ohne `loop` reicht, overlay wiederholt das letzte Bild | Masken mit Logos/Hintergrundbild | reframe._filter_path, kein Kopieren in den Arbeitsordner nötig
- 2026-12-19 | Statische Overlays (Logos) gehören in die Endmontage, nicht ins Grundbild | Punch-in-Zooms würden sie mitvergrößern | render.py legt Masken-Bilder nach den Zooms und vor den Untertiteln darüber
- 2026-12-19 | Port 8000 gehörte einem fremden Server (User/anderer Chat) | nicht abschießen | Test-Server „cadence-web-test“ auf Port 8001 in launch.json ([[skills/cadence-entwickeln/SKILL]])
- 2026-12-19 | `movie=…:sp=X:loop=0` springt beim Schleifen an den Startpunkt X zurück, nicht an den Dateianfang; Endlos-Quelle braucht `shortest=1` beim overlay | Gameplay-Hintergrund | Startpunkt so wählen, dass bis zum Ende genug Material bleibt, setpts=N/FRAME_RATE/TB (Funktion später wieder ausgebaut)
- 2026-12-19 | Inhalt gehört nicht in die Vorlage: Gameplay hängt am Video, nicht an der Maske | User-Feedback zum Gameplay-Hintergrund | Hintergrund-Option ausgebaut, B-Roll pro Clip im Storyboard; Masken bleiben reine Layouts
- 2026-12-19 | Einblendungen an Quellzeit (Textstelle) verankern und erst beim Rendern auf die Short-Zeit umrechnen | Jump-Cuts verschieben die Short-Zeitachse | broll.out_time über die Stückliste (pmap) des Renderers
- 2026-12-19 | libass bezieht die Schriftgröße auf usWinAscent+usWinDescent, nicht aufs Em | Wortbreiten waren 1,5× zu groß, Abstände zu weit | subtitles.text_width rechnet mit diesen Metriken
- 2026-12-19 | libass malt auf transparentem RGBA keinen Alphakanal | Banner-PNG war leer | zweite Maske in Weiß rendern und per alphamerge zusammenführen
- 2026-12-19 | User mag keine farbigen Kästen/Balken hinter Text; aktives Wort soll bunt aufploppen | Feedback mit Animations-Beschreibung | Stil „Bunt“ als Standard, Kästen überall entfernt, Playbook „Untertitel“/„Ende“
- 2026-12-19 | Ein Test-Asset (rotes Banner) in einer Beispielmaske landet beim User im echten Job | User hielt es für die Socials | Beispiel-Inhalte gleich im gewünschten Look bauen oder klar als Platzhalter kennzeichnen
- 2026-12-19 | Whisper verhört sich bei Wörtern und Spielnamen („Chisera“, „Bollexpit“) | Untertitel falsch | KI-Korrektur im Satzzusammenhang nach der Clip-Suche, Original bleibt erhalten (korrektur.py)
- 2026-12-19 | Die App beendet einen per Vorschau gestarteten Server, wenn der Chat-Zug endet | Cadence war plötzlich offline | dem User sagen, dass er Cadence über „Cadence starten.cmd“ startet; Vorschau-Server nur zum Prüfen
- 2026-12-19 | Eingaben auf „Neues Video“ gingen beim Seitenwechsel verloren | User musste den Link neu einfügen | sessionStorage (web/src/persist.js), gelöscht beim Anlegen des Jobs
