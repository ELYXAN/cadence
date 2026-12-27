"""TikTok-Anbindung über die Content Posting API (Login Kit für Desktop, PKCE).

Einrichtung (einmalig, siehe docs/EINRICHTUNG.md):
  developers.tiktok.com → App anlegen (Plattform Desktop) → Produkte „Login Kit“ und „Content Posting
  API“ (Direct Post einschalten) → Scopes video.publish, video.upload → Redirect-URI
  REDIRECT_URI eintragen → Client Key und Client Secret in der Weboberfläche unter „Einstellungen → TikTok“ eintragen.

Bis TikTok die App geprüft hat (Audit), gehen Direkt-Posts nur mit Sichtbarkeit SELF_ONLY und nur, solange das TikTok-Konto
selbst auf „privat“ steht. Entwürfe ins Postfach (mode=inbox) betrifft das nicht, Post und Sichtbarkeit bestimmt man dann in der App.

Mit der offiziellen Dokumentation abgeglichen (27.12.2026): Anmeldung, Token-Endpunkt, Init, Creator-Info, Upload in Stücken,
Status-Werte, Ablehnungsgründe, Fehlercodes. Ein Termin lässt sich über die API nicht mitgeben.
"""
from __future__ import annotations

import hashlib
import math
import secrets
import threading
import time
from urllib.parse import urlencode

import requests

from . import accounts

AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/"
TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"
API = "https://open.tiktokapis.com/v2"
SCOPES = "user.info.basic,video.publish,video.upload"
REDIRECT_URI = "http://127.0.0.1:8000/api/auth/tiktok/callback/"

APP_FILE = "tiktok_app.json"
TOKEN_FILE = "tiktok_token.json"

SINGLE_CHUNK_MAX = 64 * 1024 * 1024
CHUNK_SIZE = 10 * 1024 * 1024
CAPTION_MAX = 2200
PRIVACY = {"PUBLIC_TO_EVERYONE": "Öffentlich", "MUTUAL_FOLLOW_FRIENDS": "Freunde", "FOLLOWER_OF_CREATOR": "Follower", "SELF_ONLY": "Nur ich"}

_pending: dict[str, dict] = {}  # state → {verifier, created}
_token_lock = threading.RLock()   # Planer und Oberfläche fragen gleichzeitig; jede Erneuerung macht den alten Refresh-Token ungültig


class TikTokError(RuntimeError):
    pass


class NeedsLogin(TikTokError):
    pass


class Unreachable(TikTokError):
    """Keine brauchbare Antwort (Netz, Störung, zu viele Anfragen). Aus publish() nur, solange noch nichts hochgeladen ist: ein neuer Versuch postet nie doppelt."""


# ---------------------------------------------------------------- Einrichtung & Login

def save_app(client_key: str, client_secret: str) -> None:
    client_key, client_secret = client_key.strip(), client_secret.strip()
    if not client_key or not client_secret:
        raise TikTokError("Client Key und Client Secret werden beide gebraucht.")
    accounts.write_json(accounts.secret_path(APP_FILE), {"client_key": client_key, "client_secret": client_secret})


def _app() -> dict:
    app = accounts.read_json(accounts.secret_path(APP_FILE))
    if not app:
        raise TikTokError("TikTok-App ist nicht eingerichtet (Client Key/Secret fehlen).")
    return app


def status() -> dict:
    app = accounts.read_json(accounts.secret_path(APP_FILE))
    tok = accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}
    refresh_ok = bool(tok.get("refresh_token")) and tok.get("refresh_expires_at", 0) > time.time()
    return {
        "configured": bool(app),
        "client_key_hint": (app["client_key"][:4] + "…") if app else None,
        "connected": refresh_ok,
        "username": tok.get("username"),
        "display_name": tok.get("display_name"),
        "scopes": tok.get("scope"),
        "refresh_expires_at": tok.get("refresh_expires_at"),
        "redirect_uri": REDIRECT_URI,
    }


def login_url() -> str:
    app = _app()
    verifier = secrets.token_urlsafe(64)[:96]
    state = secrets.token_urlsafe(24)
    _pending[state] = {"verifier": verifier, "created": time.time()}
    for s in [s for s, v in _pending.items() if time.time() - v["created"] > 900]:
        _pending.pop(s, None)
    params = {
        "client_key": app["client_key"],
        "scope": SCOPES,
        "response_type": "code",
        "redirect_uri": REDIRECT_URI,
        "state": state,
        # TikTok-Desktop verlangt laut Doku die Hex-Darstellung von SHA256(verifier), nicht base64url.
        "code_challenge": hashlib.sha256(verifier.encode()).hexdigest(),
        "code_challenge_method": "S256",
    }
    return f"{AUTH_URL}?{urlencode(params)}"


