# Cadence

*Content im Takt.*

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
.venv\Scripts\python -m cadence web --browser
```

- **Neues Video:** Datei auf dem PC auswählen (wird nicht kopiert), Pfad einfügen, hochladen oder einen
  **YouTube-Link** einfügen: Vorschau, Qualität wählen (1080p / 1440p / beste), Rechte bestätigen –
  das Video landet unter seinem **Originaltitel** in `data\uploads` (nur unter Windows verbotene Zeichen
  entfernt) und ist danach ausgewählt. Die Eingaben auf dieser Seite (Quelle, Layout/Maske, Einstellungen,
  laufender Download) bleiben beim Wechsel auf andere Seiten erhalten, bis der Job angelegt ist. Nur für eigene Videos oder mit Erlaubnis
  des Rechteinhabers. Dann Layout und Anzahl der Clips festlegen und starten.
- **Masken** (eigene Hochformat-Layouts, Menü „Masken“): pro Szene/Overlay eine Maske bauen. Links das
  Standbild der Quelle (aus einem Job oder einer Datei, Zeitpunkt per Regler), darauf Rahmen ziehen = was aus
  dem Video genommen wird; rechts das 9:16-Bild, dort jeden Ausschnitt frei platzieren und skalieren (rastet an
  Rändern, Mitte, Dritteln und anderen Ebenen ein; Alt = frei, Umschalt = Seitenverhältnis, Pfeiltasten,
  Strg+Z). Pro Ausschnitt „Füllen“ (Rand wird abgeschnitten) oder „Einpassen“ (alles sichtbar), „Quelle ans
  Feld anpassen“, „Facecam suchen“ (automatische Erkennung). Hintergrund unscharf, Farbe oder eigenes Bild;
  eigene Bilder/Logos (PNG mit Transparenz) liegen immer über den Ausschnitten; Untertitel-Linie ziehen =
  Position der Untertitel. „Echte Vorschau“ rendert ein Standbild mit genau dem ffmpeg-Filter des Renderers.
  Bei „Neues Video“ stehen die Masken neben den Presets. Der Job bekommt eine **Kopie** der Maske
  (`data/jobs/<job>/mask/`) – spätere Änderungen an der Maske ändern alte Jobs nicht. Gespeichert unter
  `data/masks/<id>/` (JSON + Bilder). Bilder werden erst in der Endmontage eingeblendet, damit sie bei
  Punch-in-Zooms ruhig stehen.
- **B-Roll / Einblendungen** (im Storyboard pro Clip): kurze Szenen, z. B. Gameplay zu dem, worüber gerade
  gesprochen wird. Video von der Platte wählen (wird nicht kopiert), Startpunkt per Regler mit Vorschaubild,
  Länge, Ton (Lautstärke oder stumm), Startwort im Transkript anklicken, Platz im Short frei ziehen
  (Vorlagen: Vollbild, obere/untere Hälfte, Bild-in-Bild; Füllen/Einpassen). Die Stelle hängt an der Quellzeit
  des Worts und bleibt bei Jump-Cuts richtig. **„KI: Stellen finden“** schlägt passende Stellen vor (Spiel,
  Szene, Begründung, englischer YouTube-Suchbegriff für Gameplay ohne Kommentar) – als Vorschlag, der erst mit
  gewähltem Material und „Übernehmen“ gerendert wird. Bild in der Endmontage (nach Zooms, unter Untertiteln),
  Ton nach der Stimm-Pegelung dazugemischt. Code: `cadence/broll.py`, `web/src/components/BrollPanel.jsx`.
- **Retention:** Hook-Text, Bait-Hook (provokante Aussage vorneweg, weicher Übergang), Jump-Cuts (nur in
  echten Sprechpausen), Fortschrittsbalken und Socials am Ende pro Job schaltbar. Socials und
  Standard-Animation unter **Konten → Shorts – Socials & Standard**.
- **Job-Ansicht:** Fortschritt live, Protokoll, alle Clips mit Vorschau. Titel, Beschreibung und
  Hashtags lassen sich direkt bearbeiten (Speichern beim Verlassen des Felds). Start und Ende
  verschieben, danach „Neu rendern“. Mit „Original“ siehst du die Stelle im Originalvideo.
- **Freigeben / Verwerfen** pro Clip. Freigegebene Clips per **Veröffentlichen** einplanen oder sofort hochladen.
- **Planung:** Content-Kalender (Monat/Woche) mit allen Veröffentlichungen, Plattform-Filter und Live-Status.
  Geplante Posts per Drag & Drop auf einen anderen Tag ziehen (Uhrzeit bleibt; nur Status geplant/Fehler/
  verpasst). Rechte Spalte „Nicht eingeplant“: freigegebene Clips ohne Termin auf einen Tag ziehen → Dialog
  für Uhrzeit und Plattformen. Klick auf einen Eintrag: Details, verschieben, jetzt hochladen, abbrechen.
  **Termin entfernen:** ×-Knopf am Eintrag (bzw. Entf-Taste), Button im Detail-Dialog oder Eintrag zurück in
  „Nicht eingeplant“ ziehen – immer mit Rückfrage. Bei YouTube schon hochgeladene, geplante Videos werden nicht
  gelöscht: Cadence nimmt den Termin zurück, das Video bleibt privat in YouTube Studio. Verschieben/Zurücknehmen
  solcher Videos braucht die Berechtigung `youtube.force-ssl` (einmal unter „Konten“ neu verbinden).
  Alternativ Listenansicht; „Automatisch verteilen“ legt Clips auf feste Uhrzeiten. Code: `web/src/components/Calendar.jsx`.
- **Konten:** YouTube und TikTok verbinden, Sichtbarkeit und Kategorie festlegen.
- Jobs laufen nacheinander in einer Warteschlange, weil sie sich die GPU teilen.

Die Oberfläche ist nur auf diesem PC erreichbar (127.0.0.1). Frontend-Entwicklung: `cd web`,
`npm run dev` (Port 5173, leitet `/api` an das laufende Backend weiter), danach `npm run build`.

## Kommandozeile

```powershell
# Podcast / Interview: Kamera folgt dem Gesicht
.venv\Scripts\python -m cadence verarbeiten "D:\Videos\folge12.mp4"

