"""YouTube-Anbindung: Login (OAuth, Desktop-App), Upload und geplante Veröffentlichung.

Einrichtung (einmalig, siehe docs/EINRICHTUNG.md):
  Google-Cloud-Projekt → YouTube Data API v3 aktivieren → OAuth-Zustimmungsbildschirm (extern,
  dich selbst als Testnutzer) → OAuth-Client vom Typ „Desktop-App“ → JSON herunterladen und in der
  Weboberfläche unter „Einstellungen → YouTube“ hochladen.

Wichtig: Solange die Google-App im Status „Testing“ ist, läuft der Login nach 7 Tagen ab. Dann in der
Oberfläche einfach erneut auf „Verbinden“ klicken.
"""
from __future__ import annotations

import json
import re
import threading
import time
from datetime import datetime, timezone

from . import accounts

# Erweiterte Berechtigung: Termine bereits hochgeladener (privater) Videos ändern oder zurücknehmen.
MANAGE_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl"
# Statistiken des eigenen Kanals lesen (Menü „Analyse“, lernen.py)
ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",  # nur um den Kanalnamen anzuzeigen
    MANAGE_SCOPE,
    ANALYTICS_SCOPE,
]
CLIENT_FILE = "youtube_client_secret.json"
TOKEN_FILE = "youtube_token.json"
INFO_FILE = "youtube_account.json"

TITLE_MAX = 100
DESCRIPTION_MAX = 5000
TAGS_MAX_TOTAL = 500


class YouTubeError(RuntimeError):
    pass


class NeedsLogin(YouTubeError):
    pass


_connect_state = {"running": False, "error": None, "started": None}


# ---------------------------------------------------------------- Einrichtung & Login

def save_client_secret(raw: bytes) -> None:
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise YouTubeError("Die Datei ist kein gültiges JSON.")
    if "installed" not in data:
        if "web" in data:
            raise YouTubeError("Das ist ein OAuth-Client vom Typ „Webanwendung“. Bitte einen Client vom Typ „Desktop-App“ anlegen.")
        raise YouTubeError("Unbekanntes Format. Erwartet wird die JSON-Datei eines OAuth-Clients vom Typ „Desktop-App“.")
    accounts.write_json(accounts.secret_path(CLIENT_FILE), data)


def status() -> dict:
    client = accounts.secret_path(CLIENT_FILE).exists()
    token = accounts.read_json(accounts.secret_path(TOKEN_FILE))
    info = accounts.read_json(accounts.secret_path(INFO_FILE), {}) or {}
    return {
        "configured": client,
        "connected": bool(token and token.get("refresh_token")),
        "can_manage": can_manage(token),
        "can_analyze": can_analyze(token),
        "channel": info.get("title"),
        "channel_url": info.get("url"),
        "connected_at": info.get("connected_at"),
        "connecting": _connect_state["running"],
        "connect_error": _connect_state["error"],
    }


def can_manage(token: dict | None = None) -> bool:
    """Darf Cadence Termine geplanter Videos ändern? (Ältere Logins haben nur die Upload-Berechtigung.)"""
    if token is None:
        token = accounts.read_json(accounts.secret_path(TOKEN_FILE))
    return bool(token) and MANAGE_SCOPE in (token.get("scopes") or [])


def can_analyze(token: dict | None = None) -> bool:
    """Darf Cadence die Statistiken lesen?"""
    if token is None:
        token = accounts.read_json(accounts.secret_path(TOKEN_FILE))
    return bool(token and token.get("refresh_token")) and ANALYTICS_SCOPE in (token.get("scopes") or [])


def connect_async() -> None:
    """Startet den Google-Login: öffnet den Browser und wartet im Hintergrund auf die Rückleitung."""
    if not accounts.secret_path(CLIENT_FILE).exists():
        raise YouTubeError("Zuerst die OAuth-Client-Datei (Desktop-App) hochladen.")
    if _connect_state["running"]:
        return
    _connect_state.update(running=True, error=None, started=time.time())
    threading.Thread(target=_connect, daemon=True).start()


def _connect() -> None:
    from google_auth_oauthlib.flow import InstalledAppFlow

    try:
        flow = InstalledAppFlow.from_client_secrets_file(str(accounts.secret_path(CLIENT_FILE)), SCOPES)
        creds = flow.run_local_server(
            host="127.0.0.1", port=0, open_browser=True, timeout_seconds=180,
            prompt="consent", access_type="offline",
            authorization_prompt_message="",
            success_message="YouTube ist verbunden. Du kannst dieses Fenster schließen und zu Cadence zurückkehren.",
        )
        accounts.write_json(accounts.secret_path(TOKEN_FILE), json.loads(creds.to_json()))
        _store_channel_info(creds)
    except Exception as exc:  # Abbruch, Timeout, verweigerte Zustimmung …
        msg = str(exc)
        if "access_denied" in msg or "timed out" in msg.lower() or "timeout" in msg.lower():
            # Bei „Zugriff blockiert“ (App im Test-Modus, Konto nicht als Testnutzer eingetragen)
            # leitet Google nicht zurück – der Login läuft dann in die Zeitüberschreitung.
            _connect_state["error"] = (
                "Login nicht abgeschlossen. Zeigte Google „Zugriff blockiert … Fehler 403: access_denied“? "
                "Dann in der Google Cloud Console unter Google Auth Platform → Zielgruppe deine Google-Adresse "
                "als Testnutzer eintragen (oder die App „In Produktion“ setzen) und erneut verbinden.")
        elif "Scope has changed" in msg:
            _connect_state["error"] = "Bitte beim Google-Login alle Häkchen setzen (Hochladen, Verwalten, Statistiken) und erneut verbinden."
        else:
            _connect_state["error"] = f"Login fehlgeschlagen: {msg}"
    finally:
        _connect_state["running"] = False


