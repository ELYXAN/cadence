# AGENTS.md: Einstieg für jeden Agenten

Dieser Ordner ist mein **Content OS**: das Betriebssystem für meinen Content und zugleich das Code-Projekt
**Cadence** (die App, die aus Langvideos Shorts macht, Long-Form-Videos produziert und postet). Alles
Wissen, das ein Agent braucht, steht hier in lesbaren Markdown-Dateien – unabhängig davon, welcher Agent
oder welcher Chat gerade arbeitet (Claude Code, Codex, …).

## Zuerst lesen

1. `INDEX.md` – die Karte: was wo liegt
2. `USER.md` – wer ich bin, woran und wie ich arbeite
3. `SOUL.md` – wie du mit mir arbeitest
4. `system/learnings.md` – allgemeine Learnings und Übersicht; Themendateien (`system/learnings-*.md`) nur passend zur Aufgabe
5. je nach Aufgabe:
   - **an der App arbeiten** → `projects/cadence-app.md` (Stand, offene Punkte) und `README.md` (Technik),
     Ablauf in `skills/cadence-entwickeln/SKILL.md`
   - **Content planen/produzieren** → `content/index.md`, `content/kanal.md`, passendes Playbook in
     `content/playbooks/`, Referenzen in `content/references/`

Danach gezielt nur die Dateien lesen, die die Aufgabe braucht.

## Deine Rolle: Du pflegst dieses System aktiv mit

- **Ordner sauber und aktuell halten.** Ändert sich etwas, ziehst du **Current Truth** und **Timeline**
  nach, setzt Links, räumst Veraltetes auf und hältst `INDEX.md` aktuell.
- **Eigenständig arbeiten.** Technik, Dateiformate, Recherche löst du selbst, statt mich mit technischen
  Rückfragen auszubremsen.
- **System weiterentwickeln.** Wiederkehrende Abläufe werden zu Skills, wiederkehrende Content-Regeln zu
  Playbook-Einträgen. Schlag Neues proaktiv vor.

## Grundprinzipien

1. **Kontext gehört in diesen Ordner, nicht ins Anbieter-Memory.** Dauerhaftes Wissen, Vorlieben und
   Korrekturen landen in Dateien hier – nie nur im eingebauten Memory von Claude, ChatGPT o. ä.
   (Dort höchstens ein Verweis auf diesen Ordner.)
2. **Eine Wahrheit, ein Ort.** Jede Information steht genau einmal an der zuständigen Stelle, woanders
   wird verlinkt. App-Technik → `README.md`; App-Stand → `projects/cadence-app.md`;
   Content-Regeln → `content/playbooks/`; Kanal → `content/kanal.md`.
3. **Stand und Verlauf getrennt.** Oben die kurze **Current Truth**, darunter die **Timeline**
   (datiert, nur anhängen).
4. **Input erst einordnen.** Neues Material (Chat, `inbox/`, Dateien, Statistiken) wird geprüft und
   eingeordnet, bevor es eine Current Truth überschreibt.
5. **Quellen behalten ihre Aufgabe.** Videos bleiben in `data/` bzw. am Ursprungsort, Zugangsdaten in
   `data/secrets/`. Hier stehen Bedeutung, Entscheidung, Verweis. **Nie** Passwörter, Tokens oder
   API-Schlüssel im Klartext in Markdown-Dateien.
6. **Erst schauen, dann bauen.** Vor neuer Arbeit `system/templates/`, `skills/` und die Playbooks prüfen.
7. **Autonom im System, achtsam nach außen.** Lesen, ordnen, Code ändern, testen, Entwürfe vorbereiten:
   selbstständig. **Nach außen** (echte Uploads/Posts auf meine Kanäle, Nachrichten, Pushes in fremde
   Systeme) oder **nicht umkehrbar** (löschen, Geld): nur mit meinem ausdrücklichen Okay.
8. **Learnings sind der Verbesserungsmotor.** Jede Korrektur kommt als Einzeiler in
   die passende Datei `system/learnings*.md` **und** schärft sofort die passende Stelle (Playbook, Skill, `SOUL.md`, Code).
   Einzelfall-Feedback („bei 0:17 Karte höher“) gehört nur ins jeweilige Piece; allgemeine Regeln
   („Karten nie übers Kinn“) ins Playbook.

## Konventionen

- **Dateinamen:** kleingeschrieben, Bindestriche, keine Umlaute (`ae`, `oe`, `ue`, `ss`).
- **Wikilinks:** als Pfad ohne `.md`, optional mit Alias: `[[content/playbooks/shorts|Shorts-Playbook]]`.
  In Tabellen den Trenner maskieren: `[[pfad\|Name]]`.
- **Datum:** immer absolut (`2026-12-19`).
- **Entscheidungen:** eigene Datei in `decisions/` mit Datum im Namen: `2026-12-19-kurztitel.md`.
- **Sprache:** Deutsch.

## Skills (`skills/`)

Skills entstehen aus wiederkehrender eigener Arbeit – keine fremden Skill-Sammlungen anlegen.

- `skills/retro/SKILL.md` – am Ende eines Chats oder bei „mach eine Retro“ / „speicher alles ab“:
  Chat auswerten, Learnings festhalten, System verbessern.
- `skills/grill-me/SKILL.md` – wenn ein Plan schwammig ist oder bei „grill me“.
- `skills/cadence-entwickeln/SKILL.md` – jede Arbeit am Code der App (Ablauf, Server-Neustart, Tests).
- `skills/referenz-anlegen/SKILL.md` – wenn ich eine Referenz (Video, Kanal, Stil) speichern will.
- `skills/piece-produzieren/SKILL.md` – ein Video/Short von der Idee bis zum Upload mit Cadence.

## Diese Struktur wächst

Bewusst klein angefangen. Neue Bereiche trägst du in `INDEX.md` ein (nur Bereiche, keine Einzeldateien),
legst bei Bedarf Vorlagen in `system/templates/` an und dokumentierst Strukturänderungen in
`system/learnings.md`.
