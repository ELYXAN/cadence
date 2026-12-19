# 2026-12-19: Oberfläche im cleanen Dark Mode nach shadcn/ui

**Entscheidung:** Das Design-System von Cadence (`web/src/styles.css`) folgt shadcn/ui, Theme „zinc“, dark:
neutrale Grautöne (#09090b / #18181b / #27272a), 1-px-Rahmen statt Schatten, keine Verläufe oder Glows,
Primär-Button weiß mit schwarzer Schrift, Radius 6–10 px, 13–13,5-px-Typo. Ein Akzent (Orange #f97316)
nur punktuell (Punkte, Auswahl-Linie, Logo-Balken). Logo monochrom (weißes Quadrat, dunkle Balken).
Löst den Orange→Pink-Verlauf aus [[decisions/2026-12-19-name-cadence]] ab.

**Warum:** Wunsch des Users nach einem ruhigeren, professionellen Look; Referenzen
[[content/references/ui-shadcn|shadcn/ui]] und [[content/references/ui-contentos-kalender-dark|ContentOS-Kalender]].

**Verworfene Alternativen:** shadcn/Tailwind als Bibliothek einbauen – zu viel Umbau für reinen Look;
Tokens und Komponenten-Stile werden stattdessen in der bestehenden CSS nachgebildet.

**Regel:** Keine nativen Browser-Picker (Datum/Uhrzeit) – stattdessen `web/src/components/Pickers.jsx`.

**Betrifft:** [[projects/cadence-app]]
