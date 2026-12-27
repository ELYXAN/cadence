# Cadence installieren

**Du brauchst:** Windows 10 oder 11 (64 Bit), etwa 5 GB Platz (mit NVIDIA-Karte etwa 4 GB mehr) plus Platz für deine Videos, Internet und ein Claude-
oder ChatGPT-Abo.
Eine NVIDIA-Grafikkarte ist sehr zu empfehlen: Ohne sie dauern Transkript und Rendern deutlich länger.

1. Die Datei `Cadence-….msi` herunterladen und doppelklicken.
2. Windows warnt vor einem unbekannten Herausgeber, weil der Installer nicht signiert ist:
   **Weitere Informationen → Trotzdem ausführen**. Nur machen, wenn die Datei direkt von uns kommt.
3. Durchklicken. Adminrechte sind nicht nötig. Am Ende startet Cadence und öffnet sich im Browser.
4. In Cadence unter **Einstellungen → KI** Claude oder ChatGPT wählen und „Installieren und anmelden“ klicken. Es öffnet sich ein
   Fenster, danach meldest du dich im Browser mit deinem Konto an. Das normale Abo reicht, ein API-Schlüssel ist nicht nötig.
5. In Cadence unter **Einstellungen** YouTube, TikTok, Instagram und Facebook verbinden (Anleitung: `EINRICHTUNG.md`).

**Gut zu wissen**
- Cadence sitzt als Symbol neben der Uhr (evtl. hinter dem kleinen Pfeil). Rechtsklick: öffnen, KI einrichten, beenden.
- Für geplante Posts auf TikTok, Instagram und Facebook müssen PC und Cadence laufen.
- **NVIDIA-Karte?** Dann bietet Cadence auf der Übersicht einmalig 1,2 GB Zusatzdateien an. Damit läuft die Transkription auf der
  Grafikkarte und deutlich schneller. Ohne sie rechnet der Prozessor.
- Beim ersten Video lädt Cadence einmalig das Spracherkennungs-Modell (etwa 1,6 GB). Das dauert ein paar Minuten.
- **Deine Daten** (Videos, Clips, Einstellungen, Zugangsdaten) liegen in `%LOCALAPPDATA%\Cadence`. Sie bleiben bei Updates und
  auch nach dem Deinstallieren erhalten. Den Unterordner `data\secrets` nie weitergeben.
- **Wenig Platz auf C:?** Unter **Einstellungen → Speicher** ziehst du Videos, Shorts und die Spracherkennung auf eine andere Festplatte um, auch
  eine externe (am besten NTFS oder exFAT). Danach dort auf „Alte Kopien löschen“ klicken, erst dann wird C: frei. Zugangsdaten und Einstellungen
  bleiben auf dem PC. Fehlt die Festplatte beim Start, wartet Cadence, bis sie wieder angeschlossen ist.
- **Update:** Unten links erscheint „Update …“, sobald es eine neue Version gibt: laden, einspielen, fertig (**Einstellungen → Updates**).
  Falls dort ein Update-Schlüssel verlangt wird: bei uns melden. Von Hand geht es weiter mit der neuen `.msi`, einfach drüber installieren.
- **Testversionen:** Unter Einstellungen → Updates lassen sich neue Änderungen sofort ausprobieren. Zurück geht es dort oder per Rechtsklick auf das
  Symbol → „Testversion zurücknehmen“.
- **Problem?** Links unten „Live-Log“ öffnen, „Log kopieren“ und uns schicken. Startet Cadence nicht: Rechtsklick aufs Symbol → „Protokoll öffnen“ und die Datei schicken.

**Fehlt gegenüber der Entwicklerversion:** Lachen und Jubel erkennt Cadence nur aus dem Text statt aus dem Ton
(bräuchte mehrere GB extra).
