# 2026-12-19: App-Struktur nach Arbeitsablauf + Clip-Studio

**Entscheidung:** Die Oberfläche folgt dem Weg *Material rein → bearbeiten → freigeben → veröffentlichen*:

- Seitenleiste: **Neu erstellen** · Übersicht · **Videos** (Shorts und Long-Form unter einer Kategorie, als Tabs) ·
  Planung · Gruppe **Gestaltung** (Stile, Masken, Referenzen) · unten **Einstellungen** (Konten, Shorts-Standards,
  Stimmen). Keine Job-Liste mehr in der Seitenleiste – Jobs stehen unter „Videos“.
- **Neu erstellen** ist der eine Einstieg für beide Formate (Shorts aus langem Video / Long-Form aus einer Idee).
- **Clip-Studio** als ganze Seite (`#/job/<id>/clip/<n>`) ersetzt die beiden Schubladen „Storyboard“ und
  „Bearbeiten“: links die Clips des Jobs, in der Mitte die Vorschau (Video oder Storyboard) mit Zeitleiste, rechts
  Werkzeuge als Tabs (Schnitt · Untertitel · B-Roll · Effekte · Posten), unten Verwerfen / Rendern / Freigeben und
  Weiter/Zurück.

**Nachtrag (gleicher Tag):** Clip-Studio bekommt einen eigenen Eintrag in der Seitenleiste (`#/studio`), weil es
über die Job-Seite allein nicht auffindbar war. Einstellungen sind in Tabs mit eigener Seitenleiste geteilt, damit
neue Bereiche nicht die Seite verlängern.

**Warum:** Nach vielen Einzel-Features waren die Shorts-Funktionen auf zwei Schubladen verteilt (Hook in beiden),
Werkzeuge lagen unter 15 Standbildern versteckt, Shorts hatten keinen Navigationspunkt, und Einstellungen steckten
unter „Konten“. User-Feedback: „sehr verschachtelt und versteckt“; Kalender unter „Planung“ als gutes Vorbild.

**Long-Form:** gleiche Kategorie „Videos“; das Studio-Prinzip soll später auch für Long-Form gelten, beim Editing
getrennt (eigene Werkzeuge). Vorerst bleibt die Projektansicht, nur neu eingeordnet.

**Verworfene Alternativen:** große zusammengelegte Schublade (zu wenig Platz für Vorschau + Werkzeuge
nebeneinander); Job-Liste als Schnellzugriff in der Seitenleiste (User: lieber ins passende Menü).

**Betrifft:** projects/cadence-app
