# Einrichtung: YouTube, TikTok, Instagram und Facebook verbinden

Einmalig nötig, damit Cadence freigegebene Clips hochladen kann. Alles Weitere passiert
in der Weboberfläche unter **Konten**. Zugangsdaten bleiben lokal in `data\secrets\`. Diesen Ordner
nicht weitergeben.

## YouTube (etwa 10 Minuten)

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein neues Projekt anlegen,
   z. B. „Cadence“.
2. **APIs & Dienste → Bibliothek →** „YouTube Data API v3“ suchen und **aktivieren**. Genauso
   „**YouTube Analytics API**“ (für das Menü „Analyse“).
3. **OAuth-Zustimmungsbildschirm** einrichten:
   - Nutzertyp **Extern**, App-Name beliebig, deine E-Mail als Support- und Entwicklerkontakt.
   - Bereiche kannst du leer lassen, Cadence fragt sie beim Login selbst an.
   - Unter **Testnutzer** deine Google-Adresse eintragen (die mit dem YouTube-Kanal).
4. **Anmeldedaten → Anmeldedaten erstellen → OAuth-Client-ID**, Anwendungstyp **Desktop-App**.
   Die JSON-Datei herunterladen.
5. In Cadence unter **Konten → YouTube** die JSON-Datei hochladen und **Verbinden**
   klicken. Google zeigt die Warnung „Google hat diese App nicht überprüft“. Das ist bei deiner
   eigenen App normal: **Erweitert → Weiter zu … (unsicher)** und Zugriff erlauben.

### Problem: „Zugriff blockiert: Die Überprüfung von … durch Google wurde nicht abgeschlossen“ (Fehler 403: access_denied)

Die App ist im Status **Testing**, und das Google-Konto, mit dem du dich anmeldest, steht nicht auf der
Testnutzer-Liste. Lösung (eine von beiden):

- **Testnutzer eintragen:** [Google Cloud Console](https://console.cloud.google.com/auth/audience) → oben das
  richtige Projekt wählen → **Google Auth Platform → Zielgruppe (Audience) → Testnutzer → Nutzer hinzufügen** →
  die Google-Adresse eintragen, mit der du dich beim Verbinden anmeldest → Speichern. Bei einem Brand-Kanal ist
  das die Adresse des Kontos, das den Kanal verwaltet. Danach in Cadence erneut **Verbinden**.
- **App veröffentlichen (empfohlen für Dauerbetrieb):** Auf derselben Seite **„App veröffentlichen“** →
  Status **In Produktion**. Eine Prüfung durch Google ist für die eigene Nutzung nicht nötig; beim Login kommt
  dann nur die Warnung „Google hat diese App nicht überprüft“ (**Erweitert → Weiter zu …**). Vorteil: Der Login
  läuft nicht mehr nach 7 Tagen ab – wichtig, wenn Cadence geplante Uploads selbstständig machen soll.

Änderungen an der Testnutzer-Liste wirken meist sofort, manchmal erst nach ein paar Minuten.

**Gut zu wissen:**
- **Login läuft nach 7 Tagen ab**, solange die App im Status „Testing“ ist. Danach unter „Konten“
  auf **Neu verbinden** klicken. Ein fehlgeschlagener Upload zeigt dann „Login abgelaufen“, mit
  „Jetzt veröffentlichen“ holst du ihn nach dem Neu-Verbinden nach.
- **100 Uploads pro Tag** sind das Standardlimit pro Projekt.
- Videos aus ungeprüften API-Projekten dürfen laut aktueller YouTube-Dokumentation öffentlich sein.
- **Planung:** Ein eingeplanter Clip wird sofort privat hochgeladen, und YouTube veröffentlicht ihn
  zum Termin selbst. Dein PC muss dafür nicht laufen.

## TikTok (etwa 15 Minuten plus Wartezeit auf die Freigabe)

1. Auf [developers.tiktok.com](https://developers.tiktok.com/) anmelden, **Manage apps → Connect an
   app**.
2. Als Plattform **Desktop** wählen. App-Name, Icon, Beschreibung, Kategorie und Links zu
   Nutzungsbedingungen bzw. Datenschutz ausfüllen (TikTok verlangt das).
3. Produkte hinzufügen:
   - **Login Kit**. Als **Redirect-URI** genau diese Adresse eintragen:
     `http://127.0.0.1:8000/api/auth/tiktok/callback/`
   - **Content Posting API**, dort **Direct Post** einschalten.
4. Scopes: `user.info.basic`, `video.publish`, `video.upload`.
5. App zur Prüfung einreichen („Submit for review“), damit Login und Scopes freigeschaltet werden.
6. **Client Key** und **Client Secret** in Cadence unter **Einstellungen → TikTok** eintragen und
   **Verbinden** klicken.