def handle_callback(params: dict) -> None:
    if params.get("error"):
        raise TikTokError(f"TikTok-Login abgelehnt: {params.get('error_description') or params['error']}")
    pending = _pending.pop(params.get("state", ""), None)
    if not pending:
        raise TikTokError("Ungültiger oder abgelaufener Login-Vorgang. Bitte erneut verbinden.")
    app = _app()
    data = _token_request({
        "client_key": app["client_key"], "client_secret": app["client_secret"],
        "code": params.get("code", ""), "grant_type": "authorization_code",
        "redirect_uri": REDIRECT_URI, "code_verifier": pending["verifier"],
    })
    _store_token(data)
    try:
        info = creator_info()
        tok = accounts.read_json(accounts.secret_path(TOKEN_FILE))
        tok.update(username=info.get("creator_username"), display_name=info.get("creator_nickname"))
        accounts.write_json(accounts.secret_path(TOKEN_FILE), tok)
    except TikTokError:
        pass


def disconnect() -> None:
    accounts.secret_path(TOKEN_FILE).unlink(missing_ok=True)


def _token_request(form: dict) -> dict:
    try:
        r = requests.post(TOKEN_URL, data=form, timeout=30,
                          headers={"Content-Type": "application/x-www-form-urlencoded"})
        data = r.json()
    except (requests.RequestException, ValueError) as exc:
        raise Unreachable(f"TikTok ist gerade nicht erreichbar: {exc}")
    if "access_token" not in data:
        raise TikTokError(f"TikTok-Token-Anfrage abgelehnt: {data.get('error_description') or data.get('error') or data}")
    return data


def _store_token(data: dict) -> None:
    now = time.time()
    old = accounts.read_json(accounts.secret_path(TOKEN_FILE), {}) or {}
    old.update({
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token", old.get("refresh_token")),  # Rotation: immer den neuen speichern
        "open_id": data.get("open_id", old.get("open_id")),
        "scope": data.get("scope", old.get("scope")),
        "expires_at": now + int(data.get("expires_in", 7200)) - 120,
        "refresh_expires_at": now + int(data.get("refresh_expires_in", 0) or 180 * 86400),
    })
    accounts.write_json(accounts.secret_path(TOKEN_FILE), old)


def access_token() -> str:
    with _token_lock:
        return _access_token()


def _access_token() -> str:
    tok = accounts.read_json(accounts.secret_path(TOKEN_FILE))
    if not tok:
        raise NeedsLogin("TikTok ist nicht verbunden.")
    if tok.get("expires_at", 0) > time.time():
        return tok["access_token"]
    if tok.get("refresh_expires_at", 0) <= time.time():
        raise NeedsLogin("Der TikTok-Login ist abgelaufen. Bitte unter „Einstellungen → TikTok“ erneut verbinden.")
    app = _app()
    try:
        data = _token_request({"client_key": app["client_key"], "client_secret": app["client_secret"],
                               "grant_type": "refresh_token", "refresh_token": tok["refresh_token"]})
    except Unreachable:
        raise
    except TikTokError as exc:
        raise NeedsLogin(f"TikTok-Login konnte nicht erneuert werden ({exc}). Bitte erneut verbinden.")
    _store_token(data)
    return data["access_token"]


# ---------------------------------------------------------------- API

def _post(path: str, body: dict | None = None) -> dict:
    try:
        r = requests.post(f"{API}{path}", json=body if body is not None else {}, timeout=60,
                          headers={"Authorization": f"Bearer {access_token()}",
                                   "Content-Type": "application/json; charset=UTF-8"})
        data = r.json()
    except (requests.RequestException, ValueError) as exc:
        raise Unreachable(f"TikTok ist gerade nicht erreichbar: {exc}")
    err = data.get("error") or {}
    if err.get("code") not in (None, "", "ok"):  # Fehler kommen teils mit HTTP 200
        later = r.status_code >= 500 or err["code"] in ("rate_limit_exceeded", "internal_error")
        login = err["code"] in ("access_token_invalid", "scope_not_authorized")
        raise (Unreachable if later else NeedsLogin if login else TikTokError)(_error_text(err))
    if r.status_code >= 400:
        raise (Unreachable if r.status_code >= 500 else TikTokError)(f"TikTok HTTP {r.status_code}: {data}")
    return data.get("data") or {}


