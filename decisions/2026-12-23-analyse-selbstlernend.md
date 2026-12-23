# Analyse: aus den eigenen Shorts lernen

**Datum:** 2026-12-23 · **Status:** gebaut (YouTube), noch nicht mit echtem Kanal getestet

**Entscheidung:** Neues Menü „Analyse“. Cadence holt täglich die Zahlen der eigenen YouTube-Shorts, vergleicht Merkmale, die KI
macht Vorschläge, der User übernimmt oder lehnt ab. Übernommene Regeln gehen in jeden Shorts-Prompt, ihre Wirkung wird nachgeprüft.

**Erfolg** = Aufrufe (60 %) und Zuschauerbindung (40 %), jeweils Rang im Kanal. Aufmerksamkeit ist das Mittel, Ziel bleibt Twitch.

**Leitplanken**
- Fair vergleichen: Aufrufe der ersten 7 Tage, erst ab 10 Tagen Alter. Bindung gegen ähnlich lange Videos, nicht „% angesehen“ (bevorzugt kurze).
- Wie sicher etwas ist, rechnet der Code (Permutationstest, streng), nie die KI.
- Keine Regel ohne Klick des Users – sonst lernt das System aus Zufällen.
- Was die Text-KI nicht steuert (Look, Posting-Zeit), ist ein Merksatz für den User.
- Pro Kanal eigene Datei: Testkanal und echter Kanal vermischen sich nicht.

**Später:** erst wenn etwa 20 YouTube-Shorts ausgewertet sind: Instagram (Absprung in 3 s, Wiedergabezeit) und TikTok (nur
Aufrufe/Likes/Shares) als Vergleich pro Clip, jede Plattform nur mit sich selbst. Facebook eher nicht. Der Bauplan wird schon
jetzt bei Uploads auf allen Plattformen gespeichert.

**Betrifft:** [[projects/cadence-app]], [[content/kanal]], [[content/playbooks/shorts]]
