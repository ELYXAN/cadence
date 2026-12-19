---
name: cadence-entwickeln
description: Ablauf für jede Arbeit am Code der App Cadence – Feature bauen, Fehler beheben, testen, ausliefern. Nutzen, sobald Code in cadence/ oder web/ geändert wird.
---

# Cadence entwickeln

1. **Einlesen:** `projects/cadence-app.md` (Stand, offene Punkte), relevante Abschnitte in `README.md`,
   passende Learnings in `system/learnings.md` (ffmpeg-Fallen usw.), bei Content-Features das Playbook.
2. **Bauen:** Backend in `cadence/`, Oberfläche in `web/src/`. Frontend danach mit
   `npx vite build` im Ordner `web` bauen.
3. **Vor jedem Server-Neustart prüfen**, dass nichts läuft: `/api/jobs` und `/api/projects` dürfen nur
   „fertig“, „skript“ oder „unbekannt“ melden – der User testet oft parallel. Neustart über die
   Preview-Konfiguration „cadence-web“ (Port 8000). Gehört Port 8000 einem Server, den du nicht gestartet
   hast (Kommandozeile prüfen), nicht beenden – stattdessen „cadence-web-test“ (Port 8001) nutzen und dem
   User sagen, dass er Cadence für die neue Version neu starten muss.
   Ein per Vorschau gestarteter Server wird von der App beendet, wenn der Chat-Zug endet – am Ende dem User sagen,
   dass er Cadence über `Cadence starten.cmd` (neu) startet.
4. **Echt testen:** an vorhandenen Jobs in `data/jobs/` (z. B. trophaeenjagd-…, podcast_test, obs_test –
   die Pokémon-Jobs waren nur technische Tests, nicht Kilodawes Content). Bei Render-Änderungen Standbilder ziehen und ansehen, ASS-Datei prüfen.
   Ergebnis-Clip an den User schicken – er beurteilt visuell.
5. **Oberfläche prüfen** im Browser (neue Elemente vorhanden, keine Konsolenfehler).
   Planung/Upload-UI nie mit echten Posts testen (YouTube lädt beim Einplanen sofort hoch): `fetch`
   für `/api/posts` im Browser abfangen und Beispieldaten einspielen.
6. **Nachziehen:** `projects/cadence-app.md` (Stand + Timeline), `README.md` bei neuen Funktionen,
   Learnings bei Stolpersteinen, Playbook falls eine Content-Regel betroffen ist.
7. **Nach außen** (echter Upload, Push, Nachricht) nur mit ausdrücklichem Okay.
