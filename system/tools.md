# Tools & Dienste

Keine Zugangsdaten in dieser Datei – die liegen in `data/secrets/` (nicht versioniert).

| Werkzeug | Wofür | Wo / Hinweis |
|---|---|---|
| **Cadence** (diese App) | Shorts, Long-Form, Upload, Planung | `Cadence starten.cmd` → http://localhost:8000; Agent startet über `.claude/launch.json` („cadence-web“) |
| Python `.venv` (3.13) | Backend: faster-whisper, torch cu128, FastAPI, yt-dlp | `requirements.txt` |
| Python `.venv-tts` | Chatterbox-Stimme (torch 2.6 cu124) | eigener Worker, siehe README |
| ffmpeg 9.1 (Gyan, winget) | Rendern (NVENC) | Fallen: siehe [[system/learnings-render]] |
| Claude Code CLI (`claude -p`) | Clip-Auswahl, Skripte, Bildanalyse | über das Pro-Abo des Users |
| Claude-Code-Statuszeile | zeigt Modell, Kontext, 5-Stunden- und Wochen-Limit des Abos | `~/.claude/statusline.mjs` (Node), eingetragen in `~/.claude/settings.json` – liegt außerhalb dieses Ordners |
| OpenAI API | Fallback für die KI | Schlüssel in `data/secrets` |
| YouTube Data API | Upload, Stil-Lernen (Metadaten) | Google-Cloud-Projekt im Test-Modus – siehe `docs/EINRICHTUNG.md` |
| TikTok Content Posting API | Upload | noch nicht verbunden |
| Meta Graph API | Upload Instagram + Facebook | noch nicht verbunden, siehe `docs/EINRICHTUNG.md` |
| ElevenLabs | KI-Stimme (optional, kostenpflichtig) | Schlüssel in `data/secrets` |
| Composio CLI | zentrale Tool-Schicht (Kalender, Mail …) aus dem PersonalOS-Workshop | **nicht eingerichtet** |
| Git + GitHub (privat) | Backup & Versionierung | Repo `ELYXAN/cadence` (**privat**), Branch `main`; `data/` und Zugangsdaten sind per `.gitignore` ausgeschlossen |
| Obsidian | optional: diesen Ordner als Vault öffnen, Links/Graph ansehen | nicht nötig für Agenten |

## Regeln
- Lesen und lokale Tests: frei. Echte Uploads/Posts, Nachrichten, Pushes: nur mit ausdrücklichem Okay.
- Fremde Videos nur herunterladen, wenn der User die Rechte bestätigt (App fragt das ab).