def _store_channel_info(creds) -> None:
    info = {"connected_at": datetime.now().isoformat(timespec="seconds")}
    try:
        yt = _client(creds)
        items = yt.channels().list(part="snippet", mine=True).execute().get("items", [])
        if items:
            info["id"] = items[0]["id"]
            info["title"] = items[0]["snippet"]["title"]
            info["url"] = f"https://www.youtube.com/channel/{items[0]['id']}"
    except Exception:
        pass
    accounts.write_json(accounts.secret_path(INFO_FILE), info)


def disconnect() -> None:
    for name in (TOKEN_FILE, INFO_FILE):
        accounts.secret_path(name).unlink(missing_ok=True)


def credentials():
    from google.auth.exceptions import RefreshError
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials

    path = accounts.secret_path(TOKEN_FILE)
    if not path.exists():
        raise NeedsLogin("YouTube ist nicht verbunden.")
    creds = Credentials.from_authorized_user_file(str(path))  # mit den Scopes, die der Token wirklich hat
    if not creds.valid:
        try:
            creds.refresh(Request())
        except RefreshError:
            raise NeedsLogin("Der YouTube-Login ist abgelaufen (bei Google-Apps im Testmodus nach 7 Tagen). "
                             "Bitte unter „Einstellungen → YouTube“ erneut verbinden.")
        accounts.write_json(path, json.loads(creds.to_json()))
    return creds


def _client(creds=None):
    from googleapiclient.discovery import build

    return build("youtube", "v3", credentials=creds or credentials(), cache_discovery=False)


# ---------------------------------------------------------------- Upload

def build_metadata(clip: dict, settings: dict) -> dict:
    tags = list(clip.get("tags") or [])   # Suchbegriffe, nicht dasselbe wie die Hashtags in der Beschreibung
    title = (clip.get("title") or "Short").replace("<", "").replace(">", "").strip()
    description = f"{clip.get('description', '')}\n\n{' '.join(clip.get('hashtags', []))}".strip()
    while tags and len(",".join(f'"{t}"' if " " in t else t for t in tags)) > TAGS_MAX_TOTAL:
        tags.pop()
    return {
        "snippet": {
            "title": title[:TITLE_MAX],
            "description": description.replace("<", "").replace(">", "")[:DESCRIPTION_MAX],
            "tags": tags,
            "categoryId": str(settings.get("category_id", "22")),
            "defaultLanguage": "de",
        },
        "status": {
            "privacyStatus": settings.get("privacy", "public"),
            "selfDeclaredMadeForKids": bool(settings.get("made_for_kids", False)),
        },
    }


def upload(video_path: str, clip: dict, settings: dict, publish_at: datetime | None = None,
           progress=None) -> dict:
    """Lädt hoch. Liegt publish_at in der Zukunft, wird das Video privat hochgeladen und YouTube
    veröffentlicht es zum Zeitpunkt selbst (der PC muss dann nicht laufen)."""
    from googleapiclient.errors import HttpError, ResumableUploadError
    from googleapiclient.http import MediaFileUpload

    body = build_metadata(clip, settings)
    scheduled = publish_at is not None and publish_at > datetime.now(timezone.utc)
    if scheduled:
        body["status"]["privacyStatus"] = "private"
        body["status"]["publishAt"] = publish_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    yt = _client()
    media = MediaFileUpload(video_path, mimetype="video/mp4", chunksize=8 * 1024 * 1024, resumable=True)
    request = yt.videos().insert(part="snippet,status", body=body, media_body=media,
                                 notifySubscribers=bool(settings.get("notify_subscribers", True)))
    response, retries = None, 0
    while response is None:
        try:
            status_, response = request.next_chunk()
            if status_ and progress:
                progress(status_.progress())
        except HttpError as exc:
            if exc.resp.status in (500, 502, 503, 504) and retries < 8:
                retries += 1
                time.sleep(min(2 ** retries, 60))
                continue
            raise YouTubeError(_http_error_text(exc))
        except ResumableUploadError as exc:
            raise YouTubeError(_http_error_text(exc))
        except (ConnectionError, TimeoutError, OSError) as exc:
            if retries < 8:
                retries += 1
                time.sleep(min(2 ** retries, 60))
                continue
            raise YouTubeError(f"Netzwerkfehler beim Upload: {exc}")
    if "id" not in response:
        raise YouTubeError(f"Unerwartete Antwort von YouTube: {response}")
    vid = response["id"]
    return {
        "remote_id": vid,
        "url": f"https://youtube.com/shorts/{vid}",
        "scheduled_on_platform": scheduled,
        "privacy": body["status"]["privacyStatus"],
    }


