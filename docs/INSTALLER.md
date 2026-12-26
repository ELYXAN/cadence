# Installer bauen und veröffentlichen

1. Version in `cadence/__init__.py` erhöhen (`MAJOR.MINOR.PATCH`; nur eine höhere Nummer ersetzt die alte Installation).
2. Committen und pushen, dann `gh workflow run installer.yml`. GitHub baut die `.msi` auf Windows, installiert sie über den letzten Release,
   startet Cadence, rendert einen Test-Short (`installer/pruefung.py`) und legt einen Release-**Entwurf** an (ein älterer Entwurf derselben Version wird ersetzt).
   Das Update aus der App testet er nur, wenn sich Installer, `update.py`, `patch.py`, `cli.py` oder der Workflow seit dem letzten Release geändert haben
   (spart knapp 6 Minuten); erzwingen mit `-f update_test=true`. Dazu gehört auch der Test der Schnell-Patches (`installer/pruefung_patch.py`).
   Während des Laufs nichts am Workflow pushen, sonst verweigert GitHub den Release (403).
3. Mit Okay veröffentlichen: `gh release edit v<version> --draft=false --latest --notes-file …`. GitHub erlaubt höchstens 2 GB pro Datei.

Paketversionen stehen in `installer/versionen.txt` (aus der Entwicklung: `uv pip freeze`, bei Paket-Updates erneuern).
Von Hand unter Windows: `.venv\Scripts\python installer\build.py` → `build\Cadence-<version>.msi`, danach `--schnell`, wenn sich keine
Python-Pakete geändert haben.

**Aufbau:** `installer/build.py` stellt `build/Cadence/` zusammen (Python „embeddable“, Pakete in den Versionen der `.venv`,
ffmpeg „essentials“, App, Oberfläche), `installer/Cadence.cs` ist das Startprogramm (Symbol neben der Uhr, startet den Server
unsichtbar), `installer/cadence.wxs` die Installer-Beschreibung (WiX 3.14, kein .NET-SDK nötig). In den Installer kommen nur Dateien, die
Git nicht ignoriert, also nie `data/` oder Zugangsdaten.

**NVIDIA-Bibliotheken** (cuBLAS, cuDNN, 1,2 GB) sind nicht im Installer. `cadence/gpu.py` erkennt eine NVIDIA-Karte und bietet sie zum Laden an
(Übersicht, Einstellungen → Grafikkarte): feste Dateien von PyPI mit SHA-256, abgelegt in `%LOCALAPPDATA%\Cadence\nvidia`, Updates lassen sie
unberührt. Bei einer neuen ctranslate2-Version prüfen, ob `WHEELS` noch passt, und `VERSION` mit ändern. Whisper immer über `gpu.whisper()` öffnen: Fehlen
die Dateien, bricht Whisper sonst erst mitten in der Transkription ab.

**Updates aus der App** (`cadence/update.py`, ab der ersten Version mit dieser Funktion): Cadence fragt den neuesten veröffentlichten Release ab,
lädt die `.msi`, vergleicht sie mit der SHA-256 von GitHub und beendet sich mit Code 42. `Cadence.cs` startet dann den Installer und Cadence neu.
Der Release-Text erscheint in der App (bis „**Installieren …“ bzw. „SHA-256“). Das Repo ist seit 2026-12-25 öffentlich, ein Schlüssel ist nicht nötig. Wäre es wieder privat, bräuchte jede Installation einen
Lese-Schlüssel: GitHub → Settings → Developer settings → Fine-grained tokens, nur `ELYXAN/cadence`, nur „Contents: Read-only“. Er erlaubt auch das
Lesen des Quellcodes und läuft ab. Liegen die Releases in einem öffentlichen Repo, reicht es, `REPO` in `update.py` zu ändern.

**Schnell-Patches (Testkanal)**, ab 0.5.1: `.venv/bin/python installer/patch.py "Was ist neu"` baut die Oberfläche, packt `cadence/`, `content/` und
`web/dist` (rund 2 MB), startet sie probeweise und lädt sie in den Vorab-Release `testkanal`. Auch nicht committete Änderungen gehen mit; das Repo ist
öffentlich, also nur mit Okay hochladen. Wer **Einstellungen → Updates → Testversionen anbieten** eingeschaltet hat, sieht den Patch nach spätestens
30 Sekunden und spielt ihn per Klick ein. Patches liegen in `%LOCALAPPDATA%\Cadence\patch\<Nr>`, `installer/start.py` wählt beim Start den passenden aus.
Kommt der Server damit nicht hoch, startet `Cadence.cs` ihn neu und `start.py` nimmt die Version davor. Notausgang ohne Oberfläche: Rechtsklick auf das
Symbol → „Testversion zurücknehmen“. Ein Patch gilt nur für den neuesten Release, nach einem Update läuft wieder die installierte Version.
Geänderte Pakete, ffmpeg, `Cadence.cs` oder `start.py` brauchen einen neuen Installer, `patch.py` bricht dann ab.

**Pfade der installierten Version:** Programm `%LOCALAPPDATA%\Programs\Cadence`, Daten `%LOCALAPPDATA%\Cadence\data`, Referenzen
`%LOCALAPPDATA%\Cadence\content` (über `CF_DATA_DIR`, `CF_CONTENT_DIR`). Playbooks kommen aus dem Programmordner
und werden mit Updates erneuert. Das Kanal-Profil (`content\kanal.md`, optional) legt jeder selbst in den Datenordner, es ist nicht im Repo. Neuer Code darf nie in `PROJECT_ROOT` schreiben.

**Testen neben dem eigenen Cadence:** `CADENCE_PORT=8011`, `CADENCE_QUIET=1` (öffnet keinen Browser) und `CADENCE_HOME=<Testordner>` setzen.
