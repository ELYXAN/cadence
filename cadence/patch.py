"""Schnell-Patches (Testkanal): neuer Cadence-Code in Sekunden, ohne Installer.

Ein Patch ist eine kleine ZIP mit cadence/, content/ und web/dist, gebaut und hochgeladen mit installer/patch.py. Er liegt neben den Daten
(<Home>/patch/<Nr>), die installierte Version bleibt unberührt. Welche Version läuft, entscheidet installer/start.py beim Start. Python, Pakete,
ffmpeg und das Startprogramm kann ein Patch nicht ändern, dafür braucht es ein normales Update (update.py). Er gilt nur für genau die Version,
für die er gebaut wurde.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import threading
import time
import zipfile
from pathlib import Path, PurePosixPath

import requests

from . import __version__, accounts, config

URL = os.environ.get("CADENCE_PATCH_URL") or "https://github.com/ELYXAN/cadence/releases/download/testkanal/"
EXIT_RESTART = 43           # muss zu installer/Cadence.cs passen
CHECK_EVERY = 25
MAX_SIZE = 60_000_000
PARTS = ("cadence", "content", "web")

_dir = os.environ.get("CADENCE_PATCH_DIR")   # setzt nur das Startprogramm
DIR = Path(_dir) if _dir else None
_nr = os.environ.get("CADENCE_PATCH")        # setzt nur installer/start.py
NOW = int(_nr) if _nr and _nr.isdigit() else None
_lock = threading.Lock()
_found: dict = {"at": 0.0, "patch": None, "error": None}


class PatchError(RuntimeError):
    pass


def _num(version: str) -> tuple[int, ...]:
    return tuple(int(x) for x in version.split("."))


def enabled() -> bool:
    return bool(DIR and accounts.load_settings()["app"]["testkanal"])


def check(force: bool = False) -> None:
    """Neuesten Patch suchen. Der Zusatz t umgeht GitHubs Zwischenspeicher (sonst bis zu einer Minute alt). Über den Download-Link statt der GitHub-API: Die erlaubt ohne Anmeldung nur 60 Abfragen pro Stunde."""
    with _lock:
        if not enabled() or not force and time.time() - _found["at"] < CHECK_EVERY:
            return
        _found.update(at=time.time(), error=None)
        try:
            r = requests.get(URL + "neu.json", params={"t": int(time.time())}, headers={"User-Agent": "Cadence", "Cache-Control": "no-cache"}, timeout=10)
            if r.status_code == 404:    # noch kein Patch, oder er wird gerade ersetzt
                return
            r.raise_for_status()
            d = r.json()
            _num(d["basis"])
            _found["patch"] = {"nr": int(d["nr"]), "basis": d["basis"], "sha256": str(d["sha256"]), "size": int(d["size"]), "notiz": str(d.get("notiz") or "")[:500],
                               "zeit": d.get("zeit")}
        except (requests.RequestException, ValueError, KeyError, TypeError):
            _found["error"] = "Die Suche nach Testversionen hat nicht geklappt. Besteht eine Internetverbindung?"


def _allowed(busy: list[str]) -> None:
    if not DIR:
        raise PatchError("Testversionen gibt es nur in der installierten Windows-Version.")
    if config.TEST_SERVER:
        raise PatchError("Der Test-Server spielt keine Testversionen ein.")
    if busy:
        raise PatchError(f"Cadence arbeitet noch ({', '.join(busy)}). Bitte warten, bis alles fertig ist.")


def install(busy: list[str]) -> int:
    """Neuesten Patch laden, prüfen, auspacken und mit ihm neu starten."""
    _allowed(busy)
    check(force=True)
    p = _found["patch"]
    if not enabled() or not p or p["basis"] != __version__ or p["nr"] <= (NOW or 0):
        raise PatchError("Es gibt gerade keine neue Testversion.")
    if p["size"] > MAX_SIZE:
        raise PatchError("Diese Testversion ist ungewöhnlich groß und wird nicht geladen.")
    try:
        r = requests.get(f"{URL}patch-{p['nr']}.zip", headers={"User-Agent": "Cadence"}, timeout=60)
        r.raise_for_status()
    except requests.RequestException:
        raise PatchError("Der Download wurde unterbrochen. Bitte noch einmal versuchen.")
    if hashlib.sha256(r.content).hexdigest() != p["sha256"]:
        raise PatchError("Der Download ist beschädigt und wurde verworfen. Bitte noch einmal versuchen.")
    try:
        _unpack(r.content, p["nr"])
    except (OSError, zipfile.BadZipFile, KeyError, ValueError) as e:
        raise PatchError(f"Die Testversion lässt sich nicht auspacken: {e}")
    (DIR / "fehler.json").unlink(missing_ok=True)
    accounts.write_json(DIR / "stand.json", {"aktiv": p["nr"], "vorher": NOW})
    _restart()
    return p["nr"]


def _unpack(data: bytes, nr: int) -> None:
    tmp = DIR / "neu"
    shutil.rmtree(tmp, ignore_errors=True)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name in z.namelist():
            path = PurePosixPath(name)
            if name != "patch.json" and (path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name or path.parts[0] not in PARTS):
                raise ValueError(f"unerwartete Datei {name}")
        info = json.loads(z.read("patch.json"))
        if info["nr"] != nr or info["basis"] != __version__:
            raise ValueError("sie gehört zu einer anderen Version")
        z.extractall(tmp)
    shutil.rmtree(DIR / str(nr), ignore_errors=True)
    tmp.replace(DIR / str(nr))      # erst jetzt sichtbar, nie halb fertig


def back(busy: list[str]) -> None:
    """Zur installierten Version zurück."""
    _allowed(busy)
    if NOW is None:
        raise PatchError("Es läuft gerade keine Testversion.")
    if config.POINTER.exists() and _num(__version__) <= (0, 6, 0):   # kennt den gewählten Speicherort noch nicht und stünde leer da
        raise PatchError("Die installierte Version findet deine Videos am neuen Speicherort nicht. Zieh sie vorher zurück (Einstellungen → Speicher).")
    accounts.write_json(DIR / "stand.json", {"aktiv": None, "vorher": None})
    _restart()


def _restart() -> None:
    threading.Timer(1.0, lambda: os._exit(EXIT_RESTART)).start()   # erst noch die Antwort an den Browser schicken


def confirm() -> None:
    """Der Server antwortet, also taugt dieser Patch (sonst nimmt start.py beim nächsten Start den davor)."""
    if DIR and NOW is not None and (DIR / "versuch").exists():
        (DIR / str(NOW) / "ok").touch()
        (DIR / "versuch").unlink(missing_ok=True)


def cleanup() -> None:
    """Patches wegräumen, die niemand mehr braucht."""
    if not DIR or not DIR.is_dir():
        return
    stand = accounts.read_json(DIR / "stand.json", {}) or {}
    keep = {str(stand.get("aktiv")), str(stand.get("vorher"))}
    for d in DIR.iterdir():
        if d.is_dir() and d.name not in keep:
            shutil.rmtree(d, ignore_errors=True)


def status() -> dict:
    p, on = _found["patch"], enabled()
    now = accounts.read_json(DIR / str(NOW) / "patch.json", {}) or {} if DIR and NOW is not None else {}
    failed = (accounts.read_json(DIR / "fehler.json", {}) or {}).get("nr") if DIR else None
    new = p if on and p and p["basis"] == __version__ and p["nr"] > (NOW or 0) else None
    return {"moeglich": bool(DIR), "an": on, "aktiv": NOW, "notiz": now.get("notiz", ""), "neu": new, "gescheitert": failed,
            "braucht": p["basis"] if on and p and _num(p["basis"]) > _num(__version__) else None, "error": _found["error"] if on else None}