def long_videos(shorter_than: int, pages: int = 20) -> list[dict]:
    """Videos des Kanals, die länger als `shorter_than` Sekunden und öffentlich oder nicht gelistet sind: [{id, title, published}], neueste zuerst."""
    from googleapiclient.errors import HttpError

    yt, out, page = _client(), [], None
    try:
        channel = yt.channels().list(part="contentDetails", mine=True).execute().get("items", [])
        if not channel:
            return []
        uploads = channel[0]["contentDetails"]["relatedPlaylists"]["uploads"]
        for _ in range(pages):
            res = yt.playlistItems().list(part="contentDetails", playlistId=uploads, maxResults=50, pageToken=page).execute()
            ids = [i["contentDetails"]["videoId"] for i in res.get("items", [])]
            if ids:
                for v in yt.videos().list(part="snippet,contentDetails,status", id=",".join(ids), maxResults=50).execute().get("items", []):
                    if v["status"].get("privacyStatus") != "private" and _seconds(v["contentDetails"].get("duration")) > shorter_than:
                        out.append({"id": v["id"], "title": v["snippet"]["title"], "published": v["snippet"].get("publishedAt")})
            page = res.get("nextPageToken")
            if not page:
                break
    except HttpError as exc:
        raise YouTubeError(_http_error_text(exc))
    return out


def _seconds(duration: str | None) -> int:
    """„PT1H23M5S“ → 4985"""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", duration or "")
    d, h, mi, s = (int(x or 0) for x in m.groups()) if m else (0, 0, 0, 0)
    return ((d * 24 + h) * 60 + mi) * 60 + s


def set_cover(video_id: str, jpeg) -> bool:
    """Vorschaubild setzen, jpeg() liefert es. YouTube übernimmt es bei Shorts erst nach der Verarbeitung; False = noch nicht so weit."""
    import io

    from googleapiclient.errors import HttpError
    from googleapiclient.http import MediaIoBaseUpload

    yt = _client()
    try:
        items = yt.videos().list(part="processingDetails", id=video_id).execute().get("items", [])
        if not items:
            raise YouTubeError("Das Video wurde auf YouTube nicht gefunden.")
        if (items[0].get("processingDetails") or {}).get("processingStatus") != "succeeded":
            return False
        yt.thumbnails().set(videoId=video_id, media_body=MediaIoBaseUpload(io.BytesIO(jpeg()), mimetype="image/jpeg")).execute()
        return True
    except HttpError as exc:
        raise YouTubeError(_http_error_text(exc))


# ---------------------------------------------------------------- Termin ändern / zurücknehmen

def set_publish_at(video_id: str, publish_at: datetime | None) -> None:
    """Ändert den Veröffentlichungstermin eines privat hochgeladenen Videos.
    publish_at=None nimmt den Termin zurück: Das Video bleibt privat in YouTube Studio (nichts wird gelöscht)."""
    from googleapiclient.errors import HttpError

    if not can_manage():
        raise NeedsLogin("Für geplante YouTube-Videos braucht Cadence eine erweiterte Berechtigung. "
                         "Bitte unter „Einstellungen → YouTube“ YouTube einmal neu verbinden.")
    yt = _client()
    try:
        items = yt.videos().list(part="status", id=video_id).execute().get("items", [])
        if not items:
            raise YouTubeError("Das Video wurde auf YouTube nicht gefunden (evtl. dort gelöscht).")
        current = items[0]["status"]
        if current.get("privacyStatus") != "private":
            raise YouTubeError("Das Video ist auf YouTube bereits veröffentlicht – bitte dort in YouTube Studio ändern.")
        keep = ("embeddable", "license", "publicStatsViewable", "selfDeclaredMadeForKids", "containsSyntheticMedia")
        status_ = {k: current[k] for k in keep if k in current}
        status_["privacyStatus"] = "private"
        if publish_at is not None:
            status_["publishAt"] = publish_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        yt.videos().update(part="status", body={"id": video_id, "status": status_}).execute()
    except HttpError as exc:
        raise YouTubeError(_http_error_text(exc))


def _http_error_text(exc) -> str:
    try:
        data = json.loads(exc.content.decode("utf-8"))
        err = data.get("error", {})
        reasons = ", ".join(e.get("reason", "") for e in err.get("errors", []))
        msg = err.get("message", str(exc))
        if "quotaExceeded" in reasons or "uploadLimitExceeded" in reasons:
            return f"YouTube-Tageslimit erreicht ({reasons}). Morgen erneut versuchen. – {msg}"
        return f"YouTube: {msg} ({reasons})" if reasons else f"YouTube: {msg}"
    except Exception:
        return f"YouTube: {exc}"
