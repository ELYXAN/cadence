# Cadence

*Content im Takt.*

> Der Projektstand steht in [projects/cadence-app.md](projects/cadence-app.md), Kanal und Content-Regeln in
> [content/](content/index.md). Diese README beschreibt nur die Technik der App.

Langform-Videos rein, fertige Shorts raus. Läuft lokal auf dem eigenen PC (GPU für Whisper und Rendering).

**Stand (18.12.2026):** Pipeline, Weboberfläche, Upload zu YouTube und TikTok mit Planung (noch nicht mit
echten Konten getestet), Tonauswertung mit Lacherkennung, OBS-Mehrspur, Stil-Lernen, Long-Form mit
Stimmklon (ElevenLabs), Retention-Optimierung der Shorts und YouTube-Download.
YouTube, TikTok, Instagram und Facebook verbinden: siehe [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md).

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
- **Claude Code CLI** oder **Codex** (ChatGPT-Abo), einzurichten unter Einstellungen → KI. Claude Code für die Clip-Auswahl über dein Abo: `npm install -g @anthropic-ai/claude-code`,
  dann einmalig im Terminal `claude` starten und `/login` eingeben.

## Weboberfläche (empfohlen)

**Als Programm installieren** (ohne Entwicklungsumgebung): `docs/INSTALLATION.md`; Installer bauen: `docs/INSTALLER.md`.

Doppelklick auf **`Cadence starten.cmd`**. Beim ersten Start wird die Oberfläche gebaut, dann
öffnet sich der Browser auf http://localhost:8000. Alternativ:

```powershell
.venv\Scripts\python -m cadence web --browser
```

Zum Entwickeln/Testen neben dem laufenden Cadence: `python -m cadence web --port 8001 --test` – gleiche Daten,
aber **kein Planer** (keine Uploads) und keine „Wiederherstellung“ laufender Jobs/Projekte des echten Servers.

**Zurzeit nur Shorts:** `STILE = false` in `web/src/umfang.js` blendet die Seiten „Stile“ und „Referenzen“ aus, `LONGFORM = false` in `web/src/umfang.js` blendet Long-Form überall aus (Projekte, Studio, Stimmen, Format-Auswahl, Long-Form-Stile
und -Referenzen). Code, API und Projekte unter `data/projects` bleiben erhalten; auf `true` stellen und `npm run build` holt alles zurück.

**Aufbau der Oberfläche** (nach Arbeitsablauf, siehe `decisions/2026-12-19-app-struktur-studio.md`):
**Neu erstellen** (ein Einstieg: Shorts aus langem Video oder Long-Form aus einer Idee) · **Übersicht**
(wechselnde Begrüßung nach Tageszeit, was ansteht) · **Videos** (Shorts-Jobs und Long-Form-Projekte als Tabs,
Suche, Filter „Zu prüfen / In Arbeit / Freigegeben“) · **Planung** (Kalender) · **Gestaltung**: Stile,
Masken, Referenzen · **Einstellungen** (eigene Seitenleiste mit Tabs: YouTube, TikTok, Instagram, Facebook, Shorts-Standards, KI-Stimme, Eigene Stimmen;
`#/einstellungen?bereich=<tab>`, alte Adresse `#/konten` leitet um). **Clip-Studio** hat einen eigenen Eintrag (`#/studio`:
zuletzt geöffneter Clip, sonst der nächste offene).

- **Ablauf Shorts** (siehe `decisions/2026-12-19-clip-studio-live.md`): **Schritt 1 – Import** sucht nur die besten
  Stellen (Video, Mindestwertung, KI, Tonspuren). Startformat ist „Facecam oben, Spiel unten“ (Facecam automatisch
  erkannt, ohne Facecam „ganzes Bild“) – als Maske im Job. **Alles Weitere im Clip-Studio** mit Live-Vorschau;
  gerendert wird erst dort.
- **Clip-Studio** (`#/job/<id>/clip/<n>?schritt=…`, aus der Seitenleiste, der Job-Seite oder per Klick auf einen Clip):
  links die Clips des Videos (nur bei mehreren), in der Mitte die **Live-Vorschau** (der fertige Short wird im Browser zusammengesetzt)
  über der **Zeitleiste**, in der alles liegt, was im Short passiert. Rechts Werkzeuge in Bereichen ohne feste Reihenfolge: **Schnitt**
  (KI-Feinschnitt, Ähms, Tempo, Einstieg) · **Layout** · **Caption** · **Untertitel** · **Extras** (Bild und Footage, Kanäle,
  Fortschrittsbalken) · **Posten** (Titel, Beschreibung, Hashtags, letzter Blick der KI). Anklicken in der Zeitleiste öffnet das passende
  Werkzeug. Oben rechts steht immer genau eine Hauptaktion: Rendern → Freigeben → Einplanen; Seltenes liegt im Menü „⋯“.
  Frühere Adressen (`zuschnitt`, `broll`, `feinschliff`) leiten um. Bausteine der Werkzeugleiste: `Panel.jsx`. Die Auswahl
  „Alle Clips / Nur dieser“ erscheint nur, wenn das Video mehrere Clips hat.
- **Layout = Maske bauen und Ergebnis auf einem Bildschirm** (`MaskStudio.jsx`): Quellvideo mit Rahmen (was gezeigt wird) neben
  der Live-Vorschau (wo es liegt), rechts Vorlagen, Ebenen, Hintergrund. Speichert sich selbst in die Kopie im Job bzw. Clip
  (`PUT /api/jobs/<id>/clips/<n>/mask`, Bilder `…/mask/assets`), Strg+Z macht rückgängig. „Als Vorlage speichern“ /
  „… aktualisieren“ legt das Layout unter „Masken“ ab (`…/mask/template`). Wird eine Vorlage unter „Masken“ geändert, übernimmt
  das Studio sie beim Öffnen von selbst, solange die Kopie nicht angepasst (`angepasst`) und kein betroffener Clip gerendert ist;
  sonst erscheint ein Hinweis mit „Übernehmen“.
- **Direkt in der Vorschau anfassen** (pausiert): in „Untertitel“ und „Caption“ die Rahmen von Untertiteln
  und Caption ziehen: Höhe, an den Ecken die Größe (`scale` im Look). Beide bleiben waagerecht mittig.
