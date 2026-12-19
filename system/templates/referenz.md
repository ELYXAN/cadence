---
titel: "Name des Ordners, z. B. Creator"
typ: "kanal"
format: "shorts"
creator: ""
aspekte: ["hook", "untertitel"]
tags: []
links: [{"url": "https://...", "titel": "", "creator": "", "format": "", "notiz": "", "meta": {}}]
bilder: []
gespeichert: "JJJJ-MM-TT"
---

# Referenz: Name des Ordners

## Was genau ist daran gut?
- (konkret: „Hook in Sekunde 1 als Frage“, „Untertitel 2 Wörter, gelb, springen“, „alle 2 s ein Schnitt“)

## Bausteine
- Hook: 
- Untertitel: 

## Übertragbar auf
- [[content/playbooks/shorts]] / bestimmtes Piece

<!--
Ein Ordner = eine Datei (z. B. ein Creator) mit beliebig vielen Links und Screenshots.
Kopfdaten: eine Zeile pro Feld, Wert als JSON (gültiges YAML). Cadence liest/schreibt diese Datei.
links: pro Video url (Pflicht), titel/creator/meta füllt Cadence, notiz optional, format leer = wie Ordner.
typ: short | long | kanal | bild | website | sonstiges
format: shorts | long | beide | sonstiges
aspekte (Schlüssel → Bezeichnung in „Bausteine“): hook=Hook, schnitt=Schnitt/Tempo, untertitel=Untertitel,
  motion=Motion Graphics, gestaltung=Gestaltung/Farben, titel=Titel/Thumbnail, story=Story/Aufbau,
  ton=Ton/Musik, ende=Ende/CTA
bilder: Pfade relativ zu content/references/, z. B. "bilder/titel-1.png"
Weitere ##-Abschnitte (wie „Übertragbar auf“) bleiben beim Speichern durch die App erhalten.
-->
