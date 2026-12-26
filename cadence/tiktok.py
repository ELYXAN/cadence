"""TikTok-Anbindung über die Content Posting API (Login Kit für Desktop, PKCE).

Einrichtung (einmalig, siehe docs/EINRICHTUNG.md):
  developers.tiktok.com → App anlegen (Plattform Desktop) → Produkte „Login Kit“ und „Content Posting
  API“ (Direct Post einschalten) → Scopes video.publish, video.upload → Redirect-URI
  REDIRECT_URI eintragen → Client Key und Client Secret in der Weboberfläche unter „Einstellungen → TikTok“ eintragen.

Bis TikTok die App geprüft hat (Audit), sind Direkt-Posts nur privat (SELF_ONLY) sichtbar.

Aus der offiziellen Dokumentation geprüft: Autorisierungs-URL, PKCE (Hex-SHA256), Init-Endpunkte,
Creator-Info, Status-Abfrage, Token-Laufzeiten, Refresh-Token-Rotation.
Nicht geprüft (Doku-Seiten waren nicht abrufbar, nach bisherigem Stand umgesetzt): Token-Endpunkt
und seine Parameter, Chunk-Regeln für Dateien über 64 MB, Liste der Status-Werte.
"""
from __future__ import annotations

import hashlib
import math
import secrets
import time
from urllib.parse import urlencode

import requests

from . import accounts

AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/"
TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"  # nicht geprüft, s. o.
API = "https://open.tiktokapis.com/v2"
SCOPES = "user.info.basic,video.publish,video.upload"
REDIRECT_URI = "http://127.0.0.1:8000/api/auth/tiktok/callback/"

APP_FILE = "tiktok_app.json"
TOKEN_FILE = "tiktok_token.json"

SINGLE_CHUNK_MAX = 64 * 1024 * 1024
CHUNK_SIZE = 10 * 1024 * 1024
CAPTION_MAX = 2200

_pending: dict[str, dict] = {}  # state → {verifier, created}


class TikTokError(RuntimeError):
    pass


class NeedsLogin(TikTokError):
    pass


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
        raise TikTokError(f"TikTok-Token-Anfrage fehlgeschlagen: {exc}")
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
        raise TikTokError(f"TikTok-Anfrage fehlgeschlagen: {exc}")
    err = data.get("error") or {}
    if err.get("code") not in (None, "", "ok"):  # Fehler kommen teils mit HTTP 200
        raise TikTokError(_error_text(err))
    if r.status_code >= 400:
        raise TikTokError(f"TikTok HTTP {r.status_code}: {data}")
    return data.get("data") or {}


def _error_text(err: dict) -> str:
    code = err.get("code", "")
    hints = {
        "unaudited_client_can_only_post_to_private_accounts":
            "Deine TikTok-App ist noch nicht geprüft (Audit) – bis dahin nur Sichtbarkeit „Nur ich“ (SELF_ONLY) möglich.",
        "spam_risk_too_many_posts": "Tageslimit für Posts über die API erreicht.",
        "spam_risk_too_many_pending_share": "Zu viele unveröffentlichte Entwürfe im TikTok-Postfach (max. 5 in 24 h).",
        "reached_active_user_cap": "Die App hat ihr Tageskontingent erreicht – morgen erneut versuchen.",
        "rate_limit_exceeded": "Zu viele Anfragen – kurz warten und erneut versuchen.",
        "access_token_invalid": "TikTok-Login ungültig – bitte erneut verbinden.",
        "scope_not_authorized": "Der Login hat die nötige Berechtigung nicht – bitte erneut verbinden.",
    }
    return f"TikTok: {hints.get(code, err.get('message') or code)} ({code})"


def creator_info() -> dict:
    return _post("/post/publish/creator_info/query/")


def _upload_file(upload_url: str, path: str) -> None:
    import os

    size = os.path.getsize(path)
    if size <= SINGLE_CHUNK_MAX:
        ranges = [(0, size - 1)]
    else:  # nicht geprüft: letzter Chunk nimmt den Rest auf
        count = size // CHUNK_SIZE
        ranges = [(i * CHUNK_SIZE, (size if i == count - 1 else (i + 1) * CHUNK_SIZE) - 1) for i in range(count)]
    with open(path, "rb") as f:
        for first, last in ranges:
            f.seek(first)
            chunk = f.read(last - first + 1)
            r = requests.put(upload_url, data=chunk, timeout=300, headers={
                "Content-Type": "video/mp4", "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {first}-{last}/{size}"})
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
    return "\n\n".join(t.strip() for t in parts if (t or "").strip())[:CAPTION_MAX]


def publish(video_path: str, clip: dict, settings: dict, progress=None) -> dict:
    """Direkt posten (mode=direct) oder als Entwurf ins TikTok-Postfach (mode=inbox)."""
    mode = settings.get("mode", "direct")
    if mode == "inbox":
        init = _post("/post/publish/inbox/video/init/", {"source_info": _source_info(video_path)})
    else:
        info = creator_info()  # laut TikTok vor jedem Direkt-Post abzufragen
        options = info.get("privacy_level_options") or []
        privacy = settings.get("privacy", "SELF_ONLY")
        if options and privacy not in options:
            raise TikTokError(f"Sichtbarkeit {privacy} ist für dieses Konto nicht erlaubt (möglich: {', '.join(options)}).")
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
    if progress:
        progress(0.2)
    _upload_file(upload_url, video_path)
    if progress:
        progress(0.6)

    # Verarbeitung abwarten (max. ~5 Minuten)
    final, last = None, {}
    for _ in range(60):
        time.sleep(5)
        last = _post("/post/publish/status/fetch/", {"publish_id": publish_id})
        st = last.get("status", "")
        if st == "PUBLISH_COMPLETE" or (mode == "inbox" and st == "SEND_TO_USER_INBOX"):
            final = st
            break
        if st == "FAILED":
            raise TikTokError(f"TikTok hat den Post abgelehnt: {last.get('fail_reason') or last}")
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