- **Analyse** (`#/analyse`, `cadence/lernen.py`, `cadence/kanalcheck.py`, `web/src/components/Lernen.jsx` und `components/analyse/`): Dashboard und KI-Auswertung für
  alles auf dem YouTube-Kanal, Shorts und normale Videos, auch ohne Cadence hochgeladene. Livestreams bleiben draußen, Premieren zählen als Video (`_without_streams`).
  **Übersicht:** Kennzahlen mit Verlauf, Herkunft, Suche, Länder, Geräte, Alter, für 28 Tage, 90 Tage, 12 Monate, Gesamt. **Videos:** Karte und Liste mit Zuschauerkurve
  (erste 90 Tage nach dem Hochladen). **KI-Auswertung** (`kanalcheck.analyse`): Stärken, Bremsen, Themen, Vorschläge; Sicherheit und Themenvergleich sind gerechnet. **Gelernt:** übernommene
  Regeln und ihre Wirkung. Regeln gehen über `styles.prompt_block` in Clip-Auswahl, Captions und Titel. Beim Upload merkt sich der Post den Bauplan des Clips (`bau`).
  Aktualisiert sich einmal am Tag; ab 5 neuen reifen Videos läuft auch die KI neu. Daten: `data/lernen/<kanal>.json`, API: `/api/lernen/…`.
  Lehnt YouTube eine Abfrage ab, nimmt `lernen._first_ok` die nächste Variante und schreibt es ins Live-Log. `video,creatorContentType` als Dimension
  geht trotz Google-Doku nicht, nur als Filter (`==shorts`, klein). Online-Zeiten gibt YouTube nicht her.
  **Klickrate der Vorschaubilder** (`reichweite.py`): eigene „YouTube Reporting API“, im Google-Projekt einmal aktivieren; liefert nach ein bis zwei Tagen, 30 Tage rückwirkend, gesammelt in
  `data/lernen/<kanal>-reichweite.json`. **Je Video** (`signale.py`): Herkunft, Suchbegriffe und empfehlende Videos (`<kanal>-details.json`); Kommentare, Untertitel und Vorschaubilder gehen nur an die KI.
  Hintergründe: `decisions/2026-12-23-analyse-selbstlernend.md`.
- **Texte je Plattform** (`cadence/texte.py`): die Beschreibung der KI (je Short eine eigene), angehakte Kanäle (Einstellungen → Shorts-Standards, `texte.links`, Adressen aus `shorts.socials` oder `texte.links_url`) und
  Hashtags, je nach Plattform. Vorschau (`GET …/clips/{id}/texte`) und Upload nutzen dieselben Funktionen. Die zuletzt gewählten Plattformen stehen in `schedule.platforms`.
- **Herunterladen:** Knopf an jeder Clip-Karte und im Clip-Studio, alle fertigen Shorts eines Videos als ZIP im Kopf der Video-Seite.
- **Unter jeder Beschreibung:** fester Satz (`texte.schluss`), dann Kanal-Links, dann die ersten drei Hashtags (`texte.HASHTAGS`). **YouTube-Tags** sind etwas anderes: feste aus `texte.tags` plus `clip.tags`. Die KI liefert vier Gruppen (Zielgruppe aus `texte.zielgruppe`, Spiele, Themen, Umfeld), `tags.mix` verteilt den Platz und begrenzt Wiederholungen; im Auto-Modus läuft das von selbst, eigene Tags bleiben (`tags_fertig`). Die KI füllt das Feld bis zur Grenze von 500 Zeichen (`cadence/tags.py`, zählt wie YouTube; Knopf unter „Posten“).
- **Ganze Folge** (`cadence/folge.py`, je Video `folge.json`): über die Video-ID eines YouTube-Downloads oder den Titel auf dem verbundenen Kanal gefunden, änderbar unter „Posten“. Der Link steht unter jeder Beschreibung. Den Knopf im Short („Ähnliches Video“) bietet die YouTube-Schnittstelle nicht an: Die Planung listet offene Shorts (`details.folge.offen`) und öffnet sie in YouTube Studio.
- **Vorschaubild:** ein Bild mit sichtbarer Caption (`clip.cover_at`, setzt der Renderer). TikTok und Instagram bekommen den Zeitpunkt, Facebook das Bild direkt nach dem Post, YouTube erst nach der Verarbeitung (`posts._covers`, Stand in `details.cover`).
- **Untertitel von Hand** (`cadence/untertitel.py`, `clip.untertitel`, Zeiten im Original): in der Zeitleiste Kanten ziehen (Nachbarzeile gibt nach), Lücke anklicken = Text eintragen, Entf = Zeile weg. Vorschau und Renderer nutzen dieselbe Funktion.
- **Zeitleiste** (`Timeline.jsx`, Rechenteil `timeline.js`, spiegelt `broll.lanes/timeline`): Spuren für Caption, Texte, Zooms, Socials, Untertitel, Bild & Footage
  (Ebenen, `broll.spur`, obere verdeckt die untere) und Video; leere Spuren bleiben weg. Die weißen Enden der Video-Spur ziehen den Clip kürzer oder länger (rastet auf Wortgrenzen ein, Klick = Schnitt-Lupe). Knöpfe „Text“ und „Zoom“ setzen eigene
  Einträge im Feinschnitt (`grund` = „eigene“, bleiben bei neuen KI-Vorschlägen erhalten). Blöcke frei ziehen, Ränder = Länge, Einrasten (Alt = aus), Strg+Mausrad = Zoom,
  Strg+Z, Entf, Pfeiltasten. Gespeichert als `look.caption.start/seconds`, `opts.socials_start/socials_seconds` (0/ohne Wert = automatisch),
  `broll.at` (Quellzeit) bzw. `broll.vorab` (Beginn im Einstieg). Verschieben gilt immer nur für den Clip.
