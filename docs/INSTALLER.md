# Installer bauen und veröffentlichen

1. Version in `cadence/__init__.py` erhöhen (`MAJOR.MINOR.PATCH`; nur eine höhere Nummer ersetzt die alte Installation).
2. `.venv\Scripts\python installer\build.py` → `build\Cadence-<version>.msi`. Danach `--schnell`, wenn sich keine Python-Pakete geändert haben.
3. Testen (unten), committen, dann mit Okay: `gh release create v<version> build\Cadence-<version>.msi --title … --notes-file …`.
   GitHub erlaubt höchstens 2 GB pro Datei.

**Aufbau:** `installer/build.py` stellt `build/Cadence/` zusammen (Python „embeddable“, Pakete in den Versionen der `.venv`,
NVIDIA-Bibliotheken, ffmpeg, App, Oberfläche), `installer/Cadence.cs` ist das Startprogramm (Symbol neben der Uhr, startet den Server
unsichtbar), `installer/cadence.wxs` die Installer-Beschreibung (WiX 3.14, kein .NET-SDK nötig). In den Installer kommen nur Dateien, die
Git nicht ignoriert, also nie `data/` oder Zugangsdaten.

**Pfade der installierten Version:** Programm `%LOCALAPPDATA%\Programs\Cadence`, Daten `%LOCALAPPDATA%\Cadence\data`, Referenzen
`%LOCALAPPDATA%\Cadence\content` (über `CF_DATA_DIR`, `CF_CONTENT_DIR`). Playbooks und Kanal-Profil kommen aus dem Programmordner
und werden mit Updates erneuert. Neuer Code darf nie in `PROJECT_ROOT` schreiben.

**Testen neben dem eigenen Cadence:** `CADENCE_PORT=8011`, `CADENCE_QUIET=1` (öffnet keinen Browser) und `CADENCE_HOME=<Testordner>` setzen.
