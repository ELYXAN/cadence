"""Ganze Folge zu einem Video: das lange YouTube-Video, aus dem die Shorts stammen.

Der Link steht unter jeder Beschreibung (texte.py). Den Knopf im Short („Ähnliches Video“) gibt YouTube nicht über die Schnittstelle frei, den setzt
der User in YouTube Studio; ein Post merkt sich in details.folge, ob das noch offen ist (posts.py).

Gefunden wird die Folge über die Video-ID (Download von YouTube) oder den Titel auf dem verbundenen Kanal. Je Video in <Job>/folge.json:
{id, title, auto} oder {aus: true}. Fehlt die Datei, wird bei Bedarf neu gesucht: Die Folge geht oft erst nach dem Schneiden online.
"""
from __future__ import annotations

import re
import threading
import time
from difflib import SequenceMatcher
from pathlib import Path

import requests

from . import accounts, config, youtube

FILE = "folge.json"
SOURCES = config.DATA_DIR / "youtube_quellen.json"   # Dateiname → {id, title} eines Downloads
SHORT_MAX = 180    # so kurz ist ein Short, keine Folge
CACHE_SECONDS = 600
_cache: dict = {"at": 0.0, "kanal": None, "items": []}
_lock = threading.Lock()


class FolgeError(ValueError):
    pass


def video_id(text: str) -> str | None:
    text = (text or "").strip()
    m = re.search(r"(?:youtu\.be/|[?&]v=|youtube\.com/(?:live|embed|shorts|video)/|studio\.youtube\.com/video/)([\w-]{11})(?![\w-])", text)
    return m[1] if m else None


def address(folge: dict | None) -> str:
    return f"youtu.be/{folge['id']}" if folge and folge.get("id") else ""


def remember(path: Path, vid: str, title: str) -> None:
    """Beim Download gemerkt, damit die Folge später sicher feststeht."""
    known = accounts.read_json(SOURCES, {}) or {}
    accounts.write_json(SOURCES, {**known, path.name: {"id": vid, "title": title}})


def episodes() -> list[dict]:
    """Lange, öffentliche oder nicht gelistete Videos des verbundenen Kanals, neueste zuerst."""
    with _lock:
        channel = youtube.status()["connected_at"]   # neu verbunden, vielleicht mit einem anderen Kanal
        if channel != _cache["kanal"] or time.time() - _cache["at"] > CACHE_SECONDS:
            _cache.update(items=youtube.long_videos(SHORT_MAX), at=time.time(), kanal=channel)
        return _cache["items"]


def _norm(title: str) -> str:
    return " ".join(re.findall(r"\w+", re.sub(r"#\w+", " ", title.lower())))


def _number(title: str) -> str | None:
    m = re.search(r"\b(?:episode|folge|ep|teil)\b\.?\s*#?\s*(\d+)", title, re.I)
    return m[1].lstrip("0") if m else None


def match(name: str, items: list[dict]) -> dict | None:
    """Passende Folge zum Dateinamen. Lieber keine als eine falsche: Eine andere Folgennummer schließt aus, und es muss einen klaren Sieger geben."""
    own, nr = _norm(name), _number(name)
    rated = []
    for i in items:
        other = _number(i["title"])
        if nr and other and nr != other:
            continue
        score = SequenceMatcher(None, own, _norm(i["title"]), autojunk=False).ratio()
        if score >= (0.6 if nr and nr == other else 0.88):
            rated.append((score, i))
    rated.sort(key=lambda r: -r[0])
    if not rated or len(rated) > 1 and rated[0][0] - rated[1][0] < 0.03:
        return None
    return rated[0][1]


def for_job(job: Path, search: bool = True) -> dict | None:
    """Folge des Videos; search=False nimmt nur die schon bekannte."""
    known = accounts.read_json(job / FILE)
    if known:
        return None if known.get("aus") else known
    if not search:
        return None
    video = Path(str((accounts.read_json(job / "job.json", {}) or {}).get("video") or "").replace("\\", "/"))
    found = (accounts.read_json(SOURCES, {}) or {}).get(video.name)
    if not found and youtube.status()["connected"]:
        items = episodes()
        old = re.search(r"[(\[]([\w-]{11})[)\]]$", video.stem)   # früher stand die ID im Dateinamen
        found = next((i for i in items if old and i["id"] == old[1]), None) or match(video.stem, items)
    if not found:
        return None
    folge = {"id": found["id"], "title": found["title"], "auto": True}
    accounts.write_json(job / FILE, folge)
    return folge


def find(job: Path) -> dict | None:
    """Wie for_job, aber ein Fehler bei YouTube hält nichts auf."""
    try:
        return for_job(job)
    except Exception as exc:
        print(f"Ganze Folge nicht gefunden: {exc}")
        return None


def choose(job: Path, link: str | None = None, off: bool = False) -> dict | None:
    """Von Hand gewählt: Link bzw. Video-ID, oder ohne Verlinkung."""
    if off:
        accounts.write_json(job / FILE, {"aus": True})
        return None
    vid = link if re.fullmatch(r"[\w-]{11}", link or "") else video_id(link or "")
    if not vid:
        raise FolgeError("Das ist kein Link zu einem YouTube-Video.")
    title = next((i["title"] for i in _cache["items"] if i["id"] == vid), None) or _title(vid)
    folge = {"id": vid, "title": title, "auto": False}
    accounts.write_json(job / FILE, folge)
    return folge


def _title(vid: str) -> str:
    try:
        r = requests.get("https://www.youtube.com/oembed", params={"url": f"https://www.youtube.com/watch?v={vid}", "format": "json"}, timeout=15)
    except requests.RequestException:
        raise FolgeError("YouTube ist gerade nicht erreichbar.")
    if r.status_code != 200:
        raise FolgeError("Dieses Video gibt es nicht oder es ist privat. Es muss öffentlich oder nicht gelistet sein.")
    return r.json().get("title") or vid