- **Look pro Video, Clip kann abweichen:** Maske, Untertitel-Look, Schnitt/Tempo und Extras gelten für alle Clips
  („Für alle Clips“), „Nur dieser Clip“ speichert eine Abweichung, „Wie das Video“ entfernt sie. Reihenfolge:
  Einstellungen → Shorts-Standards ← Stil des Jobs ← `job.look` ← `clip.look` (`cadence/look.py`, genutzt von
  Renderer und Vorschau). Änderungen markieren gerenderte Clips als „geändert“.
- **Vorschau = Render:** `cadence/preview.py` liefert die Zeitachse mit denselben Funktionen wie der Renderer
  (`render.edit_list`, `zoom_plan`, `broll.timeline`); der Browser (`web/src/components/LivePreview.jsx`) zeichnet
  per Canvas, zwei Video-Elemente im Wechsel springen ohne Nachladen über Jump-Cuts. Schriftgrößen werden mit dem
  Faktor Em ÷ (usWinAscent+usWinDescent) je Schrift umgerechnet (`look.font_ratios`), das Canvas bekommt neutrale
  `font-feature-settings` (sonst erbt es Stilsets der UI-Schrift). API: `GET /api/jobs/<id>/clips/<n>/preview`,
  `PATCH /api/jobs/<id>/look`, `PATCH /api/jobs/<id>/clips/<n>/look`, `POST …/mask` (`mask_id` | `preset` | `reset`),
  `GET /api/fonts/<datei>`, `GET /api/media?path=` (B-Roll).
- **Neu erstellen → Shorts:** Datei auf dem PC auswählen (wird nicht kopiert), Pfad einfügen, hochladen oder einen
  **YouTube-Link** einfügen: Vorschau, Qualität wählen (1080p / 1440p / beste), Rechte bestätigen –
  das Video landet unter seinem **Originaltitel** in `data\uploads` (nur unter Windows verbotene Zeichen
  entfernt) und ist danach ausgewählt. Die Eingaben auf dieser Seite (Quelle, Einstellungen, laufender Download)
  bleiben beim Wechsel auf andere Seiten erhalten, bis der Job angelegt ist. Nur für eigene Videos oder mit Erlaubnis
  des Rechteinhabers. Dann Mindestwertung wählen und „Beste Stellen finden“.
  **Von Twitch**: letzte Streams eines Kanals (oder VOD-Link) importieren, danach startet die Clip-Suche von selbst. Abo-VODs brauchen das
  `auth-token` eines Kontos mit Zugriff. Dateien heißen „Titel (Datum)“, ihr Zeitstempel wird auf 0 gesetzt (Twitch startet oft später).
- **Masken** (Vorlagen für Hochformat-Layouts, Menü „Masken“; schneller geht es im Clip-Studio, Schritt „Layout“): pro Szene/Overlay eine Maske bauen. Links das
  Standbild der Quelle (aus einem Job oder einer Datei, Zeitpunkt per Regler), darauf Rahmen ziehen = was aus
  dem Video genommen wird; rechts das 9:16-Bild, dort jeden Ausschnitt frei platzieren und skalieren (rastet an
  Rändern, Mitte, Dritteln und anderen Ebenen ein; Alt = frei, Umschalt = Seitenverhältnis, Pfeiltasten,
  Strg+Z). Pro Ausschnitt „Füllen“ (Rand wird abgeschnitten) oder „Einpassen“ (alles sichtbar), „Quelle ans
  Feld anpassen“, „Facecam suchen“ (automatische Erkennung). Hintergrund unscharf, Farbe oder eigenes Bild;
  eigene Bilder/Logos (PNG mit Transparenz) liegen immer über den Ausschnitten; Untertitel-Linie ziehen =
  Position der Untertitel. „Echte Vorschau“ rendert ein Standbild mit genau dem ffmpeg-Filter des Renderers.
  Bei „Neues Video“ stehen die Masken neben den Presets. Der Job bekommt eine **Kopie** der Maske
  (`data/jobs/<job>/mask/`) – spätere Änderungen an der Maske ändern gerenderte oder angepasste Jobs nicht still (siehe Clip-Studio). Gespeichert unter
  `data/masks/<id>/` (JSON + Bilder). Bilder werden erst in der Endmontage eingeblendet, damit sie bei
  Punch-in-Zooms ruhig stehen.
