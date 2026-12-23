---
name: retro
description: Wertet einen Chat aus, pflegt system/learnings.md und verbessert Playbooks, Skills, Projektdateien oder Regeln im Content OS. Nutzen am Ende eines Chats, vor Kontext-Ende oder wenn ich sage „mach eine Retro“ / „speicher alles ab“.
---

# Retro

1. Geh den Chat durch: Was ist neu, was wurde gebaut, entschieden, korrigiert? Wo gab es Reibung?
2. Ordne jeden Punkt genau einem Ort zu (nichts doppelt):
   - App-Stand → `projects/cadence-app.md` (Current Truth + Timeline)
   - Technik/Bedienung der App → `README.md` / `docs/`
   - allgemeine Content-Regel → `content/playbooks/…`
   - Kanal-Infos → `content/kanal.md`; über mich → `USER.md`; Zusammenarbeit → `SOUL.md`
   - Entscheidung mit Begründung → `decisions/JJJJ-MM-TT-titel.md`
   - Korrektur/Lehre → passende Themendatei laut `system/learnings.md` (mit „was im System geändert“)
   - wiederkehrender Ablauf → neuer oder geschärfter Skill
3. Prüf die Learnings (`system/learnings*.md`) auf wiederkehrende Muster, die eine Regel oder einen Skill rechtfertigen.
4. Zeig mir eine kurze Liste: was wohin geschrieben wird, welche Verbesserung du ableitest.
5. Nach meinem Okay umsetzen. (Sage ich direkt „speicher alles ab“, gilt das als Okay.)
6. Prüfen, ob `INDEX.md` und das Skill-Verzeichnis in `AGENTS.md` noch stimmen.
7. **Backup:** Änderungen committen und ins private Repo pushen (`git add -A`, Commit mit kurzer Zusammenfassung, `git push`).
   Vorher `git status` prüfen: keine Dateien aus `data/`, keine Zugangsdaten. Repo muss privat bleiben.
