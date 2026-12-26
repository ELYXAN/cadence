"""Instagram und Facebook über die Graph API von Meta (ein gemeinsamer Login).

Einrichtung (einmalig, siehe docs/EINRICHTUNG.md): developers.facebook.com → Business-App mit „Facebook Login for
Business“ → App-ID und App-Geheimcode in Cadence eintragen → verbinden. Voraussetzung: eine Facebook-Seite; für
Instagram ein Profikonto (Creator/Business), das mit dieser Seite verknüpft ist.

Aus der offiziellen Dokumentation (v27.0, Stand 2026-12-23): Login-Ablauf, Token-Tausch, `video_reels` (start → Datei an
rupload.facebook.com → finish), Instagram-Container mit `upload_type=resumable` → `media_publish`, Grenzwerte.
Nur aus Erfahrungswerten: Seiten über `debug_token` finden, wenn `me/accounts` leer ist.

- Geschrieben wird mit dem Seiten-Token. Er läuft nicht ab, wird aber z. B. durch eine Passwortänderung ungültig.
- Cadence lädt beide zum Termin hoch (Instagram kennt keine Planung über die API).
- Tokens stehen in keiner Fehlermeldung: Netzwerkfehler werden ohne URL gemeldet.
"""
from __future__ import annotations

import os
import secrets
import subprocess
import time
from urllib.parse import urlencode

import requests

from . import accounts, config

VERSION = "v27.0"
DIALOG_URL = f"https://www.facebook.com/{VERSION}/dialog/oauth"
GRAPH = f"https://graph.facebook.com/{VERSION}"
RUPLOAD_HOST = "https://rupload.facebook.com/"
SCOPES = ("pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish")
# http://localhost erlaubt Meta nur für Apps im Entwicklungsmodus (danach gilt „HTTPS erzwingen“) → erst verbinden, dann live
REDIRECT_URI = "http://localhost:8000/api/auth/meta/callback"

APP_FILE = "meta_app.json"
TOKEN_FILE = "meta_token.json"

TEXT_MAX = 2200
HASHTAGS_MAX = 30
FB_SECONDS = (3, 90)
IG_SECONDS = (3, 900)
IG_BYTES = 300 * 1024 * 1024
POLL_SECONDS = 10
POLL_COUNT = 60          # höchstens ~10 Minuten auf die Verarbeitung warten

_pending: dict[str, float] = {}  # state → Zeitpunkt


class MetaError(RuntimeError):
    pass


class NeedsLogin(MetaError):
    pass


class Rejected(MetaError):
    """Meta hat das Video endgültig abgelehnt – es ist nicht veröffentlicht."""


class _NoAnswer(MetaError):
    """Keine verwertbare Antwort – ob Meta die Anfrage ausgeführt hat, ist offen."""


# ---------------------------------------------------------------- Einrichtung & Login

def save_app(app_id: str, app_secret: str) -> None:
    app_id, app_secret = app_id.strip(), app_secret.strip()
    if not app_id.isdigit() or not app_secret:
        raise MetaError("Bitte App-ID (nur Ziffern) und App-Geheimcode eintragen.")
    old = accounts.read_json(accounts.secret_path(APP_FILE)) or {}
    if old.get("app_id") not in (None, app_id):
        disconnect()  # Tokens gehören zur alten App
    accounts.write_json(accounts.secret_path(APP_FILE), {"app_id": app_id, "app_secret": app_secret})


def _app() -> dict:
    app = accounts.read_json(accounts.secret_path(APP_FILE))
    if not app:
        raise MetaError("Die Meta-App ist nicht eingerichtet (App-ID/App-Geheimcode fehlen).")
    return app


def _token() -> dict:
    return accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}


def _active_page(tok: dict) -> dict | None:
    pages = tok.get("pages") or []
    return next((p for p in pages if p["id"] == tok.get("page_id")), pages[0] if pages else None)