- **B-Roll / Einblendungen** (im Clip-Studio, Bereich „Extras“): kurze Szenen, z. B. Gameplay zu dem, worüber gerade
  gesprochen wird. Video von der Platte wählen (wird nicht kopiert), Startpunkt per Regler mit Vorschaubild,
  Länge, Ton (Lautstärke oder stumm), Startwort im Transkript anklicken, Platz im Short frei ziehen
  (Vorlagen: Vollbild, obere/untere Hälfte, Bild-in-Bild; Füllen/Einpassen). Die Stelle hängt an der Quellzeit
  des Worts und bleibt bei Jump-Cuts richtig. **„Gameplay vorschlagen“** (nur auf Klick, liest den ganzen Clip) schlägt passende Stellen vor (Spiel,
  Szene, Begründung, englischer YouTube-Suchbegriff für Gameplay ohne Kommentar) – als Vorschlag, der erst mit
  gewähltem Material und „Übernehmen“ gerendert wird. **„Auf YouTube suchen“** sucht direkt in Cadence (Suchbegriff
  der KI vorbelegt; reines Gameplay ohne Kommentar wird nach oben sortiert, Reaktionen/Reviews/Facecam markiert),
  zeigt den Treffer im eingebetteten Player. Darunter zwei Leisten: das ganze Video (wo liegt das Segment) und ein
  Zoom auf die Umgebung (Segment orange, mitgeladener Puffer schraffiert, Player-Position weiß; Segment ziehen,
  Ränder ziehen = Start/Ende, Klick = springen). Start/Länge auch per Eingabe, „Start/Ende = Player“, „Segment
  abspielen“ (hält am Ende an). Erst der Button „m:ss – m:ss laden“ lädt **nur diesen Abschnitt** (Länge + 2 s Vorlauf + 4 s Nachlauf, max. 1080p, yt-dlp
  `download_ranges`; Einblendung bis 5 min, für Long-Form; YouTube drosselt auf ≈ 1,8× Echtzeit, 5 min ≈ 3 min Ladezeit,
  Fortschritt aus ffmpeg `-progress`) nach `data/broll/` und setzt ihn ein; Kanal, Link und Originalzeit bleiben an der Einblendung
  (Content-ID-Risiko trägt der User – geladen wird nur auf Klick). Bild in der Endmontage (nach Zooms, unter Untertiteln),
  Ton nach der Stimm-Pegelung dazugemischt. Code: `cadence/broll.py`, `web/src/components/BrollPanel.jsx`.
  **Eigene Bilder** (PNG, JPG, WebP, max. 40 MB) per „Bild“ über der Zeitleiste: liegen in `data/uploads/bilder/`, Handyfotos werden
  richtig gedreht, Transparenz bleibt; Stelle, Länge und Platz wie bei Videos. Der Rahmen in der Vorschau liegt genau um das Sichtbare: Ecken
  ändern die Größe im Seitenverhältnis, Seitengriffe füllen den Rahmen und schneiden ab; „Rand abschneiden“ entfernt einfarbige Ränder (`broll.trim_image`) (`POST /api/broll/bild`).
  **Bildplätze** (`cadence/bildplatz.py`): Beim KI-Feinschnitt und im Auto-Modus sucht die KI Stellen, an denen etwas Zeigbares beim Namen genannt wird
  (Spiel, Konsole …), und legt dort einen Platzhalter an: ein `broll`-Eintrag mit `platzhalter: true` ohne `file`. Zeit, freier Platz im Bild, Bewegung (`anim`)
  und Whoosh stehen schon fest. Leere sieht man nur in der Vorschau, nie im Video, sie machen einen fertigen Clip nicht „geändert“. Füllen: „Bild einfügen“
  in der Vorschau, Datei daraufziehen oder Strg+V. „Bildplätze setzen“ in den Extras sucht neu (`POST …/broll/suggest?bilder=true`), gefüllte bleiben.
  Bewegung und Whoosh gehen mit jedem eigenen Bild: `cadence/bildanim.py`, dieselben Formeln in `web/src/bildAnim.js`. Zwei Klänge zur Wahl, Whoosh und Flip: kurze CC0-Aufnahmen in `cadence/klaenge/`.
- **KI-Feinschnitt** (Bereich „Schnitt“, `cadence/feinschnitt.py`, `clip["feinschnitt"]`, mit beiden Abos): Die KI bekommt den
  Clip mit nummerierten Wörtern und sechs Einzelbilder, streicht zähe Satzteile. Danach setzt ein eigener Aufruf Zooms und,
  nur wenn es passt, **Einblendungen** (`cadence/einblendung.py`): eine wichtige genannte Zahl oder eine sachliche Erklärung, keine Sprüche, höchstens eine je 12 s.
  Jede muss durch eine zweite, strenge KI-Prüfung (`feinschnitt._passend`, ab 8 von 10 Punkten), sonst kommt keine. Cadence misst am fertigen
  Schnitt nach (`feinschnitt.gaps`): Strecken über 5 s bekommen einen Zoom. „Nur Texte“ (`?nur_einblendungen=true`) lässt die Schnitte stehen.
  Ein zweiter Aufruf prüft nur die Schnitte (Sinn, Satzbau); abgelehnte bleiben abgeschaltet als Vorschlag stehen, ebenso alles, was
  den Clip unter 12 s oder 55 % kürzen würde. Die Schnittkante liegt an der leisesten Stelle zwischen den Nachbarwörtern. Jeder
  Vorschlag ist einzeln schaltbar, Texte sind in der Zeitleiste ziehbar. KI-Zooms ersetzen den festen Takt. Nach dem Rendern
  solcher Clips sieht sich die KI den Short an (**Endkontrolle**, `clip["kontrolle"]`, Bereich „Posten“, sonst per Klick).
- **Schnitte von Hand** (`cadence/handschnitt.py`, `clip["handschnitt"]`, `web/src/components/SchnittLupe.jsx`): Klick auf eine
  Schnittstelle in der Spur „Video“ (auch Clip-Anfang und -Ende) öffnet die Schnitt-Lupe mit Tonspur und Wörtern. Kanten ziehen
  (Umschalt = feiner) oder bildweise schieben, danach steht der Abspielkopf kurz vor der Stelle. Schere oder Taste S setzt am Abspielkopf einen
  eigenen Schnitt, Entf hebt einen auf. Gespeichert wird nur die Abweichung vom automatischen Schnitt (`rein`/`raus`, Quellzeiten).
  Auch der **Einstieg** lässt sich so stellen (Klick auf den rosa Block oder „Nachstellen“); er gilt dann genau so (`teaser.genau`).
  Der Übergang Einstieg → Clip blendet nur im Bild, der Ton beider Seiten bleibt vollständig.
- **Auto-Modus** (Schalter unter „Neu erstellen“ oder im Menü „⋯“ eines Videos, `JobManager._run_auto`, `POST /api/jobs/<id>/auto`): Ähms raus, Hook prüfen,
  KI-Feinschnitt mit Texten und Zooms, Untertitel-Prüfung, Rendern, Endkontrolle. Bereits Bearbeitetes bleibt, ein ausgefallener KI-Schritt wird übersprungen.
  Vorher zeigt die Video-Seite die gefundenen Stellen im Original (`ClipPick.jsx`, `JobManager.choose`, Feld `auswahl`); geschnitten wird nur, was gewählt ist.
  Abschaltbar unter „Neu erstellen“ (`freigabe`). Dort lassen sich auch mehrere Videos auf einmal ablegen; sie laufen nacheinander, Schneiden und Rendern hat Vorrang.
  Freigeben und Veröffentlichen bleibt beim User, Gameplay-Footage kommt nicht von selbst dazu. Neue Videos starten mit `look.start_look`:
  Caption als weißer Kasten, fünf Sekunden, neben Gesicht und Untertiteln.
  „Layout“ unter „Neu erstellen“ gilt für beide Wege; ohne eigene Wahl die erste Vorlage. Bild-Ebenen der Vorlage (Banner) sind damit immer drin.
  Liegt das Gesicht nicht im Kamera-Ausschnitt der gewählten Vorlage, rückt `look.fix_cam` ihn für dieses Video zurecht (`reframe.cam_window`).