**Gut zu wissen:**
- **Ohne Content-Posting-Audit nimmt TikTok Direkt-Posts nur an, wenn dein TikTok-Konto auf „privat“
  steht** und die Sichtbarkeit „Nur ich“ (`SELF_ONLY`) ist. Bei einem öffentlichen Konto kommt der Fehler
  `unaudited_client_can_only_post_to_private_accounts`. Das Audit ist für Apps mit
  breitem Publikum gedacht. Werkzeuge nur für die eigenen Konten lehnt TikTok laut seinen
  [Richtlinien](https://developers.tiktok.com/doc/content-sharing-guidelines) ab.
- Der Weg für öffentliche Konten: Unter **Einstellungen → TikTok** die Art des Uploads auf **„Als Entwurf ins
  TikTok-Postfach“** stellen. Das Video landet dann in deiner TikTok-App, und du postest es dort mit
  einem Tipp öffentlich. Höchstens 5 offene Entwürfe pro 24 Stunden.
- Am PC statt am Handy: **„Am PC posten“** (im Einplanen-Fenster und am Termin) lädt den Short, kopiert den Text und öffnet TikTok Studio.
  Dort lässt sich der Post auch planen. Danach in Cadence abhaken.
- **TikTok kennt keine Planung über die API.** Cadence lädt zum Termin hoch, also müssen
  PC und Cadence dann laufen. Termine, die mehr als 6 Stunden verpasst wurden, werden als
  „verpasst“ markiert statt verspätet gepostet.
- Der Login hält 180 Tage und wird automatisch verlängert.

Klappt der Login nicht, steht die Fehlermeldung in den Einstellungen oben im roten Kasten. Lehnt TikTok einen Post ab, steht der
Grund am Termin in der Planung.

## Instagram und Facebook (einmal für beide)

Beide laufen über eine gemeinsame App bei Meta. **Voraussetzungen:** eine Facebook-**Seite**, die du verwaltest (ein privates
Profil geht nicht), und für Instagram ein **Profikonto** (Creator oder Business), das mit dieser Seite verknüpft ist.

1. Auf [developers.facebook.com/apps](https://developers.facebook.com/apps/) eine App vom Typ **Business** anlegen und
   **Facebook Login for Business** hinzufügen.
2. Diese Berechtigungen aufnehmen: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`,
   `instagram_content_publish`. Für eigene Konten reicht „Standard Access“, eine App-Prüfung ist laut Meta nicht nötig.
3. **App-ID** und **App-Geheimcode** (App-Einstellungen → Allgemeines) in Cadence unter **Einstellungen → Instagram** eintragen.
4. **Verbinden** klicken, solange die App im **Entwicklungsmodus** ist, und Seite sowie Instagram-Konto auswählen.
   Weiterleitungs-Adresse, falls Meta danach fragt: `http://localhost:8000/api/auth/meta/callback`
   Klappt der Login nicht: im [Graph API Explorer](https://developers.facebook.com/tools/explorer/) einen Zugangsschlüssel für
   deine App erzeugen und in Cadence unter „Login klappt nicht?“ einfügen.
5. Danach die App auf **Live** stellen (Meta verlangt dafür einen Link zu einer Datenschutzerklärung). Im Entwicklungsmodus
   sehen laut Meta nur Personen mit einer Rolle in der App die Posts.

**Gut zu wissen:**
- Cadence lädt zum Termin hoch, PC und Cadence müssen dann laufen (verpasste Termine wie bei TikTok). Reels sind sofort öffentlich.
- **Facebook-Reels:** 3 bis 90 Sekunden, höchstens 30 pro 24 h. **Instagram-Reels:** 3 Sekunden bis 15 Minuten, höchstens 300 MB.
- Text = Titel, Beschreibung, Hashtags (höchstens 30).
- Der Login läuft nicht nach Zeit ab, wird aber z. B. durch eine Passwortänderung ungültig. Dann „Neu verbinden“.

**Ungeprüft:** Gebaut nach der Meta-Dokumentation (v27.0) und gegen einen nachgebauten Server getestet, noch nicht mit einem echten
Konto. Dass der Login über `http://localhost` im Entwicklungsmodus ohne weiteren Eintrag geht, ist ein Erfahrungswert.

## Ablauf im Alltag

1. Video verarbeiten lassen (**Neues Video**).
2. Clips prüfen, Texte anpassen und **freigeben**.
3. Am Clip auf **Veröffentlichen** klicken (Plattformen und Termin wählen), oder unter **Planung**
   alle freigegebenen Clips automatisch auf feste Uhrzeiten verteilen lassen.
4. Unter **Planung** siehst du den Stand jedes Uploads. Fehlgeschlagene Uploads holst du mit
   „Jetzt veröffentlichen“ nach.