def status() -> dict:
    """{"instagram": …, "facebook": …} – gemeinsame Einrichtung, je ein Verbindungsstand. Ohne Tokens."""
    app = accounts.read_json(accounts.secret_path(APP_FILE))
    tok = _token()
    page = _active_page(tok)
    ig = (page or {}).get("instagram")
    missing = tok.get("missing") or []
    shared = {
        "configured": bool(app),
        "app_id": app["app_id"] if app else None,
        "redirect_uri": REDIRECT_URI,
        "page_id": page["id"] if page else None,
        "page": page["name"] if page else None,
        "pages": [{"id": p["id"], "name": p["name"], "instagram": (p.get("instagram") or {}).get("username")}
                  for p in tok.get("pages") or []],
        "missing": missing,
    }
    return {
        "facebook": {**shared, "connected": bool(page) and "pages_manage_posts" not in missing},
        "instagram": {**shared, "connected": bool(ig) and "instagram_content_publish" not in missing,
                      "username": ig["username"] if ig else None},
    }


def login_url() -> str:
    app = _app()
    now = time.time()
    for s in [s for s, t in _pending.items() if now - t > 900]:
        _pending.pop(s, None)
    state = secrets.token_urlsafe(24)
    _pending[state] = now
    return f"{DIALOG_URL}?" + urlencode({
        "client_id": app["app_id"], "redirect_uri": REDIRECT_URI, "state": state, "response_type": "code",
        "scope": ",".join(SCOPES), "auth_type": "rerequest"})


def handle_callback(params: dict) -> None:
    if params.get("error") or params.get("error_message"):
        raise MetaError(f"Meta-Login abgelehnt: {params.get('error_description') or params.get('error_message') or params.get('error')}")
    if _pending.pop(params.get("state", ""), None) is None:
        raise MetaError("Ungültiger oder abgelaufener Login-Vorgang. Bitte erneut verbinden.")
    app = _app()
    data = _call("GET", "/oauth/access_token", params={
        "client_id": app["app_id"], "client_secret": app["app_secret"], "redirect_uri": REDIRECT_URI,
        "code": params.get("code", "")})
    connect_token(data.get("access_token", ""))


def connect_token(short: str) -> None:
    """Nutzer-Token (aus dem Login oder dem Graph API Explorer) in dauerhafte Seiten-Tokens tauschen."""
    short = short.strip()
    if not short:
        raise MetaError("Meta hat keinen Zugangsschlüssel geliefert.")
    app = _app()
    user = _call("GET", "/oauth/access_token", params={
        "grant_type": "fb_exchange_token", "client_id": app["app_id"], "client_secret": app["app_secret"],
        "fb_exchange_token": short})["access_token"]
    granted = {p["permission"] for p in _call("GET", "/me/permissions", user).get("data", []) if p.get("status") == "granted"}
    missing = [s for s in SCOPES if s not in granted]

    fields = "id,name,access_token,instagram_business_account{id,username}"
    pages = _call("GET", "/me/accounts", user, params={"fields": fields, "limit": 100}).get("data", [])
    if not pages:  # Seiten in einem Business-Portfolio fehlen hier teils, stehen aber in den Freigaben des Tokens
        info = _call("GET", "/debug_token", f"{app['app_id']}|{app['app_secret']}", params={"input_token": user}).get("data", {})
        ids = {i for g in info.get("granular_scopes", []) if g.get("scope", "").startswith("pages_") for i in g.get("target_ids") or []}
        for i in sorted(ids):
            try:
                pages.append(_call("GET", f"/{i}", user, params={"fields": fields}))
            except NeedsLogin:
                raise
            except MetaError:
                continue
    pages = [{"id": p["id"], "name": p.get("name") or p["id"], "access_token": p["access_token"],
              "instagram": {"id": p["instagram_business_account"]["id"],
                            "username": p["instagram_business_account"].get("username") or ""}
              if p.get("instagram_business_account") else None}
             for p in pages if p.get("access_token")]
    if not pages:
        raise MetaError("Keine Facebook-Seite gefunden. Lege eine Seite an und wähle sie beim Verbinden aus "
                        "(ein privates Profil reicht nicht).")
    old = _token().get("page_id")
    page = next((p for p in pages if p["id"] == old), None) or next((p for p in pages if p["instagram"]), pages[0])
    accounts.write_json(accounts.secret_path(TOKEN_FILE), {"pages": pages, "page_id": page["id"], "missing": missing})


