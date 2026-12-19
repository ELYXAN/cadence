# Referenz: ContentOS – Kalender im Dark Mode

- **Typ:** Website / App-UI
- **Link oder Datei:** `content/references/bilder/ui-contentos-kalender-dark.png`
- **Creator/Kanal:** fremdes Content-OS-Tool (Screenshot vom User)
- **Gespeichert am:** 2026-12-19

## Was genau ist daran gut?
- Cleanes, ruhiges Dark Mode: fast schwarzer, neutraler Hintergrund (kein Blaustich), feine graue Linien.
- Kaum Farbe – Farbe nur als kleine Punkte/Linien (Marke gelb/blau), dadurch wirkt alles aufgeräumt.
- Dichte, kleine Typo (13 px), klare Hierarchie über Grautöne statt über Größe.
- Sidebar mit Gruppen (Bibliothek, Wissen, Marken, Serien), Zählern rechtsbündig, Icons in Strichstärke.
- Kopfzeile: Titel + kleiner Zähl-Badge links, Suche (⌘K), Segment-Umschalter, Filter rechts.
- Kalender-Monatsansicht mit kompakten Einträgen (Uhrzeit, Plattform-Icon, Titel) und „+1 weitere“.

## Übertragbar auf
- Cadence-Oberfläche (Design-System `web/src/styles.css`), siehe [[content/references/ui-shadcn|shadcn/ui]].
- Umgesetzt 2026-12-19: Content-Kalender in Cadence → „Planung“ (`web/src/components/Calendar.jsx`).

## Bausteine
- Farben: Hintergrund ~#09090b, Flächen ~#111113, Linien ~#27272a, Text #fafafa / #a1a1aa / #71717a.
- Formen: Radius 6–8 px, 1-px-Rahmen statt Schatten, keine Verläufe/Glows.
- Navigation: 30-px-Zeilen, aktive Zeile = leicht hellere Fläche, Zähler rechts in Grau.
- Akzent: nur punktuell (Status-Punkte, Linie links an Einträgen).
