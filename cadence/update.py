"""Updates der installierten Windows-Version: neuen GitHub-Release finden, Installer laden, prüfen, einspielen.

Ablauf beim Einspielen: Der Server beendet sich mit EXIT_UPDATE, das Startprogramm (installer/Cadence.cs) startet dann den Installer
und danach Cadence neu. Der Server kann das nicht selbst, weil der Installer ihn ersetzt.
Installiert ist Cadence, wenn das Startprogramm CADENCE_UPDATE_DIR setzt; sonst zeigt die App nur an, dass es Neues gibt.
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import threading
import time
from pathlib import Path

import requests

from . import __version__, accounts, config, patch

API = "https://api.github.com"
REPO = "ELYXAN/cadence"     # hier liegen die Releases; ist das Repo privat, braucht jede Installation einen Lese-Schlüssel
TOKEN_FILE = "github.json"
EXIT_UPDATE = 42            # muss zu installer/Cadence.cs passen
CHECK_EVERY = 6 * 3600

_dir = os.environ.get("CADENCE_UPDATE_DIR")
DIR = Path(_dir) if _dir else None
_lock = threading.Lock()
_found: dict = {"at": 0.0, "release": None, "error": None, "need_token": False}
_load: dict = {"status": None, "progress": 0.0, "error": None}


class UpdateError(RuntimeError):
    pass


def _num(version: str) -> tuple[int, ...]:
    return tuple(int(x) for x in re.findall(r"\d+", version or "")[:3])


# ---------------------------------------------------------------- Suchen

def _headers(accept: str = "application/vnd.github+json") -> dict:
    token = (accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}).get("token")
    return {"Accept": accept, "User-Agent": "Cadence", **({"Authorization": f"Bearer {token}"} if token else {})}


def has_token() -> bool:
    return bool((accounts.read_json(accounts.secret_path(TOKEN_FILE)) or {}).get("token"))


def save_token(token: str) -> None:
    """Lese-Schlüssel speichern (leer = entfernen); ein ungültiger wird nicht behalten."""
    path = accounts.secret_path(TOKEN_FILE)
    old = accounts.read_json(path)
    token = (token or "").strip()
    if not token:
        path.unlink(missing_ok=True)
        check(force=True)
        return
    if not re.fullmatch(r"[A-Za-z0-9_]{20,255}", token):
        raise UpdateError("Das sieht nicht nach einem GitHub-Schlüssel aus.")
    accounts.write_json(path, {"token": token})
    path.chmod(0o600)
    check(force=True)
    if _found["error"]:
        error = _found["error"]
        if old:
            accounts.write_json(path, old)
        else:
            path.unlink(missing_ok=True)
        raise UpdateError(error)


def check(force: bool = False) -> None:
    """Neuesten veröffentlichten Release holen (Entwürfe sieht GitHub hier nie), höchstens alle paar Stunden."""
    with _lock:
        if not force and time.time() - _found["at"] < CHECK_EVERY:
            return
        _found.update(at=time.time(), error=None, need_token=False)
        try:
            r = requests.get(f"{API}/repos/{REPO}/releases/latest", headers=_headers(), timeout=15)
            if r.status_code in (401, 404):
                _found.update(release=None, need_token=True, error="GitHub erkennt den Schlüssel nicht an oder er ist abgelaufen."
                              if has_token() else "Für die Update-Suche fehlt noch der Schlüssel.")
                return
            if r.status_code in (403, 429):
                raise UpdateError("GitHub lässt gerade keine weiteren Abfragen zu. Bitte später noch einmal versuchen.")
            r.raise_for_status()
            d = r.json()
            msi = next((a for a in d.get("assets") or [] if a["name"].lower().endswith(".msi")), None)
            sha = str((msi or {}).get("digest") or "").removeprefix("sha256:")
            _found["release"] = {"version": ".".join(map(str, _num(d["tag_name"]))), "notes": d.get("body") or "", "date": d.get("published_at"),
                                 "size": (msi or {}).get("size"), "url": (msi or {}).get("url"),
                                 "sha256": sha if re.fullmatch(r"[0-9a-f]{64}", sha) else None}
        except UpdateError as e:
            _found["error"] = str(e)
        except (requests.RequestException, ValueError, KeyError):
            _found["error"] = "Die Update-Suche hat nicht geklappt. Besteht eine Internetverbindung?"


# ---------------------------------------------------------------- Laden

def _msi() -> Path:
    return DIR / "Cadence.msi"


def _info() -> dict:
    return accounts.read_json(DIR / "update.json", {}) or {} if DIR else {}


def _ready() -> str | None:
    """Version des fertig geladenen Updates."""
    v = _info().get("version")
    return v if v and _msi().is_file() and _num(v) > _num(__version__) else None


def cleanup() -> None:
    """Nach dem Update: Installer (über 1 GB) und halbe Downloads wegräumen."""
    if DIR and DIR.is_dir() and not _ready():
        for name in ("Cadence.msi", "Cadence.msi.part", "update.json"):
            (DIR / name).unlink(missing_ok=True)


def download() -> None:
    if not DIR:
        raise UpdateError("Diese Cadence-Version wird nicht über den Installer aktualisiert.")
    check()
    rel = _found["release"]
    if not rel or _num(rel["version"]) <= _num(__version__):
        raise UpdateError("Es gibt gerade kein neues Update.")
    if not rel["url"] or not rel["sha256"]:
        raise UpdateError("Zu diesem Update fehlt der Installer. Bitte später noch einmal versuchen.")
    with _lock:
        if _load["status"] == "läuft" or _ready() == rel["version"]:
            return
        DIR.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(DIR).free < rel["size"] * 5:   # Installer + ausgepackte neue Version + Sicherung der alten
            raise UpdateError(f"Zu wenig Speicherplatz: Für das Update sollten etwa {rel['size'] * 5 / 1e9:.0f} GB frei sein.")
        _load.update(status="läuft", progress=0.0, error=None)
    threading.Thread(target=_download, args=(dict(rel),), name="cadence-update", daemon=True).start()


def _download(rel: dict) -> None:
    part = DIR / "Cadence.msi.part"
    try:
        for f in (_msi(), DIR / "update.json"):
            f.unlink(missing_ok=True)
        done, digest = 0, hashlib.sha256()
        with requests.get(rel["url"], headers=_headers("application/octet-stream"), stream=True, timeout=60) as r, open(part, "wb") as f:
            r.raise_for_status()
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                _load["progress"] = min(0.99, done / rel["size"])
        if digest.hexdigest() != rel["sha256"]:
            raise UpdateError("Der Download ist beschädigt und wurde verworfen. Bitte noch einmal laden.")
        part.replace(_msi())
        accounts.write_json(DIR / "update.json", {"version": rel["version"], "sha256": rel["sha256"]})
        _load.update(status="fertig", progress=1.0)
    except Exception as e:
        part.unlink(missing_ok=True)
        text = str(e) if isinstance(e, UpdateError) else "Der Download wurde unterbrochen. Bitte noch einmal versuchen."
        if isinstance(e, OSError) and getattr(e, "errno", None) == 28:
            text = "Der Speicherplatz reicht nicht für das Update."
        _load.update(status="fehler", error=text)


# ---------------------------------------------------------------- Einspielen

def install(busy: list[str]) -> None:
    """Prüft noch einmal alles und beendet dann den Server; den Rest macht das Startprogramm."""
    if not DIR or not _ready():
        raise UpdateError("Das Update ist noch nicht geladen.")
    if config.TEST_SERVER:
        raise UpdateError("Der Test-Server spielt keine Updates ein.")
    if busy:
        raise UpdateError(f"Cadence arbeitet noch ({', '.join(busy)}). Bitte warten, bis alles fertig ist.")
    with open(_msi(), "rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != _info().get("sha256"):
            _msi().unlink()
            _load.update(status=None, progress=0.0)
            raise UpdateError("Die Update-Datei ist beschädigt und wurde verworfen. Bitte noch einmal laden.")
    threading.Timer(1.0, lambda: os._exit(EXIT_UPDATE)).start()   # erst noch die Antwort an den Browser schicken


def status() -> dict:
    rel = _found["release"]
    new = bool(rel) and _num(rel["version"]) > _num(__version__)
    return {"version": __version__, "installed": bool(DIR), "checked": _found["at"] or None, "error": _found["error"],
            "need_token": _found["need_token"], "has_token": has_token(), "ready": _ready(), "download": dict(_load),
            "new": {k: rel[k] for k in ("version", "notes", "date", "size")} if new else None,
            "patch": patch.status()}