# Gaming: Facecam oben, Spiel unten (Facecam wird automatisch gesucht)
.venv\Scripts\python -m cadence verarbeiten "D:\Videos\stream.mp4" --layout gaming

# Facecam-Bereich selbst angeben: x,y,breite,höhe als Anteil des Bildes (0..1)
.venv\Scripts\python -m cadence verarbeiten stream.mp4 --layout gaming --facecam 0.75,0.7,0.25,0.3

# Nur Vorschläge, noch nicht rendern
.venv\Scripts\python -m cadence verarbeiten folge12.mp4 --nur-vorschlaege
```

Weitere Optionen: `--anzahl 10`, `--backend openai`, `--modell sonnet`, `--whisper large-v3`,
`--ohne-untertitel`. Layouts: `face`, `gaming`, `center`, `fit` (ganzes Bild auf unscharfem Hintergrund).
Eigene Masken gibt es nur über die Weboberfläche.

## Aufnahmen mit getrennten Tonspuren (OBS)

Am besten nimmst du in OBS mit getrennten Spuren auf (Einstellungen → Ausgabe → Aufnahme →
Audiospuren, z. B. Spur 1 = alles, Spur 2 = Mikrofon, Spur 3 = Spiel). Cadence erkennt
die Spuren selbst: Transkript, Lautstärke und Lacherkennung laufen auf der reinen Mikrofonspur, ins
fertige Video kommt die Mischung. Gibt es keine Mischspur, werden alle Spuren zusammengemischt.
Benennst du die Spuren in OBS (z. B. „Mikrofon“, „Spiel“), wird direkt nach Namen zugeordnet. In
der Oberfläche lässt sich die Wahl beim Anlegen überschreiben, auf der Kommandozeile mit
`--analyse-spur 2 --video-spur 1` (Nummern wie in OBS).

## Referenz-Board und Stil-Baukasten

- **Referenz-Ordner** (Seite „Referenzen“): ein Ordner pro Creator, Format oder Thema. Hinein kommen beliebig
  viele **Video-Links** (mehrere auf einmal, einer pro Zeile; Titel, Kanal, Aufrufe, Länge und Vorschaubild
  holt Cadence per YouTube Data API bzw. oEmbed) und **Screenshots** (ziehen, Strg+V, auch direkt auf eine
  Ordner-Kachel). Name leer lassen → Kanalname aus den Links.
- **Einmal pro Ordner:** Format, **Aspekte** (Hook, Schnitt/Tempo, Untertitel, Motion Graphics,
  Gestaltung/Farben, Titel/Thumbnail, Story/Aufbau, Ton/Musik, Ende/CTA) mit je einem Satz „was genau ist
  gut“, Tags, „Was ist daran gut?“. Pro Video nur eine optionale Notiz (und ggf. abweichendes Format).
  **KI-Vorschlag:** Claude liest Screenshots, Vorschaubilder (nur kurz in `data/tmp` für die Analyse) und
  Video-Titel samt Aufrufen und füllt leere Felder. **Zusammenführen** übernimmt andere Ordner (Links, Bilder,
  Aspekte, Tags, Texte). Fremde Videos werden **nie** heruntergeladen.
- **Eine Wahrheit:** Jeder Ordner ist genau eine Datei `content/references/<id>.md` (Kopfdaten als
  `schluessel: JSON-Wert` inkl. `links`, darunter „Was genau ist daran gut?“, „Bausteine“ – eine Zeile pro
  Aspekt – und beliebige weitere Abschnitte, die beim Speichern erhalten bleiben). Screenshots in
  `content/references/bilder/`. Ältere Dateien (ein `link` pro Datei, Altformat ohne Kopfdaten) werden gelesen.
  Code: `cadence/references.py`.
- **Stil-Baukasten** (Seite „Stile“): pro Aspekt Referenzen wählen + eigene Vorgabe; Format Shorts/Long-Form/
  Beides; Standard je Format. Der Baukasten wirkt sofort (geht direkt in den Prompt); „Stil analysieren“
  leitet zusätzlich konkrete Regeln pro Aspekt ab und übernimmt den Untertitel-Stil aus den Screenshots der
  Untertitel-Referenzen.
- **Stil pro Job/Projekt:** gewählt **vor** dem Start („Neues Video“ bzw. neues Long-Form-Projekt).
  „Standard“ wird beim Anlegen durch den konkreten Stil ersetzt, damit sich ein Job nicht still ändert, wenn
  später der Standard wechselt. In der Job-Ansicht zeigt der Chip „Stil: …“ den Stil; dort wechseln und dann
  wahlweise nur speichern, Clips neu rendern (Untertitel) oder neue Clip-Vorschläge (Auswahl, Hooks, Titel).
  Im Long-Form-Projekt genauso (wirkt beim nächsten Skript und beim Produzieren). API: `PATCH /api/jobs/<id>`.
- **Clip-Auswahl über das ganze Video:** Transkript und Tonauswertung umfassen immer das komplette Video.
  Bis 30 min liest die KI alles in einem Durchgang. **Längere Videos** werden in Abschnitte von ~20 min
  (90 s Überlappung) zerlegt; die KI sucht in jedem Abschnitt Kandidaten (zusammen ca. doppelt so viele wie
  gewünscht, bis zu 3 Abschnitte gleichzeitig), danach wählt eine Schlussrunde aus allen Kandidaten die besten
  (`highlights._search_long`, Konstanten `LONG_VIDEO_SEC`, `PART_SEC`). Fallen Clips wegen Länge/Überschneidung
  weg, rücken die nächstbesten nach. In der Job-Ansicht zeigt „Lage der Clips im Video“, wo die Clips liegen.
- **Storyboard vor dem Rendern (Shorts):** Standard beim Anlegen („Erst Storyboard, dann rendern“). Nach den
  KI-Vorschlägen zeigt jeder Clip per Klick sein Storyboard: Zeitleiste (Teaser, Einstellungen, Jump-Cuts,
  Zooms, Dauer des Hook-Texts), alle ~4 s ein Standbild im echten Hochformat mit Hook-Banner und Untertitel-
  Ausschnitt, entfernte Pausen. Hook-Text und Teaser direkt änderbar, „Passt – rendern“ rendert nur diesen
  Clip. Kosten: keine KI, ca. 5–10 s pro Clip (Gesichts-/Facecam-Erkennung + Einzelbilder), danach aus dem
  Cache (`job/storyboard/<clip>/`). Nutzt dieselben Funktionen wie der Renderer (`cadence/storyboard.py`).
- **Hooks** sind standardmäßig aus (kein automatischer Teaser, kein Hook-Banner). Im Storyboard pro Clip:
  „Stelle wählen“ → Satz aus dem Transkript (rund um den Clip oder ganzes Video, mit Anhören) wird als Einstieg
  vorangestellt (`teaser_manuell`); ein selbst gesetzter Hook-Text wird ebenfalls gerendert (`hook_text_manuell`).
  KI-Vorschläge bleiben als Vorschlag sichtbar. API: `GET /api/jobs/<id>/sentences`.
- **Untertitel-Vorlage „Bunt“** (Standard): 2–4 Wörter, Montserrat Black, Großbuchstaben, starke schwarze Kontur;
  das aktive Wort ploppt elastisch auf (85 % → 124 % → 110 %, lange Wörter weniger), kippt/wölbt sich kurz
  (`\frz`, `\frx`, `\fax`) und bekommt eine von Wort zu Wort wechselnde Farbe; die anderen Wörter sind gedimmt.
  Jedes Wort ist ein eigenes, fest positioniertes ASS-Ereignis, damit nichts verrutscht – die Wortbreiten misst
  `subtitles.text_width` mit fontTools (Achtung: libass bezieht die Schriftgröße auf usWinAscent+usWinDescent).
  „Clean“ gibt es weiter (1–2 Wörter, Schlüsselwort farbig statt auf Balken). Keine Kästen hinter Text mehr.
- **Schriften** liegen in `cadence/fonts/` (Montserrat Black/ExtraBold, Anton, Inter Black – SIL OFL, Lizenzen in
  `cadence/fonts/lizenzen/`) und werden libass per `fontsdir` übergeben (`subtitles.fontsdir_option()`).
- **Socials:** Plattform-Icon (ASS-Vektorzeichnung in Markenfarbe) + Handle in weißer, fetter Schrift, gleiten
  nacheinander herein; bei Masken automatisch ober- oder unterhalb der Untertitel.
- **Untertitel-Korrektur:** Nach der Clip-Suche prüft die KI die Texte der Clips im Satzzusammenhang
  (Hörfehler, Spielnamen) und bessert sie aus – Wortzeiten bleiben. Ablage: `transcript.orig.json` (Whisper),
  `korrekturen.json` (Liste), `transcript.json` (Original + Korrekturen). Im Storyboard: Korrekturen ansehen,
  einzeln zurücknehmen, eigene ergänzen („falsch → richtig“ gilt für alle Vorkommen im Clip), „KI prüfen“ für
  ältere Jobs. Code: `cadence/korrektur.py`.
- **Motion Graphics** (Shorts, Schalter beim Anlegen, Standard an; Referenz `content/references/shorts-motion-graphics.md`):
  die KI schlägt pro Clip vor (Feld `motion` im Clip-Schema bzw. „KI-Vorschlag“ im Storyboard), alles im
  Storyboard änderbar. Texte müssen wörtlich im Gesprochenen vorkommen – daraus ergeben sich die Zeiten
  (`motion.find_phrase`).
  - **Kernaussage:** Hintergrund weich unscharf + abgedunkelt (ffmpeg boxblur-Overlay mit Alpha-Fade), Aussage
    groß und gestapelt in der Mitte, Schlüsselwörter gelb; normale Untertitel pausieren solange.
  - **Zähler-Karte:** dunkle Karte mit rotem Akzentstreifen, Zahl zählt in ~0,7 s hoch, Beschriftung darunter.
  - **Markierungen:** max. 2 Wörter werden beim Sprechen rot umkreist oder durchgestrichen (Strich „zeichnet“
    sich per ASS-Clip; nur mit der Untertitel-Vorlage „Clean“).
  Code: `cadence/motion.py`, Einbindung in `render.py` (Blur) und `subtitles._write_clean` (Markierungen).
- **Schnitt/Tempo im Renderer (Shorts):** pro Stil im Baukasten (oder von „Stil analysieren“ vorgeschlagen,
  `profile.schnitt_parameter`; von Hand gesetzte Werte überschreibt die Analyse nicht):
  - **Jump-Cuts** Aus/Sanft/Normal/Stark = Mindestpause ~0,9/0,6/0,35 s. Geschnitten wird weiterhin nur in
    gemessener Stille (`render.JUMP_LEVELS`). Die Checkbox „Jump-Cuts“ beim Anlegen schaltet ganz ab.
  - **Punch-in-Zooms** alle N Sekunden (2–6 s), Stärke 3–20 %: Bild wechselt zwischen normal und gezoomt,
    an jedem Jump-Cut und spätestens nach N s; der Ton läuft durch (`render.zoom_plan`). Teaser und
    Clip-Anfang bleiben ungezoomt. Long-Form nutzt das noch nicht.
- **Im Prompt** (Clip-Auswahl, Hooks, Titel, Long-Form-Skript): immer das Playbook aus `content/playbooks/`
  (ohne „Offene Hypothesen“), dazu Stilprofil und Baukasten. Motion Graphics, Gestaltung und Ton gehen nur
  als Vorgabe an die KI – der Renderer setzt sie noch nicht um.

## Stil-Lernen (Kanäle und Ordner)

Unter **Stile** kann ein Stil zusätzlich diese Quellen haben:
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
.venv\Scripts\python -m cadence rendern data\jobs\folge12 --clips 2,5
```