def select_page(page_id: str) -> None:
    tok = _token()
    if not any(p["id"] == page_id for p in tok.get("pages") or []):
        raise MetaError("Diese Facebook-Seite ist nicht verbunden.")
    accounts.write_json(accounts.secret_path(TOKEN_FILE), {**tok, "page_id": page_id})


def disconnect() -> None:
    accounts.secret_path(TOKEN_FILE).unlink(missing_ok=True)


# ---------------------------------------------------------------- API

def _read(r: requests.Response) -> dict:
    try:
        data = r.json()
    except ValueError:
        raise _NoAnswer(f"Meta hat unerwartet geantwortet (HTTP {r.status_code}).") from None
    if not isinstance(data, dict):
        raise _NoAnswer(f"Meta hat unerwartet geantwortet (HTTP {r.status_code}).")
    if data.get("error") or r.status_code >= 400:
        err = data.get("error")
        if not isinstance(err, dict):  # rupload meldet Fehler unter debug_info
            err = data.get("debug_info") or {"message": str(err or f"HTTP {r.status_code}")}
        text = _error_text(err)
        if r.status_code >= 500 or err.get("is_transient") or err.get("code") in (1, 2):
            raise _NoAnswer(text)
        raise (NeedsLogin if err.get("code") == 190 else MetaError)(text)
    return data


def _error_text(err: dict) -> str:
    code = err.get("code")
    hints = {
        190: "Der Login ist ungültig – bitte unter „Einstellungen“ erneut verbinden.",
        4: "Zu viele Anfragen – später erneut versuchen.",
        9: "Tageslimit für Posts über die API erreicht.",
        10: "Der App fehlt eine Berechtigung – bitte erneut verbinden und alles erlauben.",
        200: "Der App fehlt eine Berechtigung – bitte erneut verbinden und alles erlauben.",
    }
    detail = err.get("error_user_msg") or err.get("message") or "unbekannter Fehler"
    return f"Meta: {hints[code]} ({detail})" if code in hints else f"Meta: {detail}" + (f" (Code {code})" if code else "")


def _call(method: str, path: str, token: str | None = None, params: dict | None = None, body: dict | None = None) -> dict:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        r = requests.request(method, GRAPH + path, params=params, json=body, headers=headers, timeout=60)
    except requests.RequestException as exc:  # Text der Ausnahme enthielte die URL samt Geheimcode
        raise _NoAnswer(f"Meta ist nicht erreichbar ({type(exc).__name__}).") from None
    return _read(r)


def _upload_file(url: str, token: str, path: str) -> None:
    if not url.startswith(RUPLOAD_HOST):
        raise MetaError("Meta hat eine unerwartete Upload-Adresse geliefert.")
    size = os.path.getsize(path)
    try:
        with open(path, "rb") as f:
            r = requests.post(url, data=f, timeout=(30, 600), headers={
                "Authorization": f"OAuth {token}", "offset": "0", "file_size": str(size),
                "Content-Type": "application/octet-stream"})
    except requests.RequestException as exc:
        raise MetaError(f"Upload zu Meta abgebrochen ({type(exc).__name__}). Es wurde nichts veröffentlicht.") from None
    if _read(r).get("success") is False:
        raise MetaError("Meta hat die Videodatei nicht angenommen.")


def _page(platform: str) -> dict:
    page = _active_page(_token())
    if not page:
        raise NeedsLogin("Facebook und Instagram sind nicht verbunden.")
    if platform == "instagram" and not page.get("instagram"):
        raise NeedsLogin(f"Mit der Facebook-Seite „{page['name']}“ ist kein Instagram-Profikonto verknüpft.")
    return page


# ---------------------------------------------------------------- Posten