- **Zoom-Bewegung** (`render._zoom_moves`, `_zoom_filter`; Vorschau: `zoomAt`): „schnell“ fährt weich heran, hält und fährt zurück, „langsam“ schiebt sich
  bis zum Ende heran und geht dann schnell zurück. Welcher Verlauf passt, wählt die KI (`verlauf` am Eintrag), umschaltbar per Klick auf den Zoom.
  Gerechnet mit ffmpegs `perspective`, weil `scale`/`crop` beim langsamen Heranfahren zittert.
- **Zooms** treffen nur die Facecam, wenn das Layout eine Ebene mit „Cam“, „Kamera“ oder „Gesicht“ im Namen hat, sonst das ganze Bild
  (`render.zoom_areas`). Eine feststehende Namensleiste unten in der Facecam wird erkannt und bleibt stehen (`_still_strip`).
- **Ähms & Füllwörter** (Bereich „Schnitt“, `cadence/fuellwoerter.py`, `clip["fueller"]`): „Herausschneiden“ hört den Clip
  noch einmal mit einem Prompt voller Ähms ab, weil das normale Transkript sie meist weglässt. Ähms werden sofort geschnitten,
  Füllwörter (halt, quasi, …) und doppelte Wörter nur per Klick; jede Stelle lässt sich anhören und zurücknehmen. Wirkt auch ohne
  Jump-Cuts. Einzelne Ähms können übersehen werden, vor allem kurze und solche unter anderen Stimmen.
- **Retention:** Caption, Bait-Hook (provokante Aussage vorneweg, weicher Übergang), Jump-Cuts (Pausen
  findet `cadence/pausen.py` im Ton mit Silero VAD, auch unter Spielsound; Lacher bleiben. Was übrig sein könnte, listet „Tempo“ zum Anhören und Schneiden, `pausen.leftovers`), Fortschrittsbalken und Socials am Ende pro Job schaltbar. Socials und
  Standard-Animation unter **Einstellungen → Shorts-Standards**.
  Kanalnamen auch direkt im Bereich „Extras“; ohne Namen wird nichts eingeblendet.
- **Mindestwertung statt Anzahl:** Die KI bewertet Stellen nach einer festen Skala (`highlights.SCALE`, 0-100) und bekommt weder eine Wunschzahl
  noch die Grenze genannt, sonst streckt sie schwache Videos. Vorgeschlagen wird alles ab der Mindestwertung (Standard 70,
  `config.DEFAULT_MIN_SCORE`), notfalls nichts. Der Rest liegt in `reserve.json` und lässt sich in der Job-Ansicht ohne neue KI-Suche dazunehmen.
- **Einführung** (`web/src/components/Einstieg.jsx`): vier Schritte beim ersten Start einer Installation ohne Videos, später über die Seitenleiste.
  Dazu „Erste Schritte“ auf der Übersicht und ein einmaliger Hinweis im Clip-Studio. Stand in den Einstellungen unter `app`.
- **Live-Log** (Seitenleiste unten, `cadence/livelog.py`, `LiveLog.jsx`): Leiste am unteren Rand mit allem, was der Server ausgibt, dazu KI-Abfragen mit
  Dauer, Downloads, Posts und Fehler der Oberfläche. „Nur Probleme“ filtert, „Kopieren“ zum Weiterschicken. Nur im Speicher (letzte 2000 Einträge).
  Schalter „Show Debug Logs“: Anfragen, gestartete Programme (ffmpeg) samt Fehlerausgabe, Bibliotheken, Browser-Fehler (`web/src/browserlog.js`), ohne Zugangsdaten (`livelog.redact`).
- **Video hochladen:** ziehen oder auswählen; Cadence speichert eine Kopie in `data/uploads`. Dieselbe Datei wird wiedererkannt und nicht doppelt kopiert. Das Kopieren läuft weiter, wenn man die Seite wechselt (`web/src/uploads.js`), der Stand steht in der Seitenleiste. Genauso bei Downloads von YouTube und Twitch (`web/src/downloads.js`, `GET /api/downloads`): YouTube-Videos liegen danach auf „Neu erstellen“ bereit, nach einem Twitch-Import startet die Clip-Suche von selbst mit den dort gewählten Einstellungen.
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
  solcher Videos braucht die Berechtigung `youtube.force-ssl` (einmal unter „Einstellungen → YouTube“ neu verbinden).
  Alternativ Listenansicht; „Automatisch verteilen“ legt Clips auf feste Uhrzeiten. Code: `web/src/components/Calendar.jsx`.
- **Einstellungen → YouTube / TikTok / Instagram / Facebook:** Konten verbinden, Sichtbarkeit und Kategorie festlegen. Instagram und
  Facebook teilen sich Meta-App und Login (`meta.py`); neue Plattformen in `PLATFORMS` (`posts.py`, `Status.jsx`) eintragen.
- Jobs laufen nacheinander in einer Warteschlange, weil sie sich die GPU teilen.
- **Abbrechen** (`cadence/abbruch.py`, `JobManager.cancel`, `POST /api/abbrechen`, `web/src/cancel.js`): einzelne Videos oder alle, wartend oder laufend. Gestartete Programme (ffmpeg, Codex, Claude)
  werden beendet. „Fortsetzen“ nimmt denselben Auftrag wieder auf (`offen` in `job.json`), nach reinem Rendern bleibt der alte Clip. Neuer Code in einem Lauf: lange Programme über `abbruch.run`
  starten und `abbruch.Pool` statt `ThreadPoolExecutor` nehmen, sonst laufen sie nach dem Abbruch weiter.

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

