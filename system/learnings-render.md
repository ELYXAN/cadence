# Learnings: Render & KI

ffmpeg, Untertitel (libass), Ton, Stimme, Transkript, KI-Aufrufe. Übersicht und Format: [[system/learnings]]. Nur anhängen.

- 2026-12-18 | ffmpeg 9.1 hängt bei loudnorm/alimiter mit Video | reproduzierbar | Ton wird in numpy gepegelt, Bild/Ton getrennt gerendert, ffmpeg immer mit `-nostdin` (render.py, README)
- 2026-12-18 | ASS-Untertitel-Filter braucht relativen Dateinamen + cwd im Arbeitsordner | Windows-Pfade brechen den Filter | render.py
- 2026-12-18 | Chatterbox-Stimme: Atempausen, falsche Aussprache, Störgeräusche | User-Feedback „klingt künstlich“ | Textnormalisierung, Aussprache-Wörterbuch, Selbstkontrolle mit Wiederholungen, Zuschnitt auf Wörter (voices.py, textnorm.py, [[content/playbooks/longform]])
- 2026-12-18 | Whisper-Wortzeiten sind für Jump-Cuts zu ungenau – in „Lücken“ wird teils gesprochen | Wörter wurden abgeschnitten | Schnitte nur in gemessener Stille (−18 dB unter p90, Spielsound läuft mit) (render.py, [[content/playbooks/shorts]])
- 2026-12-18 | Glow-Ebene, die pro Wort an/aus geht, wirkt im Player wie Flackern | User sah „Lichtblitze“ | Glow entfernt; Regel „keine blinkenden Effektebenen“ im Shorts-Playbook
- 2026-12-18 | Untertitel sollen sichtbar reinspringen | Aufmerksamkeitsspanne | Animation „jump“ als Standard (subtitles.py)
- 2026-12-18 | drawbox mit Zeitausdruck `t` scheitert in ffmpeg 9.1 | „out of range“ | Fortschrittsbalken als overlay mit eval=frame
- 2026-12-19 | Jobs speichern absolute Videopfade – nach Umbenennen des Projektordners fand „Neu rendern“ die Datei nicht | beim Test-Rendern bemerkt | `config.relocate` sucht fehlende Dateien unterhalb des aktuellen data/ (jobs._read_meta)
- 2026-12-19 | Zoom-Wechsel nur im Bild, nie den Ton in Stücke teilen | Audio-Fades an Nicht-Schnitten würden Knackser erzeugen | zoom_plan teilt nur die Videosegmente (render.py)
- 2026-12-19 | KI-Effekte über wörtliche Textstellen statt Zeitangaben verankern | KI-Zeitangaben sind ungenau, Text lässt sich in den Wortzeiten finden | motion.find_phrase (≥70 % Treffer); Felder „wörtlich aus dem Transkript“ im Schema
- 2026-12-19 | Ein KI-Aufruf über 87 min Transkript liest nicht alles gleich gründlich (Clips nur aus der ersten Hälfte) | Frage des Users zur Analyse | ab 30 min abschnittsweise Suche + Schlussrunde (highlights._search_long), Zeitleiste der Clip-Lage im Job
- 2026-12-19 | Bilder lassen sich im filter_complex per `movie='C\:/pfad/bild.png'` laden (Doppelpunkt maskiert, Hochkommas, Leerzeichen ok); ein Standbild ohne `loop` reicht, overlay wiederholt das letzte Bild | Masken mit Logos/Hintergrundbild | reframe._filter_path, kein Kopieren in den Arbeitsordner nötig
- 2026-12-19 | Statische Overlays (Logos) gehören in die Endmontage, nicht ins Grundbild | Punch-in-Zooms würden sie mitvergrößern | render.py legt Masken-Bilder nach den Zooms und vor den Untertiteln darüber
- 2026-12-19 | `movie=…:sp=X:loop=0` springt beim Schleifen an den Startpunkt X zurück, nicht an den Dateianfang; Endlos-Quelle braucht `shortest=1` beim overlay | Gameplay-Hintergrund | Startpunkt so wählen, dass bis zum Ende genug Material bleibt, setpts=N/FRAME_RATE/TB (Funktion später wieder ausgebaut)
- 2026-12-19 | Einblendungen an Quellzeit (Textstelle) verankern und erst beim Rendern auf die Short-Zeit umrechnen | Jump-Cuts verschieben die Short-Zeitachse | broll.out_time über die Stückliste (pmap) des Renderers
- 2026-12-19 | libass bezieht die Schriftgröße auf usWinAscent+usWinDescent, nicht aufs Em | Wortbreiten waren 1,5× zu groß, Abstände zu weit | subtitles.text_width rechnet mit diesen Metriken
- 2026-12-19 | libass malt auf transparentem RGBA keinen Alphakanal | Banner-PNG war leer | zweite Maske in Weiß rendern und per alphamerge zusammenführen
- 2026-12-19 | Whisper verhört sich bei Wörtern und Spielnamen („Chisera“, „Bollexpit“) | Untertitel falsch | KI-Korrektur im Satzzusammenhang nach der Clip-Suche, Original bleibt erhalten (korrektur.py)
- 2026-12-19 | YouTube-Abschnitte (yt-dlp download_ranges) laufen über ffmpeg, gedrosselt auf ~1,2 MB/s; NVENC war nicht schneller, aber 3× größer; yt-dlp meldet dabei keinen Fortschritt | 5-min-B-Roll getestet | CPU-Encoder (libx264 veryfast), Fortschritt per ffmpeg `-progress`-Datei, ein Wiederholungsversuch (downloader.py)
- 2026-12-19 | Browser-Vorschau von ASS-Untertiteln: Schriftgröße mit Em ÷ (usWinAscent+usWinDescent) umrechnen (Montserrat 0,64) | Vorschau war 1,56× zu groß und teilte Zeilen anders | look.font_ratios → LivePreview
- 2026-12-23 | Statische Texte als ein PNG vom Backend zeichnen und in Vorschau und Render verwenden | keine doppelte Zeichenlogik, farbige Emojis (libass kann keine) | caption.py; zusätzliche Schriften in `cadence/fonts/caption/`, damit libass sie nicht mit „Inter Black“ verwechselt
- 2026-12-23 | ffmpeg listet h264_nvenc auch auf PCs ohne NVIDIA-Karte | Rendern wäre beim Streamer ohne NVIDIA gescheitert | `config.video_encoder` macht eine Probe-Kodierung
