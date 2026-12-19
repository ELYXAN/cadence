# 2026-12-19: Gameplay als B-Roll-Einblendung pro Clip statt als Masken-Hintergrund

**Entscheidung:** Gameplay und andere Szenen kommen als **B-Roll-Einblendungen** pro Clip ins Storyboard –
an einer Textstelle verankert, frei platzierbar, Ton regelbar. Die KI schlägt passende Stellen vor (Spiel, Szene,
YouTube-Suchbegriff); gerendert wird nur, was der User mit Material übernommen hat. Der kurz eingebaute
Hintergrund „Gameplay“ in Masken ist wieder entfernt.

**Warum:** Masken sind Layouts und werden über viele Videos wiederverwendet; welches Gameplay passt, hängt vom
jeweiligen Video und sogar von der einzelnen Stelle ab (User: „wenn man über eine Stelle in einem Spiel spricht,
blendet man sie kurz ein“). Verankerung an der Quellzeit statt an der Short-Zeit, weil Jump-Cuts die Zeitachse
verschieben.

**Verworfene Alternativen:** Gameplay-Feld in der Maske mit Datei pro Job – zu starr für einzelne Szenen.
B-Roll aus Kilodawes Twitch-VODs – VODs sind nach 60 Tagen gelöscht. Automatisches Einbauen fremder Clips ohne
Prüfung – Content-ID-Risiko für einen kleinen Kanal; Stufe 3 (YouTube-Suche) nur mit Freigabe durch den User.

**Betrifft:** projects/cadence-app
