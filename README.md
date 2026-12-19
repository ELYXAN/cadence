# Cadence

*Content im Takt.* (Intern heißen Ordner und Python-Paket weiterhin `contentfabrik`.)

> **Content OS:** Dieser Ordner ist zugleich das Content-Betriebssystem. Agenten starten bei
> [AGENTS.md](AGENTS.md), die Karte steht in [INDEX.md](INDEX.md), der Projektstand in
> [projects/cadence-app.md](projects/cadence-app.md). Diese README beschreibt nur die Technik der App.

Langform-Videos rein, fertige Shorts raus. Läuft lokal auf dem eigenen PC (GPU für Whisper und Rendering).

**Stand (18.12.2026):** Pipeline, Weboberfläche, Upload zu YouTube und TikTok mit Planung (noch nicht mit
echten Konten getestet), Tonauswertung mit Lacherkennung, OBS-Mehrspur, Stil-Lernen, Long-Form mit
Stimmklon (Chatterbox oder ElevenLabs), Retention-Optimierung der Shorts und YouTube-Download.
YouTube und TikTok verbinden: siehe [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md).

**Pipeline:** Transkript → KI wählt die besten Stellen → Hochformat 9:16 mit
Untertiteln → MP4 plus Texte für YouTube und TikTok.

## Einrichten

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
```

Optional für die Lacherkennung (etwa 3 GB):

```powershell
.venv\Scripts\pip install torch --index-url https://download.pytorch.org/whl/cu128
```

Außerdem nötig:
- **ffmpeg**: `winget install Gyan.FFmpeg` (wird automatisch gefunden)
- **Claude Code CLI** für die Clip-Auswahl über dein Abo: `npm install -g @anthropic-ai/claude-code`,
  dann einmalig im Terminal `claude` starten und `/login` eingeben.
- Alternativ **OpenAI**: Umgebungsvariable `OPENAI_API_KEY` setzen und `--backend openai` nutzen.

## Weboberfläche (empfohlen)

Doppelklick auf **`Cadence starten.cmd`**. Beim ersten Start wird die Oberfläche gebaut, dann
öffnet sich der Browser auf http://localhost:8000. Alternativ:

```powershell
.venv\Scripts\python -m contentfabrik web --browser
```

- **Neues Video:** Datei auf dem PC auswählen (wird nicht kopiert), Pfad einfügen, hochladen oder einen
  **YouTube-Link** einfügen: Vorschau, Qualität wählen (1080p / 1440p / beste), Rechte bestätigen –
  das Video landet in `data\uploads` und ist danach ausgewählt. Nur für eigene Videos oder mit Erlaubnis
  des Rechteinhabers. Dann Layout und Anzahl der Clips festlegen und starten.
- **Retention:** Hook-Text, Bait-Hook (provokante Aussage vorneweg, weicher Übergang), Jump-Cuts (nur in
  echten Sprechpausen), Fortschrittsbalken und Socials am Ende pro Job schaltbar. Socials und
  Standard-Animation unter **Konten → Shorts – Socials & Standard**.
- **Job-Ansicht:** Fortschritt live, Protokoll, alle Clips mit Vorschau. Titel, Beschreibung und
  Hashtags lassen sich direkt bearbeiten (Speichern beim Verlassen des Felds). Start und Ende
  verschieben, danach „Neu rendern“. Mit „Original“ siehst du die Stelle im Originalvideo.
- **Freigeben / Verwerfen** pro Clip. Freigegebene Clips per **Veröffentlichen** einplanen oder sofort hochladen.
- **Planung:** alle Termine nach Tagen, Upload-Status live, freigegebene Clips automatisch auf feste
  Uhrzeiten verteilen, fehlgeschlagene Uploads nachholen.
- **Konten:** YouTube und TikTok verbinden, Sichtbarkeit und Kategorie festlegen.
- Jobs laufen nacheinander in einer Warteschlange, weil sie sich die GPU teilen.

Die Oberfläche ist nur auf diesem PC erreichbar (127.0.0.1). Frontend-Entwicklung: `cd web`,
`npm run dev` (Port 5173, leitet `/api` an das laufende Backend weiter), danach `npm run build`.

## Kommandozeile

```powershell
# Podcast / Interview: Kamera folgt dem Gesicht
.venv\Scripts\python -m contentfabrik verarbeiten "D:\Videos\folge12.mp4"

# Gaming: Facecam oben, Spiel unten (Facecam wird automatisch gesucht)
.venv\Scripts\python -m contentfabrik verarbeiten "D:\Videos\stream.mp4" --layout gaming

# Facecam-Bereich selbst angeben: x,y,breite,höhe als Anteil des Bildes (0..1)
.venv\Scripts\python -m contentfabrik verarbeiten stream.mp4 --layout gaming --facecam 0.75,0.7,0.25,0.3

