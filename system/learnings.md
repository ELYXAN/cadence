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
