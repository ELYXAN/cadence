# Referenz: shadcn/ui – Design-System

- **Typ:** Website / UI-Design-System
- **Link oder Datei:** https://ui.shadcn.com/
- **Creator/Kanal:** shadcn
- **Gespeichert am:** 2026-12-19

## Was genau ist daran gut?
- Neutrales Zinc-Grau, Dark Mode ohne Effekte – wirkt sofort „professionell und clean“.
- Primär-Button weiß mit schwarzer Schrift, sekundär = dunkle Fläche mit Rahmen, Ghost ohne Rahmen.
- Einheitliche Bausteine (Button, Badge, Card, Input, Tabs, Switch) mit gleichen Radien und Höhen.
- Fokus-Ring dezent grau statt farbig.

## Übertragbar auf
- Cadence-Oberfläche: Tokens und Komponenten in `web/src/styles.css` folgen shadcn (Theme „zinc“, dark).
- Zusammen mit [[content/references/ui-contentos-kalender-dark|ContentOS-Kalender]] die Stilvorgabe.

## Bausteine
- Tokens (dark, zinc): background #09090b, card #09090b/#111113, muted #27272a, border #27272a,
  foreground #fafafa, muted-foreground #a1a1aa, primary #fafafa auf #18181b, destructive #ef4444.
- Radius: 0.5rem (8 px), kleine Elemente 6 px.
- Höhen: Button 36 px (sm 32), Input 36 px, Badge 22 px.
- Schatten: kaum (shadow-sm), Struktur über Rahmen.
