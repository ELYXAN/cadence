# Windows-Installer (.msi)

**Datum:** 2026-12-23 · **Status:** gebaut

**Entscheidung:** Cadence gibt es als `.msi` für Kilodawe. Alles steckt in einer Datei (Python, Pakete, NVIDIA-Bibliotheken, ffmpeg),
Installation pro Benutzer ohne Adminrechte, Daten getrennt vom Programm in `%LOCALAPPDATA%\Cadence`.

**Warum so:** Kilodawe soll nichts von Hand einrichten. Claude Code kommt nicht mit, weil es ein eigenes Konto braucht und sich selbst
aktualisiert; das Startprogramm bietet die Installation an. PyTorch (4 GB) fehlt, damit die Datei unter das GitHub-Limit von 2 GB passt.

**Offen:** nicht signiert (Windows warnt), keine automatischen Updates.

**Betrifft:** [[projects/cadence-app]], `docs/INSTALLER.md`, `docs/INSTALLATION.md`
