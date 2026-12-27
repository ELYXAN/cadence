# Cadence

Turn long videos into ready-to-post Shorts. Cadence runs locally on your PC: it transcribes a video, lets an AI pick the best moments, edits them into vertical clips and publishes them to your channels.

![The Clip Studio in Cadence: clip list, live preview of a vertical Short with caption and colored subtitles, editing tools and timeline](docs/images/clip-studio.png)

<sub>The Clip Studio with a demo project. Footage: <a href="https://mango.blender.org">Tears of Steel</a>, (CC) Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>, cropped, with captions added.</sub>

> The user interface, AI prompts and speech recognition are currently **German only**.

## Features

| Area | What it does |
|---|---|
| **Import** | Local files, YouTube links, Twitch VODs, several videos at once, separate OBS audio tracks |
| **Clip search** | Scores moments from 0 to 100 using the transcript plus loudness, laughter and energy in the audio |
| **Auto mode** | Cuts pauses and filler words, checks for a hook, adds zooms, corrects subtitles, renders and reviews the result |
| **Clip Studio** | Live preview and timeline for cuts, layout, captions, subtitles, images and footage |
| **Layouts** | Facecam on top, face tracking, full frame, or your own templates with banners and logos |
| **Publishing** | YouTube, TikTok, Instagram and Facebook, with a calendar and separate texts per platform |
| **Analytics** | YouTube dashboard with watch time, traffic sources and thumbnail click rate, plus AI suggestions for future clips |

Nothing is published until you approve it.

![The analytics dashboard in Cadence: news, key figures with trend, AI summary, most viewed videos and traffic sources](docs/images/analytics.png)

<sub>The analytics dashboard with a made-up channel and sample numbers. Thumbnails: stills from <a href="https://mango.blender.org">Tears of Steel</a>, (CC) Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>, cropped.</sub>

## Install on Windows

1. Download the latest `.msi` from [Releases](https://github.com/ELYXAN/cadence/releases/latest) and run it. No admin rights needed.
2. Open **Einstellungen → KI** and sign in with Claude or ChatGPT.
3. Connect your channels under **Einstellungen**.

**Requirements**

- Windows 10 or 11 (64-bit) and about 5 GB of free space, plus room for your videos
- A Claude or ChatGPT subscription; no API key needed
- Recommended: an NVIDIA graphics card (about 4 GB more space). Without one, transcribing and rendering take much longer.

More help (in German): [installation](docs/INSTALLATION.md) · [connecting your channels](docs/EINRICHTUNG.md)

## Run from source

You need Python 3.13, Node.js 22.12 or newer, `ffmpeg`, and either the Claude Code or the Codex CLI.

**Windows**

```powershell
git clone https://github.com/ELYXAN/cadence.git
cd cadence
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
& ".\Cadence starten.cmd"
```

**Linux**

```bash
git clone https://github.com/ELYXAN/cadence.git
cd cadence
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./cadence-starten.sh
```

The first start builds the web interface and opens http://localhost:8000. The server only accepts connections from your own PC.

## Command line

Use `.venv\Scripts\python` on Windows and `.venv/bin/python` on Linux.

```bash
# Find the best moments and render them
python -m cadence verarbeiten video.mp4

# Gaming layout: facecam on top, game below
python -m cadence verarbeiten stream.mp4 --layout gaming

# Only suggest clips, with a minimum score of 80
python -m cadence verarbeiten video.mp4 --nur-vorschlaege --min-wertung 80

# Render clips 2 and 5 of an existing job again
python -m cadence rendern data/jobs/video --clips 2,5
```

Add `--help` to any command to see all options.

## Development

```bash
# Backend: second instance next to a running Cadence
python -m cadence web --port 8001 --test

# Frontend with hot reload, uses the backend on port 8000
cd web && npm install && npm run dev

# Production build
npm run build
```

Always use `--test` for a second instance. It turns off the scheduler, so posts are not uploaded twice.

| Path | Contents |
|---|---|
| `cadence/` | Python backend: FastAPI, transcription, AI, rendering, uploads |
| `web/` | React interface, built with Vite |
| `content/playbooks/` | Editing rules that go into the AI prompts |
| `installer/` | Windows installer and quick patches ([how it works](docs/INSTALLER.md), in German) |
| `docs/` | User guides |
| `data/` | Your videos, clips, settings and logins; never committed. Move the videos to another drive in Settings → Speicher |

**Good starting points in the code**

| File | Responsibility |
|---|---|
| `cadence/jobs.py` | Job queue and auto mode |
| `cadence/highlights.py` | Clip search and scoring |
| `cadence/render.py` | Rendering with ffmpeg |
| `cadence/preview.py` | Data for the live preview |
| `cadence/llm.py` | Claude and ChatGPT connection |
| `cadence/posts.py` | Scheduling and publishing |
| `cadence/lernen.py` | Analytics |

**Optional channel profile:** describe your channel in `content/kanal.md` and mention its exact name. The AI then uses it for the channel analysis. In the installed Windows version the file belongs in `%LOCALAPPDATA%\Cadence\content\`. It is ignored by Git.

**Hidden features:** long-form videos and style references are switched off in `web/src/umfang.js`.

## Privacy

- Videos, clips and logins are stored on your PC.
- Transcripts, selected still images and, for the analysis, channel data and comments are sent to the AI provider you chose.
- Clips are uploaded only to the platforms you select.
- Never share the `data/secrets` folder. It contains your logins.

Only import videos you own or have permission to use.
