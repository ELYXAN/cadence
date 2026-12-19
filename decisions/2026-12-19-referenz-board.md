# 2026-12-19: Referenz-Board und Stil-Baukasten

**Entscheidung:** Referenzen werden in Cadence auf einem Board gesammelt (Link, Screenshots, Notiz) und pro
Aspekt getaggt (Hook, Schnitt/Tempo, Untertitel, Motion Graphics, Gestaltung/Farben, Titel/Thumbnail,
Story/Aufbau, Ton/Musik, Ende/CTA). Stile werden im Baukasten pro Aspekt aus Referenzen zusammengesetzt,
getrennt für Shorts und Long-Form. Stil, Baukasten und Playbook fließen in alle KI-Prompts.

- **Speicher:** Markdown ist die Wahrheit – `content/references/<id>.md`, die App liest und schreibt genau
  diese Dateien (kein zweiter Speicher). Stile bleiben JSON in `data/styles/` und verweisen auf Referenz-IDs.
- **Fremde Videos:** nur Metadaten (YouTube Data API, oEmbed) und vom User hinzugefügte Screenshots –
  kein Download.
- **Umfang Phase 1:** Board + Baukasten + Prompt. Renderer (Schnittdichte, Zooms, Motion Graphics) folgt
  als eigener Schritt.

**Warum:** Wunsch des Users nach deutlich mehr Steuerung, woran sich die KI beim Schnitt orientiert;
Einzelteile aus verschiedenen Vorbildern kombinieren; alles über die Web-App steuerbar, ohne Doppelungen.

**Verworfene Alternativen:** Referenzen als JSON mit MD-Export (zwei Orte); Download fremder Videos zur
Analyse (Rechtefrage).

**Nachtrag 2026-12-19 – Ordner statt Einzel-Referenzen:** Nach dem ersten Test war „ein Eintrag pro Video“
zu viel doppelte Arbeit (Format, Tags, Aspekte jedes Mal neu). Jetzt ist eine Referenz ein **Ordner**
(z. B. pro Creator) mit beliebig vielen Links und Screenshots; Format/Aspekte/Tags gelten für den Ordner,
pro Video gibt es nur eine Notiz. Weiterhin eine Datei pro Ordner in `content/references/`.

**Betrifft:** [[projects/cadence-app]], [[content/index]], [[skills/referenz-anlegen/SKILL]]