def build_text(clip: dict) -> str:
    """Titel, Beschreibung, Hashtags. Zu lange Beschreibungen werden gekürzt, die Hashtags bleiben."""
    title = (clip.get("title") or "").strip()
    tags = " ".join((clip.get("hashtags") or [])[:HASHTAGS_MAX])
    room = TEXT_MAX - len(title) - len(tags) - 4
    desc = (clip.get("description") or "").strip()[:max(0, room)].strip()
    return "\n\n".join(t for t in (title, desc, tags) if t)[:TEXT_MAX]


def _seconds(path: str) -> float | None:
    out = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30).stdout.strip()
    try:
        return float(out)
    except ValueError:
        return None


def problem(platform: str, path: str) -> str | None:
    """Warum diese Datei auf der Plattform nicht geht (Länge, Größe) – oder None."""
    name, (lo, hi) = ("Facebook-Reels", FB_SECONDS) if platform == "facebook" else ("Instagram-Reels", IG_SECONDS)
    sec = _seconds(path)
    if sec is not None and not lo <= sec <= hi:
        limit = f"{hi} Sekunden" if hi < 120 else f"{hi // 60} Minuten"
        return f"{name} dürfen über die Schnittstelle {lo} Sekunden bis {limit} lang sein, dieser Clip hat {sec:.1f} Sekunden."
    if platform == "instagram" and os.path.getsize(path) > IG_BYTES:
        return "Instagram-Reels dürfen höchstens 300 MB groß sein."
    return None


def publish(platform: str, video_path: str, clip: dict, settings: dict, progress=None) -> dict:
    page = _page(platform)
    reason = problem(platform, video_path)
    if reason:
        raise MetaError(reason)
    step = progress or (lambda f: None)
    fn = _publish_facebook if platform == "facebook" else _publish_instagram
    return fn(page, video_path, clip, settings, step)


def _publish_facebook(page: dict, video_path: str, clip: dict, settings: dict, step) -> dict:
    token, edge = page["access_token"], f"/{page['id']}/video_reels"
    init = _call("POST", edge, token, body={"upload_phase": "start"})
    video_id, url = init.get("video_id"), init.get("upload_url")
    if not video_id or not url:
        raise MetaError("Facebook hat keine Upload-Adresse geliefert.")
    step(0.1)
    _upload_file(url, token, video_path)
    step(0.6)
    result = {"remote_id": str(video_id), "url": f"https://www.facebook.com/reel/{video_id}"}
    try:
        _call("POST", edge, token, body={
            "upload_phase": "finish", "video_id": video_id, "video_state": "PUBLISHED",
            "title": (clip.get("title") or "")[:255], "description": build_text(clip),
            "is_ai_generated": bool(settings.get("is_ai_generated"))})
    except _NoAnswer:
        pass  # evtl. trotzdem veröffentlicht: nicht als Fehler melden (sonst Doppel-Post), sondern Status abfragen
    _facebook_cover(video_id, token, video_path, clip)
    for _ in range(POLL_COUNT):
        try:
            state = check_facebook(video_id, token)
        except Rejected:
            raise
        except MetaError:  # Abfrage gescheitert, das Reel kann trotzdem online sein
            state = None
        if state == "published":
            return result
        time.sleep(POLL_SECONDS)
    return {**result, "pending": True}


def _facebook_cover(video_id: str, token: str, video_path: str, clip: dict) -> None:
    """Vorschaubild mit der Caption. Klappt es nicht, bleibt das von Facebook gewählte; der Post ist da schon draußen."""
    try:
        jpeg = cover_image(video_path, clip.get("cover_at", 1.0))
        _read(requests.post(f"{GRAPH}/{video_id}/thumbnails", headers={"Authorization": f"Bearer {token}"}, data={"is_preferred": "true"},
                            files={"source": ("cover.jpg", jpeg, "image/jpeg")}, timeout=60))
    except (MetaError, requests.RequestException, OSError, subprocess.SubprocessError) as exc:
        print(f"Vorschaubild bei Facebook nicht gesetzt: {type(exc).__name__ if isinstance(exc, requests.RequestException) else exc}")


