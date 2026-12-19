# 2026-12-19: Content OS wird ins bestehende Projekt integriert, kein Neustart

**Entscheidung:** Die PersonalOS-Struktur (AGENTS.md, INDEX, USER/SOUL, system/, skills/, decisions/)
wird als „Content OS“ direkt in den Cadence-Projektordner eingebaut. Code bleibt, wo er ist.
Wissen aus dem Claude-Memory wandert in diese Dateien; das Anbieter-Memory enthält nur noch einen Verweis.

**Warum:** Das OS ist eine Wissensschicht aus Markdown-Dateien – es braucht keinen leeren Ordner, um zu
greifen. Ein Neustart hätte funktionierenden, getesteten Code ohne Gewinn neu aufgesetzt. Cadence ist
selbst das Werkzeug des Content OS, beides gehört zusammen. Vorbild-Ansatz („Content Room“): eigener
Ordner pro Themenbereich, getrennt vom persönlichen OS – das ist hier erfüllt.

**Verworfene Alternativen:** Komplett neu anfangen; Content OS als separater Ordner neben dem Code
(wäre sinnvoll, falls später ein privates PersonalOS dazukommt – dann dieses hier verlinken).

**Betrifft:** [[projects/cadence-app]]