Weitere Optionen: `--min-wertung 80`, `--modell sonnet`, `--whisper large-v3`,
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
- **Stil pro Job/Projekt:** gewählt **vor** dem Start („Neu erstellen“).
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
- **Caption** (Bereich „Caption“, Titel unter „Posten“): Aufhänger-Text ab dem ersten Bild, zusätzlich zu den Untertiteln, standardmäßig an.
  Startwert ist der KI-Vorschlag aus der Clip-Suche (`clip.hook_text`); `*Wort*` = farbig (in der Oberfläche per Klick).
  Looks „Farbige Wörter“ (Rubik) und „Weißer Kasten“ (Inter), Größe, Position, Farben, Dauer – pro Video oder Clip
  (`look.caption`). Beginn und Dauer lassen sich in der Zeitleiste ziehen. Lange Texte schrumpfen automatisch. „KI-Ideen“ liefert je mehrere Captions und Titel
  (`POST /api/jobs/<id>/clips/<n>/texte/suggest`, gespeichert als `text_ideen`). `cadence/caption.py` zeichnet ein PNG
  (Pillow, Emojis aus Segoe UI Emoji), das Vorschau und Renderer gemeinsam nutzen. Leerer Text = keine Caption.
- **Einstieg (Hook)**: Im Auto-Modus prüft die KI je Clip, ob ein kurzer Moment von weiter hinten im Clip vorneweg hilft, und setzt ihn nur dann
  (`cadence/einstieg.py`, Ergebnis und Grund in `einstieg_ki`; von Hand Gewähltes oder Entferntes bleibt). Sonst ist er aus. Im Clip-Studio (Bereich „Schnitt“) pro Clip:
  „Stelle wählen“ → Satz aus dem Transkript (rund um den Clip oder ganzes Video, mit Anhören) wird als Einstieg
  vorangestellt (`teaser_manuell`).
  KI-Vorschläge bleiben als Vorschlag sichtbar. API: `GET /api/jobs/<id>/sentences`.
- **Untertitel-Vorlage „Bunt“** (Standard): 2–4 Wörter, Montserrat Black, Großbuchstaben, starke schwarze Kontur;
  das aktive Wort ploppt elastisch auf (85 % → 124 % → 110 %, lange Wörter weniger), kippt/wölbt sich kurz
  (`\frz`, `\frx`, `\fax`) und bekommt eine von Wort zu Wort wechselnde Farbe; die anderen Wörter sind gedimmt.
  Jedes Wort ist ein eigenes, fest positioniertes ASS-Ereignis, damit nichts verrutscht – die Wortbreiten misst
  `subtitles.text_width` mit fontTools (Achtung: libass bezieht die Schriftgröße auf usWinAscent+usWinDescent).
  „Clean“ gibt es weiter (1–2 Wörter, Schlüsselwort farbig statt auf Balken). Keine Kästen hinter Text mehr.
- **Schriften** liegen in `cadence/fonts/` (Montserrat Black/ExtraBold, Anton, Inter Black – SIL OFL, Lizenzen in
  `cadence/fonts/lizenzen/`) und werden libass per `fontsdir` übergeben (`subtitles.fontsdir_option()`).
- **Socials** (YouTube, Twitch, TikTok, Instagram, Facebook, X, Kick, Spotify, Apple Podcasts): Plattform-Icon (ASS-Vektorzeichnung in Markenfarbe) + Handle in weißer, fetter Schrift, gleiten
  nacheinander herein; bei Masken automatisch ober- oder unterhalb der Untertitel.
- **Untertitel-Korrektur:** Im Clip-Studio (Schritt „Untertitel“, automatisch) bzw. spätestens vor dem Rendern prüft die KI die Texte der Clips im Satzzusammenhang
  (Hörfehler, Spielnamen) und bessert sie aus – Wortzeiten bleiben. Ablage: `transcript.orig.json` (Whisper),
  `korrekturen.json` (Liste), `transcript.json` (Original + Korrekturen). Im Clip-Studio (Schritt „Untertitel“): Korrekturen ansehen; von Hand in jedem Schritt:
  in der Vorschau auf den eingeblendeten Untertitel klicken und die Zeile ändern (Wort löschen, ersetzen, zusammenziehen),
  einzeln zurücknehmen, eigene ergänzen („falsch → richtig“ gilt für alle Vorkommen im Clip), „Erneut prüfen“.
  Code: `cadence/korrektur.py`.
- **Schnitt/Tempo im Renderer (Shorts):** pro Stil im Baukasten (oder von „Stil analysieren“ vorgeschlagen,
  `profile.schnitt_parameter`; von Hand gesetzte Werte überschreibt die Analyse nicht):
  - **Jump-Cuts** Aus/Sanft/Normal/Stark = Mindestpause ~0,9/0,6/0,35 s. Geschnitten wird weiterhin nur in
    gemessener Stille (`render.JUMP_LEVELS`). „Aus“ unter Schnitt → Tempo schaltet ganz ab.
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

(Zurzeit ausgeblendet, siehe `web/src/umfang.js`.)

Unter **Neu erstellen → Long-Form-Video** eine Video-Idee eingeben (Projekte danach unter **Videos → Long-Form**). Ablauf:
1. Claude schreibt ein sprechfertiges **Skript** mit Hook, Kapiteln, Beschreibung und Tags. Das Skript
   ist frei bearbeitbar.