def cover_image(video: str, at: float) -> bytes:
    """Bild aus dem fertigen Short als JPEG."""
    out = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-ss", f"{at:.2f}", "-i", video, "-frames:v", "1",
                          "-q:v", "2", "-f", "image2pipe", "-c:v", "mjpeg", "-"], capture_output=True, stdin=subprocess.DEVNULL, timeout=60).stdout
    if not out:
        raise OSError("Bild konnte nicht aus dem Video geholt werden")
    return out


def check_facebook(video_id: str, token: str | None = None) -> str | None:
    """„published“ oder None (noch in Arbeit); wirft Rejected, wenn Facebook das Reel abgelehnt hat."""
    st = _call("GET", f"/{video_id}", token or _page("facebook")["access_token"], params={"fields": "status"}).get("status") or {}
    phases = [st.get(k) or {} for k in ("uploading_phase", "processing_phase", "publishing_phase")]
    if st.get("video_status") in ("error", "expired", "upload_failed") or any(p.get("status") == "error" for p in phases):
        msg = next((e.get("message") for p in phases for e in [p.get("error")] if isinstance(e, dict) and e.get("message")), None)
        raise Rejected(f"Facebook hat das Reel abgelehnt: {msg or st.get('video_status')}")
    pub = phases[2]
    return "published" if pub.get("publish_status") == "published" or pub.get("status") in ("completed", "complete") else None


def _publish_instagram(page: dict, video_path: str, clip: dict, settings: dict, step) -> dict:
    token, ig = page["access_token"], page["instagram"]
    box = _call("POST", f"/{ig['id']}/media", token, body={
        "media_type": "REELS", "upload_type": "resumable", "caption": build_text(clip), "thumb_offset": int(clip.get("cover_at", 1.0) * 1000),
        "share_to_feed": bool(settings.get("share_to_feed", True)), "is_ai_generated": bool(settings.get("is_ai_generated"))})
    cid = box.get("id")
    if not cid:
        raise MetaError("Instagram hat den Upload nicht angelegt.")
    step(0.1)
    _upload_file(box.get("uri") or f"{RUPLOAD_HOST}ig-api-upload/{VERSION}/{cid}", token, video_path)
    step(0.6)

    # Erst wenn Instagram fertig verarbeitet hat, wird veröffentlicht. Bis dahin ist nichts öffentlich.
    for _ in range(POLL_COUNT):
        try:
            if _container(cid, token) == "FINISHED":
                break
        except _NoAnswer:
            pass
        time.sleep(POLL_SECONDS)
    else:
        raise MetaError("Instagram ist mit der Verarbeitung nicht fertig geworden. Es wurde nichts veröffentlicht – bitte erneut versuchen.")
    step(0.9)
    result = {"remote_id": str(cid), "url": f"https://www.instagram.com/{ig['username']}/"}
    try:
        media = _call("POST", f"/{ig['id']}/media_publish", token, body={"creation_id": cid}).get("id")
    except _NoAnswer:
        # Antwort verloren: nicht erneut senden, sondern den Stand des Uploads abfragen
        for _ in range(6):
            try:
                if _container(cid, token) == "PUBLISHED":
                    return result
            except Rejected:
                raise
            except MetaError:
                pass
            time.sleep(POLL_SECONDS)
        return {**result, "pending": True}
    if media:
        result["remote_id"] = str(media)
        try:
            result["url"] = _call("GET", f"/{media}", token, params={"fields": "permalink"}).get("permalink") or result["url"]
        except MetaError:
            pass  # veröffentlicht ist es, nur der Link fehlt
    return result


def _container(cid: str, token: str) -> str:
    data = _call("GET", f"/{cid}", token, params={"fields": "status_code,status"})
    code = data.get("status_code") or ""
    if code in ("ERROR", "EXPIRED"):
        raise Rejected(f"Instagram hat das Reel abgelehnt: {data.get('status') or code}")
    return code


def check_instagram(cid: str) -> str | None:
    """Nur nach verlorener Antwort beim Veröffentlichen: ist das Reel draußen?"""
    return "published" if _container(cid, _page("instagram")["access_token"]) == "PUBLISHED" else None