## Aufbau

| Modul | Aufgabe |
|---|---|
| `transcribe.py` | faster-whisper auf der GPU, Deutsch, Wort-Zeitstempel |
| `audio_features.py` | Tonauswertung: laute, schnelle und lachende Momente als Hinweise für die KI |
| `audio_tracks.py` | Mehrere Tonspuren (OBS): Mikrofon- und Mischspur automatisch erkennen |
| `styles.py` | Stile: Baukasten pro Aspekt, Vorbild-Kanäle (YouTube-API), Ordner-Analyse, Stilprofil, Schnitt/Tempo, Playbook im Prompt |
| `references.py` | Referenz-Board: Ordner als Markdown in `content/references/`, Links mit Metadaten, Screenshots, KI-Vorschlag |
| `motion.py` | Motion Graphics: KI-Schema, Text→Zeit-Zuordnung, ASS-Effekte (Kernaussage, Zähler-Karte, Markierungen) |
| `storyboard.py` | Storyboard eines Clips vor dem Rendern: Schnittplan + Standbilder im Hochformat |
| `projects.py` | Long-Form-Pipeline: Skript, Abgleich mit der Aufnahme, Schnitt, Export |
| `voices.py` / `tts_worker.py` | KI-Stimme und Stimmklon (Chatterbox, eigene Umgebung) |
| `audio_events.py` | Audio-Modell (MIT AST, AudioSet) für Lachen und Ausrufe, optional, braucht PyTorch |
| `llm.py` | umschaltbare KI: Claude Code (Abo) oder OpenAI API |
| `textnorm.py` / `elevenlabs.py` | Aussprache (Zahlen, Abkürzungen, Wörterbuch) und ElevenLabs-Anbindung |
| `highlights.py` | Prompt (inkl. Bait-Hook-/Retention-Regeln), JSON-Schema, Ausrichtung an Wortgrenzen |
| `reframe.py` | 9:16-Layouts, Gesichtsverfolgung, Facecam-Erkennung, Masken → ffmpeg-Filter |
| `masks.py` | Eigene Masken: Schema, Speichern, Bilder, Standbild/Vorschau, Kopie in den Job |
| `broll.py` | B-Roll-Einblendungen: Schema, Quellzeit → Short-Zeit, ffmpeg-Overlay, Ton-Mischung, KI-Vorschläge |
| `subtitles.py` | Untertitel (Animationen jump/pop/bounce/typewriter/karaoke/minimal), Schlüsselwörter, Hook-Banner, Socials-Badges |
| `render.py` | Bild (ffmpeg, NVENC), Ton (eigene Pegelung), Bait-Hook mit Überblendung, Jump-Cuts in gemessener Stille (Stärke aus dem Stil), Punch-in-Zooms, Fortschrittsbalken, Socials |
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