2. **Material** wählen:
   - **Eigene Aufnahme:** das Skript einsprechen. Versprecher sind egal, einfach neu ansetzen, denn der
     letzte Take gewinnt.
   - **KI-Stimme:** die Stimme spricht das Skript, auf Wunsch als Klon deiner Stimme.
   - **Probe:** Probeschnitt ohne Stimme mit geschätzten Zeiten; fehlendes Material erscheint als Texttafel.
   - Optional eigene **Gameplay-Videos** und **Musik** (unter der Stimme leise, in Pausen lauter).
   - **Szenen** (`szenen.py`, `Szenen.jsx`): Claude teilt das Skript in Szenen und legt fest, was zu sehen ist (Kamera, Gameplay,
     Standbild). Material pro Szene: „Eigenes Material zuordnen“ (KI sichtet Kontaktbögen der eigenen Videos, Ergebnis ist ein
     Vorschlag), YouTube-Abschnitt (nur nach Klick) oder Datei. Beim Produzieren werden die Szenen über den Wortlaut auf den Ton
     gelegt. Unveränderte Einstellungen kommen aus `work/szenen/`. Ohne Szenenplan laufen die Videos reihum.
   - **Vorschau bauen lassen** („Skript passt, Vorschau bauen“ / „KI wählt alles aus“, `material.py`): Szenenplan, YouTube-Material, Selbstkontrolle
     und Ton in einem Zug, ohne zu rendern. Bei der Selbstkontrolle sieht sich Claude Bilder aus jedem Abschnitt an, tauscht Unpassendes
     einmal aus und markiert, wo es unsicher bleibt. Kamera-Szenen bekommen ohne Aufnahme ein Ersatzbild.
   - **Feedback-Schleife** (`feedback.py`, `Feedback.jsx`): beim Skript und im Studio, jeweils vor dem Rendern. Anmerkungen an der Stelle
     sammeln, abschicken, die KI ändert Material, Ausschnitt, Text, Grafiken oder Szenen und antwortet, was nicht geht. Die letzte Runde
     lässt sich zurücknehmen. ElevenLabs spricht nach Textänderungen nur die geänderten Abschnitte neu.
   - **Musik** (`musik.py`): Beim Bauen der Vorschau teilt die KI das Video in kurze Musikstellen (höchstens 45 s), sucht dazu auf YouTube und lädt
     nur die gewählten Tonspuren. Freigegebene Musik wird bevorzugt, unklare Fälle sind im Studio markiert, Quellen und verlangte Nennungen
     landen in der Videobeschreibung. Leiser unter Sprache, lauter in Pausen. Eine eigene Musikdatei ersetzt die Suche.
   - **Grafiken** (`cadence/grafik/`, `GrafikEditor.jsx`): Kapitelkarte, Zähler, Fortschritt, Liste, Spiel, Platin-Trophäe. Die KI schlägt sie
     sparsam im Szenenplan vor; Grafiken mit Zahlen, die nicht im Skript stehen, werden verworfen. Live-Vorschau und Render nutzen dasselbe
     HTML. Rendern über HyperFrames, **einmalig einrichten:** `cd cadence/grafik && npm ci` (Node 22+, Chrome). Ohne das (auch in der
     installierten Windows-Version) entstehen Videos ohne Grafiken, Kapitel dann als einfacher Text.
   - **Studio** (`schnitt.py`, `LongStudio.jsx`, „Im Studio öffnen“): Live-Vorschau ohne Rendern, Zeitachse, Szene für Szene Material tauschen,
     Ausschnitt verschieben, Grafik ändern, teilen, verbinden, rückgängig. Zeiten und Einstellungen kommen aus denselben Funktionen
     wie beim Rendern. „Ton vorbereiten“ schneidet nur den Ton, vorher sind die Zeiten geschätzt. Gerendert wird in Teilen
     (`work/szenen/`, `work/teile/`): Nach einer Änderung werden nur die betroffenen Teile neu kodiert.
   - **Notizen fürs Skript:** Die KI erfindet keine Erlebnisse, sondern stellt Rückfragen; Notizen fließen bei „Neu schreiben“ ein.
3. **Produzieren:** Die Aufnahme wird transkribiert und Satz für Satz mit dem Skript abgeglichen. Beste
   Takes und Reihenfolge laut Skript, Pausen gekürzt, Kapitel-Einblendungen und Untertitel. Export in
   1920×1080 mit Kapiteln für YouTube, Beschreibung und Vorschaubild. Mit „Shorts daraus machen“ geht
   das fertige Video direkt in die Shorts-Pipeline.

### KI-Stimme mit ElevenLabs (optional)

Unter **Einstellungen → KI-Stimme** den ElevenLabs-API-Schlüssel eintragen. Danach stehen die Stimmen aus deinem
ElevenLabs-Konto und eigene Klone zur Auswahl. Modell (automatisch `eleven_v4`) und Klang (Stabilität, Ähnlichkeit,
Ausdruck, Tempo) stellst du dort ein. Stimmklon und kommerzielle Nutzung erfordern mindestens das
Starter-Abo. Abgerechnet wird nach Zeichen, etwa 7.000 für ein 8-Minuten-Video. Unter
**Einstellungen → Eigene Stimmen → Stimmen vergleichen** hörst du denselben Satz in allen Stimmen.

