# Cadence installieren

**Du brauchst:** Windows 10 oder 11 (64 Bit), etwa 5 GB Platz plus Platz für deine Videos, Internet und ein Claude-Abo.
Eine NVIDIA-Grafikkarte ist sehr zu empfehlen: Ohne sie dauern Transkript und Rendern deutlich länger.

1. Die Datei `Cadence-….msi` herunterladen und doppelklicken.
2. Windows warnt vor einem unbekannten Herausgeber, weil der Installer nicht signiert ist:
   **Weitere Informationen → Trotzdem ausführen**. Nur machen, wenn die Datei direkt von uns kommt.
3. Durchklicken. Adminrechte sind nicht nötig. Am Ende startet Cadence und öffnet sich im Browser.
4. Beim ersten Start fragt Cadence nach **Claude Code** (damit sucht die KI die besten Stellen). Mit **Ja** wird es von
   claude.ai installiert, danach meldest du dich im Browser mit deinem Claude-Konto an.
5. In Cadence unter **Einstellungen** YouTube, TikTok, Instagram und Facebook verbinden (Anleitung: `EINRICHTUNG.md`).

**Gut zu wissen**
- Cadence sitzt als Symbol neben der Uhr (evtl. hinter dem kleinen Pfeil). Rechtsklick: öffnen, Claude einrichten, beenden.
- Für geplante Posts auf TikTok, Instagram und Facebook müssen PC und Cadence laufen.
- Beim ersten Video lädt Cadence einmalig das Spracherkennungs-Modell (etwa 1,6 GB). Das dauert ein paar Minuten.
- **Deine Daten** (Videos, Clips, Einstellungen, Zugangsdaten) liegen in `%LOCALAPPDATA%\Cadence`. Sie bleiben bei Updates und
  auch nach dem Deinstallieren erhalten. Den Unterordner `data\secrets` nie weitergeben.
- **Update:** neue `.msi` einfach drüber installieren. Vorher warten, bis nichts mehr rendert oder hochlädt.
- **Problem?** Rechtsklick aufs Symbol → „Protokoll öffnen“ und die Datei schicken.

**Fehlt gegenüber der Entwicklerversion:** Lachen und Jubel erkennt Cadence nur aus dem Text statt aus dem Ton, und der lokale
Stimmklon ist nicht dabei (beides bräuchte mehrere GB extra).
