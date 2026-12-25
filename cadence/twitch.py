"""Twitch-VODs: Streams eines Kanals auflisten und Anmeldung für VODs, die nur Abonnenten sehen dürfen.

Die Liste ist öffentlich. Laden (downloader.py, yt-dlp) geht ohne Anmeldung nur bei öffentlichen VODs. Für Abo-VODs
braucht es das Anmelde-Token (Cookie „auth-token“) eines Kontos mit Zugriff, z. B. des Streamers selbst. Es gibt vollen
Zugriff auf das Konto, liegt nur in data/secrets/twitch.json und geht nur an Twitch.
"""
from __future__ import annotations

import re
from http.cookiejar import Cookie
from pathlib import Path

import requests

from . import accounts, config

TOKEN_FILE = "twitch.json"
VODS_FILE = config.DATA_DIR / "twitch-vods.json"   # VOD-Nummer → geladene Datei
VOD_RE = re.compile(r"^https?://(?:www\.|m\.)?twitch\.tv/(?:videos|[^/]+/v(?:ideo)?)/(\d+)", re.I)
_CHANNEL = re.compile(r"[a-z0-9_]{2,25}")


class TwitchError(RuntimeError):
    pass


def vod_id(url: str) -> str | None:
    m = VOD_RE.match((url or "").strip())
    return m.group(1) if m else None


# ---------------------------------------------------------------- Anmeldung

def _token() -> str:
    return (accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}).get("token") or ""


def login_name() -> str | None:
    return (accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}).get("login")


def save_token(token: str) -> str:
    """Token bei Twitch prüfen und speichern → Kontoname."""
    token = re.sub(r"^(auth-token[=:\s]+|oauth[:\s]+)", "", (token or "").strip().strip('"'), flags=re.I).strip()
    if not re.fullmatch(r"[A-Za-z0-9]{10,100}", token):
        raise TwitchError("Das sieht nicht nach einem Twitch-Token aus. Es besteht nur aus Buchstaben und Zahlen.")
    try:
        r = requests.get("https://id.twitch.tv/oauth2/validate", headers={"Authorization": f"OAuth {token}"}, timeout=15)
    except requests.RequestException:
        raise TwitchError("Twitch ist gerade nicht erreichbar.")
    if r.status_code == 401:
        raise TwitchError("Twitch erkennt das Token nicht an. Bist du im Browser noch angemeldet?")
    if not r.ok:
        raise TwitchError(f"Twitch antwortet mit Fehler {r.status_code}. Bitte später noch einmal versuchen.")
    login = r.json().get("login") or "Twitch"
    path = accounts.secret_path(TOKEN_FILE)
    accounts.write_json(path, {"token": token, "login": login})
    path.chmod(0o600)
    return login


def remove_token() -> None:
    accounts.secret_path(TOKEN_FILE).unlink(missing_ok=True)


def add_login(ydl) -> None:
    """Anmeldung an yt-dlp geben, nur für twitch.tv."""
    if token := _token():
        ydl.cookiejar.set_cookie(Cookie(0, "auth-token", token, None, False, ".twitch.tv", True, True, "/", True, True,
                                        None, False, None, None, {}))


ABO = "Dieses VOD ist auf Twitch nur für Abonnenten freigegeben. "


def subscriber_error() -> str:
    if name := login_name():
        return ABO + f"Das angemeldete Konto „{name}“ hat keinen Zugriff, oder die Anmeldung ist abgelaufen."
    return ABO + "Melde unter „Neu erstellen → Von Twitch“ ein Konto mit Zugriff an."


# ---------------------------------------------------------------- VODs

def channel_name(text: str) -> str:
    t = re.sub(r"^(https?://)?((www|m)\.)?twitch\.tv/", "", (text or "").strip().lower()).lstrip("@").split("/")[0].split("?")[0]
    if not _CHANNEL.fullmatch(t):
        raise TwitchError("Bitte einen Twitch-Kanalnamen eingeben, z. B. „deinname“.")
    return t


def default_channel() -> str:
    s = accounts.load_settings()
    return s["twitch"]["kanal"] or (s["shorts"]["socials"].get("twitch") or "").strip().lstrip("@")


def loaded(vid: str) -> Path | None:
    """Schon geladene Datei zu einem VOD (None, wenn sie fehlt)."""
    name = (accounts.read_json(VODS_FILE, {}) or {}).get(str(vid))
    path = config.relocate(name) if name else None
    return path if path and path.is_file() else None


def remember(vid: str, path: Path) -> None:
    accounts.write_json(VODS_FILE, {**(accounts.read_json(VODS_FILE, {}) or {}), str(vid): str(path)})


def started(thumbnail: str | None) -> int | None:
    """Streambeginn (Unixzeit) aus der Bildadresse; die Liste selbst nennt kein Datum."""
    m = re.search(r"_(\d{10})/", thumbnail or "")
    return int(m.group(1)) if m else None


def vods(channel: str, n: int = 20) -> list[dict]:
    """Die letzten Streams eines Kanals, neueste zuerst."""
    import yt_dlp

    from .downloader import _base_opts, _clean_error

    channel = channel_name(channel)
    try:
        with yt_dlp.YoutubeDL({**_base_opts(), "noplaylist": False, "extract_flat": "in_playlist", "playlistend": n}) as ydl:
            res = ydl.extract_info(f"https://www.twitch.tv/{channel}/videos?filter=archives&sort=time", download=False)
            entries = [e for e in res.get("entries") or [] if e]
    except Exception as e:  # yt-dlp wirft viele Fehlertypen
        raise TwitchError(_clean_error(e))
    out = []
    for e in entries:
        vid = str(e["id"]).lstrip("v")
        thumb = e.get("thumbnail") or ""
        path = loaded(vid)
        out.append({"id": vid, "title": e.get("title") or f"Stream {vid}", "duration": e.get("duration"), "views": e.get("view_count"),
                    "url": f"https://www.twitch.tv/videos/{vid}", "started": started(thumb),
                    "thumbnail": None if "404_processing" in thumb else thumb or None,
                    "live": "404_processing" in thumb,   # Twitch hat noch kein Bild: Stream läuft oder ist gerade erst zu Ende
                    "path": str(path) if path else None})
    return out