Stimme klonen: **Einstellungen → Eigene Stimmen → Stimme klonen**. Ideal sind 1–2 Minuten, in denen du allein
und ohne Musik sprichst. Nur für die eigene Stimme oder mit Einwilligung der Person.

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
| `look.py` | Look eines Shorts (Maske, Untertitel, Schnitt, Extras) pro Video/Clip, Startformate als Maske, Schrift-Faktoren |
| `preview.py` | Daten der Live-Vorschau: Zeitachse wie der Renderer, Wörter, Caption, Socials, B-Roll, wirksamer Look |
| `caption.py` | Caption: Text-Bild für Vorschau und Render, Looks, KI-Ideen für Caption und Titel |
| `textmatch.py` | Textstellen in den Wortzeiten finden (B-Roll-Anker, Korrekturen) |
| `projects.py` | Long-Form-Pipeline: Skript, Abgleich mit der Aufnahme, Schnitt, Export |
| `szenen.py` | Long-Form-Bildregie: Szenenplan, Material zuordnen, Bildschnitt, Musik unter der Stimme, Probeschnitt |
| `schnitt.py` | Long-Form-Studio: gemerkter Tonschnitt, Vorschau-Daten, Szenen teilen/verbinden, Endmontage in Teilen |
| `material.py` | YouTube-Suche je Szene, Stelle per Vorschaubilder wählen (Claude), Abschnitt laden |
| `submotion.py` | Bewegung der Untertitel (Federkurven je Wort); gleiche Formeln in `web/src/subMotion.js` für die Live-Vorschau |
| `musik.py` | Long-Form: Musikstellen planen, YouTube-Suche, Ausschnitt, Freigabe und Nennung |
| `feedback.py` | Long-Form: Selbstkontrolle der Bilder, Feedback zu Skript und Vorschau umsetzen |
| `grafik/` | Grafik-Einblendungen: Vorlagen (HTML + GSAP), Rendern mit HyperFrames, Zeitplan, Overlay |
| `voices.py` / `elevenlabs.py` | KI-Stimme und Stimmklon über ElevenLabs |
| `audio_events.py` | Audio-Modell (CED-small, AudioSet, 22 MB, ONNX) für Lachen und Ausrufe; lädt sich beim ersten Mal selbst, läuft auf dem Prozessor. PyTorch ist nicht mehr nötig (`transformers` in `requirements.txt` kann beim nächsten Release raus, vorher sperrt eine Änderung dort die Schnell-Patches) |
| `llm.py` | umschaltbare KI: Claude-Abo (Claude Code) oder ChatGPT-Abo (Codex); Einrichtung |
| `highlights.py` | Prompt (inkl. Bait-Hook-/Retention-Regeln), JSON-Schema, Ausrichtung an Wortgrenzen |
| `reframe.py` | 9:16-Layouts, Gesichtsverfolgung, Facecam-Erkennung, Masken → ffmpeg-Filter |
| `lernen.py` | Analyse: YouTube-Zahlen, Vergleich, KI-Vorschläge, gelernte Regeln |
| `abbruch.py` | Abbruch laufender Jobs samt ihrer Programme |
| `reichweite.py` | Impressionen und Klickrate der Vorschaubilder (YouTube Reporting API) |
| `signale.py` | Analyse je Video: Herkunft, Suche, Empfehlungen; Kommentare, Texte und Vorschaubilder für die KI |
| `neuigkeiten.py` | „Was ist neu“ in der Analyse, gerechnet ohne KI |
| `kanalcheck.py` | Analyse: Zahlen fürs Dashboard, KI-Auswertung des ganzen Kanals, Themen |
| `masks.py` | Eigene Masken: Schema, Speichern, Bilder, Standbild/Vorschau, Kopie in den Job |
| `broll.py` | B-Roll-Einblendungen: Schema, Quellzeit → Short-Zeit, ffmpeg-Overlay, Ton-Mischung, KI-Vorschläge |
| `pausen.py` | Sprechpausen im Ton finden (Silero VAD aus faster-whisper, Lach-Erkennung schützt Lacher) |
| `einstieg.py` | Auto-Modus: KI entscheidet, ob eine Hook aus dem Clip vorneweg läuft |
| `bildplatz.py` | KI-Platzhalter für Bilder: Stellen finden, freien Platz wählen |
| `bildanim.py` | Bewegung der Bilder (Einfliegen, Aufzoomen) und Whoosh, gleiche Formeln wie `web/src/bildAnim.js` |
| `fuellwoerter.py` | Ähms, Füllwörter und doppelte Wörter finden, aus Schnittliste und Untertiteln nehmen |
| `einblendung.py` | Einblendungen zeichnen und animieren (gleiche Kurve für Render und Vorschau) |
| `feinschnitt.py` | KI-Feinschnitt (Schnitte nach Inhalt, Einblendungen und Zooms im Takt) und Endkontrolle des fertigen Shorts |
| `handschnitt.py` | Schnitte von Hand nachstellen, Tonspur für die Schnitt-Lupe |
| `subtitles.py` | Untertitel (Animationen jump/pop/bounce/typewriter/karaoke/minimal), Schlüsselwörter, Socials-Badges |
| `untertitel.py` | Untertitelzeilen von Hand: ergänzt, verschoben, verlängert oder entfernt |
| `folge.py` | Ganze Folge zu einem Video finden oder wählen |
| `render.py` | Bild (ffmpeg, NVENC), Ton (eigene Pegelung), Bait-Hook mit Überblendung, Jump-Cuts in gemessener Stille (Stärke aus dem Stil), Punch-in-Zooms, Fortschrittsbalken, Socials |
| `pipeline.py` | Gesamtablauf und Export |
| `jobs.py` | Job-Verwaltung und Warteschlange für die Weboberfläche |
| `api.py` | REST-API (FastAPI) und Auslieferung der Oberfläche |
| `posts.py` | Veröffentlichungen und Planer (Hintergrund-Thread) |
| `youtube.py` / `tiktok.py` / `meta.py` | Login und Upload je Plattform (`meta.py` = Instagram und Facebook) |
| `downloader.py` | YouTube-Download per yt-dlp in den Upload-Ordner; B-Roll: YouTube-Suche + Download nur eines Abschnitts nach `data/broll/` |
| `patch.py` | Schnell-Patches aus dem Testkanal einspielen und zurücknehmen (hochladen: `installer/patch.py`) |
| `update.py` | Updates der installierten Windows-Version aus der App (Ablauf: `docs/INSTALLER.md`) |
| `twitch.py` | Twitch-VODs auflisten, Anmeldung für Abo-VODs (Token nur in `data/secrets/twitch.json`), Merkliste geladener VODs |
| `accounts.py` | Zugangsdaten (`data\secrets`) und Einstellungen |
| `web/` | React-Oberfläche (Vite) |

Hinweis: Ton wird bewusst in Python gepegelt statt mit ffmpegs `loudnorm`. Der Filter hängt in
ffmpeg 9.1 reproduzierbar, sobald er im selben Durchlauf mit Bildfiltern läuft.

## Nächste Phasen

2. ~~Web-Dashboard~~ ✓ (Planung kommt mit dem Upload)
3. ~~Upload zu YouTube Shorts und TikTok~~ ✓
4. Mehr Automatik: ~~Pausen/Füllwörter schneiden~~ ✓, aktive Sprechererkennung, B-Roll, Musik
5. ~~Stil-Lernen~~ ✓ · ~~Long-Form-Pipeline mit Stimmklon~~ ✓ · ~~Retention (Bait-Hook, Jump-Untertitel, Socials)~~ ✓ · ~~YouTube-Download~~ ✓

Offene Punkte und Projektstand: siehe [projects/cadence-app.md](projects/cadence-app.md).

### Erkenntnisse aus den Tests

- Whisper-Wortzeiten sind für Schnitte zu ungenau: in „Lücken“ wird teils noch gesprochen. Jump-Cuts schneiden deshalb
  nur, wo der Ton wirklich leise ist (−18 dB unter der Sprachlautstärke, Spielsound läuft immer mit).
- Effektebenen, die bei jedem Wort an- und ausgehen (Glow), wirken im Player wie Flackern – vermeiden.
- ffmpeg 9.1: `drawbox` mit Zeitausdruck `t` scheitert → Fortschrittsbalken als `overlay` mit `eval=frame`.
