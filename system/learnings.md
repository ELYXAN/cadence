# Learnings

Der **Verbesserungsmotor**: Was aus Korrekturen und Zusammenarbeit gelernt wurde – und was sich dadurch
im System geändert hat. Wird vor allem über `skills/retro/SKILL.md` gepflegt. Nur anhängen.

**Nach Themen geteilt – nur die Datei lesen, die zur Aufgabe passt** (oder gezielt darin suchen):

| Datei | Themen |
|---|---|
| `system/learnings-render.md` | ffmpeg, Untertitel (libass), Ton, Stimme, Transkript, KI-Aufrufe |
| `system/learnings-ui.md` | UI, Clip-Studio, Vorschau, Server, Tests, Konten/Planung |
| `system/learnings-content.md` | Hooks, Captions, Untertitel-Geschmack, Referenzen, Motion Graphics |

Format: `- JJJJ-MM-TT | Was gelernt | Warum | Was im System geändert`. Neue Einträge in die passende Themendatei;
hier unten steht nur, was für jede Arbeit gilt.

## Allgemein (Zusammenarbeit & System)

- 2026-12-19 | Kontext lag im Claude-Memory statt im Projekt | neue Chats/andere Agenten hatten ihn nicht | Content OS eingerichtet, Memory nur noch Verweis ([[decisions/2026-12-19-content-os-integrieren]])
- 2026-12-19 | Antworten kurz, scanbar, Essenz zuerst; Rückfragen erwünscht | Wunsch des Users | SOUL.md „Antworten“
- 2026-12-19 | Ohne Backup wäre bei Datenverlust alles weg | Wunsch des Users | privates GitHub-Repo; Retro committet und pusht automatisch (skills/retro)
- 2026-12-19 | Sammel-Features nach dem echten Arbeitsablauf schneiden: der User sammelt pro Creator, nicht pro Video | „ein Eintrag pro Video“ war doppelte Arbeit | Referenzen = Ordner mit vielen Links/Bildern, Metadaten einmal pro Ordner ([[decisions/2026-12-19-referenz-board]])
- 2026-12-19 | Erst günstig zeigen, dann teuer rendern | Wunsch des Users nach Storyboard vor dem Schnitt | storyboard.py: gleiche Schnittlogik wie render, nur Einzelbilder; Einzelbilder per Sprung (0,3 s) statt Durchlauf über den Clip (60 s → 6 s)
- 2026-12-23 | Nach einem Feature war der Kontext zu zwei Dritteln voll: ganze Code-Dateien, alle Learnings und die komplette Timeline gelesen | Frage des Users | Learnings nach Themen geteilt, alte Timeline ins Archiv, Lese-Regel in [[skills/cadence-entwickeln/SKILL]]
