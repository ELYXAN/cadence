# 2026-12-23: Caption im Bild ersetzt den Hook-Text

**Entscheidung:** Jeder Short bekommt standardmäßig eine **Caption** ab dem ersten Bild (eigener Schritt „Caption & Titel“
im Clip-Studio, zusätzlich zu den Untertiteln). Zwei Looks: „Farbige Wörter“ (Standard) und „Weißer Kasten“. Der alte
Hook-Text entfällt; sein KI-Vorschlag (`hook_text`) ist jetzt der Startwert der Caption. Der Titel ist im selben Schritt
änderbar, KI-Ideen gibt es für beides.

**Warum:** Wunsch des Users: Zuschauer sollen beim Öffnen sofort einen Aufhänger mit Ragebait-Potenzial sehen. Zwei
fast gleiche Texte (Hook-Text und Caption) nebeneinander wären verwirrend und würden sich überlagern.

**Technik:** Die Caption ist ein PNG (Pillow), das Renderer und Live-Vorschau gemeinsam nutzen – gleiche Optik ohne
doppelte Zeichenlogik, und farbige Emojis gehen (libass kann das nicht).

**Grenze:** Ragebait über Meinung und Zuspitzung, nie über erfundene Fakten oder falsche Aussagen über Personen.

**Betrifft:** [[projects/cadence-app]], [[content/playbooks/shorts]], [[content/references/shorts-captions]]