def _error_text(err: dict) -> str:
    code = err.get("code", "")
    hints = {
        "unaudited_client_can_only_post_to_private_accounts":
            "Von ungeprüften Apps nimmt TikTok Direkt-Posts nur bei privaten Konten an. Schick den Short stattdessen als Entwurf in dein "
            "TikTok-Postfach und veröffentliche ihn dort öffentlich.",
        "privacy_level_option_mismatch": "Diese Sichtbarkeit erlaubt TikTok für dein Konto nicht. Wähle unter Einstellungen → TikTok eine andere",
        "spam_risk_too_many_posts": "Tageslimit für Posts über die API erreicht (etwa 15 am Tag).",
        "spam_risk_user_banned_from_posting": "TikTok hat das Posten für dieses Konto gesperrt.",
        "spam_risk_too_many_pending_share": "Zu viele unveröffentlichte Entwürfe im TikTok-Postfach (max. 5 in 24 h).",
        "reached_active_user_cap": "Die App hat ihr Tageskontingent erreicht – morgen erneut versuchen.",
        "rate_limit_exceeded": "Zu viele Anfragen – kurz warten und erneut versuchen.",
        "access_token_invalid": "TikTok-Login ungültig – bitte erneut verbinden.",
        "scope_not_authorized": "Der Login hat die nötige Berechtigung nicht – bitte erneut verbinden.",
    }
    return f"TikTok: {hints.get(code, err.get('message') or code)} ({code})"


def _rejected(reason: str | None) -> str:
    """Ablehnung nach dem Hochladen (fail_reason der Status-Abfrage) verständlich."""
    hints = {
        "duration_check_failed": "Der Short ist für dein Konto zu lang oder zu kurz.",
        "file_format_check_failed": "Das Dateiformat wird nicht angenommen.",
        "frame_rate_check_failed": "Die Bildrate passt nicht (23 bis 60 Bilder pro Sekunde).",
        "picture_size_check_failed": "Die Auflösung passt nicht.",
        "internal": "Störung bei TikTok. Bitte noch einmal versuchen.",
        "auth_removed": "Cadence wurde in TikTok der Zugriff entzogen. Bitte neu verbinden.",
        "publish_cancelled": "Der Upload wurde abgebrochen.",
        "spam_risk_too_many_posts": "Tageslimit für Posts über die API erreicht (etwa 15 am Tag).",
        "spam_risk_user_banned_from_posting": "TikTok hat das Posten für dieses Konto gesperrt.",
        "spam_risk_text": "TikTok hält den Text für Spam. Beschreibung oder Hashtags ändern.",
        "spam_risk": "TikTok hält den Post für Spam.",
    }
    return f"TikTok hat den Post abgelehnt: {hints.get(reason, reason or 'ohne Angabe von Gründen')}" + (f" ({reason})" if reason in hints else "")


def creator_info() -> dict:
    return _post("/post/publish/creator_info/query/")


class _Body:
    """Daten zum Hochladen, die melden, wie viel schon gesendet ist."""

    def __init__(self, data: bytes, sent):
        self.data, self.at, self.sent = data, 0, sent

    def __len__(self) -> int:
        return len(self.data)

    def read(self, n: int = -1) -> bytes:
        part = self.data[self.at:] if n is None or n < 0 else self.data[self.at:self.at + n]
        self.at += len(part)
        self.sent(self.at)
        return part


def _upload_file(upload_url: str, path: str, progress=None) -> None:
    import os

    size = os.path.getsize(path)
    if size <= SINGLE_CHUNK_MAX:
        ranges = [(0, size - 1)]
    else:  # der letzte Chunk nimmt den Rest auf
        count = size // CHUNK_SIZE
        ranges = [(i * CHUNK_SIZE, (size if i == count - 1 else (i + 1) * CHUNK_SIZE) - 1) for i in range(count)]
    with open(path, "rb") as f:
        for first, last in ranges:
            f.seek(first)
            chunk = f.read(last - first + 1)
            for attempt in range(3):
                try:
                    r = requests.put(upload_url, data=_Body(chunk, lambda n: progress and progress((first + n) / size)), timeout=300, headers={
                        "Content-Type": "video/mp4", "Content-Length": str(len(chunk)),
                        "Content-Range": f"bytes {first}-{last}/{size}"})
                except requests.RequestException as exc:
                    if attempt == 2:
                        raise TikTokError(f"Der Upload zu TikTok ist abgebrochen: {exc}")
                else:
                    if r.status_code < 500 or attempt == 2:
                        break
                time.sleep(3 * (attempt + 1))
            if r.status_code not in (200, 201, 206):
                raise TikTokError(f"TikTok-Upload fehlgeschlagen (HTTP {r.status_code}): {r.text[:300]}")