# Nur Vorschläge, noch nicht rendern
.venv\Scripts\python -m contentfabrik verarbeiten folge12.mp4 --nur-vorschlaege
```

Weitere Optionen: `--anzahl 10`, `--backend openai`, `--modell sonnet`, `--whisper large-v3`,
`--ohne-untertitel`. Layouts: `face`, `gaming`, `center`, `fit` (ganzes Bild auf unscharfem Hintergrund).

## Aufnahmen mit getrennten Tonspuren (OBS)

Am besten nimmst du in OBS mit getrennten Spuren auf (Einstellungen → Ausgabe → Aufnahme →
Audiospuren, z. B. Spur 1 = alles, Spur 2 = Mikrofon, Spur 3 = Spiel). Cadence erkennt
die Spuren selbst: Transkript, Lautstärke und Lacherkennung laufen auf der reinen Mikrofonspur, ins
fertige Video kommt die Mischung. Gibt es keine Mischspur, werden alle Spuren zusammengemischt.
Benennst du die Spuren in OBS (z. B. „Mikrofon“, „Spiel“), wird direkt nach Namen zugeordnet. In
der Oberfläche lässt sich die Wahl beim Anlegen überschreiben, auf der Kommandozeile mit
`--analyse-spur 2 --video-spur 1` (Nummern wie in OBS).

## Stil-Lernen

Unter **Stil** legst du Stilprofile an. Quellen:
- **Vorbild-Kanäle:** erfolgreiche Kanäle per `@name` oder Link. Gelesen werden nur öffentliche Daten
  über die YouTube Data API (Titel, Aufrufe, Länge, Veröffentlichungszeit). Es wird nichts
  heruntergeladen. Dafür ist ein kostenloser API-Schlüssel aus der Google Cloud Console nötig.
- **Videos aus Ordner** (optional): eigene oder Referenz-Shorts. Daraus kommen Hooks, Schnitttempo und
  der Untertitel-Stil (Claude wertet Standbilder aus).

Claude vergleicht die erfolgreichsten mit den schwächsten Videos und leitet Titel- und Hook-Regeln,
ideale Längen, Themen und Posting-Zeiten ab. Das Profil fließt in die Clip-Auswahl, die Titel, die
Untertitel und die Long-Form-Skripte ein. Einen Stil als **Standard** markieren oder pro Job wählen.

## Long-Form: von der Idee zum fertigen Video

Unter **Long-Form** eine Video-Idee eingeben. Ablauf:
1. Claude schreibt ein sprechfertiges **Skript** mit Hook, Kapiteln, Beschreibung und Tags. Das Skript
   ist frei bearbeitbar.
2. **Material** wählen:
   - **Eigene Aufnahme:** das Skript einsprechen. Versprecher sind egal, einfach neu ansetzen, denn der
     letzte Take gewinnt.
   - **KI-Stimme:** die Stimme spricht das Skript, auf Wunsch als Klon deiner Stimme.
   - Optional **B-Roll**, z. B. Gameplay, wenn es kein Kamerabild gibt.
3. **Produzieren:** Die Aufnahme wird transkribiert und Satz für Satz mit dem Skript abgeglichen. Beste
   Takes und Reihenfolge laut Skript, Pausen gekürzt, Kapitel-Einblendungen und Untertitel. Export in
   1920×1080 mit Kapiteln für YouTube, Beschreibung und Vorschaubild. Mit „Shorts daraus machen“ geht
   das fertige Video direkt in die Shorts-Pipeline.

### KI-Stimme installieren (Stimmklon)

Die Sprachausgabe (Chatterbox Multilingual von Resemble AI, MIT-Lizenz) braucht eine eigene
Python-Umgebung, weil sie eine andere PyTorch-Version verlangt:

```powershell
python -m venv .venv-tts
.venv-tts\Scripts\pip install chatterbox-tts "setuptools<81" --extra-index-url https://download.pytorch.org/whl/cu124
```

### ElevenLabs (optional, natürlicher)

Unter **Konten → KI-Stimme** den ElevenLabs-API-Schlüssel eintragen. Danach kannst du pro Stimme wählen,
ob sie lokal (Chatterbox) oder bei ElevenLabs geklont wird. Stimmen aus deinem ElevenLabs-Konto
stehen ebenfalls zur Auswahl. Modell (automatisch `eleven_v4`) und Klang (Stabilität, Ähnlichkeit,
Ausdruck, Tempo) stellst du dort ein. Stimmklon und kommerzielle Nutzung erfordern mindestens das
Starter-Abo. Abgerechnet wird nach Zeichen, etwa 7.000 für ein 8-Minuten-Video. Unter
**Long-Form → Stimmen → Stimmen vergleichen** hörst du denselben Satz in allen Stimmen.

Stimme klonen: **Long-Form → Stimmen → Stimme klonen**. Du brauchst 15–30 Sekunden, in denen du allein
und ohne Musik sprichst. Nur für die eigene Stimme oder mit Einwilligung der Person. Erzeugte Audios
enthalten ein unhörbares Wasserzeichen von Chatterbox.

## Ergebnis

Alles landet in `data\jobs\<videoname>\`:

| Datei | Inhalt |
|---|---|
| `transcript.json` | Transkript mit Zeitstempel pro Wort (wird wiederverwendet) |
| `clips.json` | Clip-Vorschläge der KI: Start, Ende, Score, Titel, Begründung |
| `clips\NN_titel.mp4` | fertiger Short, 1080×1920 |
| `clips\NN_titel.json` | Titel, Beschreibung und Hashtags für YouTube und TikTok |
| `clips\NN_titel.ass` | Untertiteldatei |

**Clips anpassen:** In `clips.json` Start oder Ende ändern bzw. `"status": "verworfen"` setzen, dann neu rendern:

```powershell
.venv\Scripts\python -m contentfabrik rendern data\jobs\folge12 --clips 2,5
```

## Aufbau

| Modul | Aufgabe |
|---|---|
| `transcribe.py` | faster-whisper auf der GPU, Deutsch, Wort-Zeitstempel |
| `audio_features.py` | Tonauswertung: laute, schnelle und lachende Momente als Hinweise für die KI |
| `audio_tracks.py` | Mehrere Tonspuren (OBS): Mikrofon- und Mischspur automatisch erkennen |
| `styles.py` | Stil-Lernen: Vorbild-Kanäle (YouTube-API), Ordner-Analyse, Stilprofil |
| `projects.py` | Long-Form-Pipeline: Skript, Abgleich mit der Aufnahme, Schnitt, Export |
| `voices.py` / `tts_worker.py` | KI-Stimme und Stimmklon (Chatterbox, eigene Umgebung) |
| `audio_events.py` | Audio-Modell (MIT AST, AudioSet) für Lachen und Ausrufe, optional, braucht PyTorch |
| `llm.py` | umschaltbare KI: Claude Code (Abo) oder OpenAI API |
| `textnorm.py` / `elevenlabs.py` | Aussprache (Zahlen, Abkürzungen, Wörterbuch) und ElevenLabs-Anbindung |
| `highlights.py` | Prompt (inkl. Bait-Hook-/Retention-Regeln), JSON-Schema, Ausrichtung an Wortgrenzen |
| `reframe.py` | 9:16-Layouts, Gesichtsverfolgung, Facecam-Erkennung |
| `subtitles.py` | Untertitel (Animationen jump/pop/bounce/typewriter/karaoke/minimal), Schlüsselwörter, Hook-Banner, Socials-Badges |
| `render.py` | Bild (ffmpeg, NVENC), Ton (eigene Pegelung), Bait-Hook mit Überblendung, Jump-Cuts in gemessener Stille, Fortschrittsbalken, Socials |
| `pipeline.py` | Gesamtablauf und Export |
| `jobs.py` | Job-Verwaltung und Warteschlange für die Weboberfläche |
| `api.py` | REST-API (FastAPI) und Auslieferung der Oberfläche |
| `posts.py` | Veröffentlichungen und Planer (Hintergrund-Thread) |
| `youtube.py` / `tiktok.py` | Login und Upload je Plattform |
| `downloader.py` | YouTube-Download per yt-dlp in den Upload-Ordner |
| `accounts.py` | Zugangsdaten (`data\secrets`) und Einstellungen |
| `web/` | React-Oberfläche (Vite) |

Hinweis: Ton wird bewusst in Python gepegelt statt mit ffmpegs `loudnorm`. Der Filter hängt in
ffmpeg 9.1 reproduzierbar, sobald er im selben Durchlauf mit Bildfiltern läuft.

## Nächste Phasen

2. ~~Web-Dashboard~~ ✓ (Planung kommt mit dem Upload)
3. ~~Upload zu YouTube Shorts und TikTok~~ ✓
4. Mehr Automatik: Pausen/Füllwörter schneiden, aktive Sprechererkennung, B-Roll, Musik
5. ~~Stil-Lernen~~ ✓ · ~~Long-Form-Pipeline mit Stimmklon~~ ✓ · ~~Retention (Bait-Hook, Jump-Untertitel, Socials)~~ ✓ · ~~YouTube-Download~~ ✓

Offene Punkte und Projektstand: siehe [projects/cadence-app.md](projects/cadence-app.md).

### Erkenntnisse aus den Tests

- Whisper-Wortzeiten sind für Schnitte zu ungenau: in „Lücken“ wird teils noch gesprochen. Jump-Cuts schneiden deshalb
  nur, wo der Ton wirklich leise ist (−18 dB unter der Sprachlautstärke, Spielsound läuft immer mit).
- Effektebenen, die bei jedem Wort an- und ausgehen (Glow), wirken im Player wie Flackern – vermeiden.
- ffmpeg 9.1: `drawbox` mit Zeitausdruck `t` scheitert → Fortschrittsbalken als `overlay` mit `eval=frame`.
