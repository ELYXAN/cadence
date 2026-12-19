# 2026-12-19: Eigene Masken pro Szene statt nur fester Layout-Presets

**Entscheidung:** Cadence bekommt einen Masken-Editor. Eine Maske ist ein benanntes 9:16-Layout für eine
bestimmte Quelle/Szene (z. B. ein Stream-Overlay): Ausschnitte aus dem Querformat frei aufs Hochformat setzen,
Hintergrund (unscharf/Farbe/Bild), eigene Bilder/Logos, Untertitel-Position. Zielformat bleibt 9:16, Ausschnitte
sind fest (kein Tracking). Beim Anlegen eines Jobs wird die Maske samt Bildern in den Job kopiert.

**Warum:** Die vier Presets (Gesicht, Gaming, Mitte, ganzes Bild) passen nicht zu jedem Overlay – bei Kilodawes
Trophy Hour sitzen Cam, Trophäenliste und Chat an festen Stellen, die die Automatik nicht kennt. Feste Ausschnitte
reichen dafür, weil sich das Overlay nicht bewegt. Kopie im Job: sonst würde eine spätere Änderung an der Maske
alte Jobs still verändern (gleiche Lehre wie beim Stil „Standard“).

**Verworfene Alternativen:** Masken pro Zielformat (9:16/1:1/4:5) – vom User nicht gebraucht. Gesichtsverfolgung
pro Ausschnitt – erst später, wenn feste Ausschnitte nicht reichen. Ecken/Rahmen pro Ausschnitt – vom User nicht
gewählt.

**Betrifft:** projects/cadence-app