def _source_info(path: str) -> dict:
    import os

    size = os.path.getsize(path)
    if size <= SINGLE_CHUNK_MAX:
        return {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": size, "total_chunk_count": 1}
    return {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": CHUNK_SIZE,
            "total_chunk_count": max(1, math.floor(size / CHUNK_SIZE))}


def build_caption(clip: dict) -> str:
    """Titel, Beschreibung (samt Links aus texte.py), Hashtags."""
    parts = (clip.get("title"), clip.get("description"), " ".join(clip.get("hashtags") or []))
    text = "\n\n".join(t.strip() for t in parts if (t or "").strip())
    return text.encode("utf-16-le")[:CAPTION_MAX * 2].decode("utf-16-le", "ignore")   # TikTok zählt UTF-16, ein Emoji also doppelt


def publish(video_path: str, clip: dict, settings: dict, progress=None, uploaded=None) -> dict:
    """Direkt posten (mode=direct) oder als Entwurf ins TikTok-Postfach (mode=inbox). uploaded(publish_id): Datei ist komplett bei TikTok."""
    mode = settings.get("mode", "direct")
    if mode == "inbox":
        init = _post("/post/publish/inbox/video/init/", {"source_info": _source_info(video_path)})
    else:
        info = creator_info()  # laut TikTok vor jedem Direkt-Post abzufragen
        options = info.get("privacy_level_options") or []
        privacy = settings.get("privacy", "SELF_ONLY")
        if options and privacy not in options:
            raise TikTokError(f"Die Sichtbarkeit „{PRIVACY.get(privacy, privacy)}“ erlaubt TikTok für dein Konto nicht (möglich: "
                              f"{', '.join(PRIVACY.get(o, o) for o in options)}). Ändern kannst du sie unter Einstellungen → TikTok.")
        if (limit := info.get("max_video_post_duration_sec")) and (sec := _seconds(video_path)) and sec > limit:
            raise TikTokError(f"Dein TikTok-Konto darf Videos bis {limit} Sekunden posten, dieser Short hat {sec:.0f}.")
        post_info = {
            "title": build_caption(clip),
            "privacy_level": privacy,
            "disable_comment": bool(settings.get("disable_comment") or info.get("comment_disabled")),
            "disable_duet": bool(settings.get("disable_duet") or info.get("duet_disabled")),
            "disable_stitch": bool(settings.get("disable_stitch") or info.get("stitch_disabled")),
            "brand_content_toggle": False,
            "brand_organic_toggle": False,
            "is_aigc": bool(settings.get("is_aigc", False)),
            "video_cover_timestamp_ms": int(clip.get("cover_at", 1.0) * 1000),   # Vorschaubild mit der Caption
        }
        init = _post("/post/publish/video/init/", {"post_info": post_info, "source_info": _source_info(video_path)})

    publish_id, upload_url = init.get("publish_id"), init.get("upload_url")
    if not publish_id or not upload_url:
        raise TikTokError(f"Unerwartete Antwort von TikTok: {init}")
    _upload_file(upload_url, video_path, progress)
    if uploaded:
        uploaded(publish_id)

    # Verarbeitung abwarten (max. ~5 Minuten)
    final, last, lost = None, {}, False
    for _ in range(60):
        time.sleep(5)
        try:
            last = check_status(publish_id)
        except TikTokError as exc:   # das Video ist schon oben: nicht als Fehler melden, sonst postet man es doppelt
            if not lost:
                print(f"TikTok-Status gerade nicht abrufbar: {exc}")
            lost = True
            continue
        st = last.get("status", "")
        if st == "PUBLISH_COMPLETE" or (mode == "inbox" and st == "SEND_TO_USER_INBOX"):
            final = st
            break
        if st == "FAILED":
            raise TikTokError(_rejected(last.get("fail_reason")))
    result = {"remote_id": publish_id, "tiktok_status": final or last.get("status"), "mode": mode}
    post_ids = last.get("publicaly_available_post_id") or last.get("publicly_available_post_id") or []
    tok = accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}
    if post_ids and tok.get("username"):
        result["url"] = f"https://www.tiktok.com/@{tok['username']}/video/{post_ids[0]}"
    elif tok.get("username"):
        result["url"] = f"https://www.tiktok.com/@{tok['username']}"
    if final is None:
        result["pending"] = True  # TikTok verarbeitet noch – Status später erneut prüfen
    return result


def check_status(publish_id: str) -> dict:
    return _post("/post/publish/status/fetch/", {"publish_id": publish_id})


def _seconds(path: str) -> float | None:
    from . import meta

    return meta._seconds(path)
