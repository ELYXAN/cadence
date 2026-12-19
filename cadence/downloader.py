"""YouTube-Videos in den Upload-Ordner von Cadence herunterladen (yt-dlp).

Gedacht für eigene Videos oder Videos, an denen man die Rechte hat – die Oberfläche
fragt das vor jedem Download ab.
"""
from __future__ import annotations

import re
import threading
import time
import uuid
from pathlib import Path

from glob import escape as glob_escape

from . import config
from .render import slug

DOWNLOAD_DIR = config.DATA_DIR / "uploads"
QUALITIES = {"1080": 1080, "1440": 1440, "best": None}
URL_RE = re.compile(r"^https?://(www\.|m\.|music\.)?(youtube\.com|youtu\.be)/", re.I)


class DownloadError(Exception):
    pass


def file_title(title: str, max_len: int = 150) -> str:
    """Originaltitel als Dateiname: nur Zeichen weg, die Windows verbietet (bzw. die ffmpeg-Filter stören).
    „Trophy Hunter am LIMIT?! Mehr Spiele | Folge 23“ → „Trophy Hunter am LIMIT! Mehr Spiele - Folge 23“"""
    t = re.sub(r"\s*\|\s*", " - ", title or "")
    t = re.sub(r'[<>:"/\\?*\x00-\x1f\']', "", t)
    t = re.sub(r"\s+", " ", t).strip().rstrip(". ")
    return t[:max_len].rstrip(". ") or "video"


def _check_url(url: str) -> str:
    url = (url or "").strip()
    if not URL_RE.match(url):
        raise DownloadError("Bitte einen YouTube-Link einfügen (youtube.com/… oder youtu.be/…).")
    return url


def _base_opts() -> dict:
    return {
        "quiet": True, "no_warnings": True, "noplaylist": True, "noprogress": True,
        "ffmpeg_location": str(Path(config.ffmpeg_bin()).parent),
    }


def info(url: str) -> dict:
    """Titel, Kanal, Länge und Vorschaubild – ohne Download."""
    import yt_dlp

    url = _check_url(url)
    try:
        with yt_dlp.YoutubeDL(_base_opts()) as ydl:
            i = ydl.extract_info(url, download=False)
    except Exception as e:  # yt-dlp wirft viele Fehlertypen
        raise DownloadError(_clean_error(e))
    if i.get("_type") == "playlist":
        raise DownloadError("Das ist eine Playlist – bitte den Link eines einzelnen Videos verwenden.")
    if i.get("is_live"):
        raise DownloadError("Laufende Livestreams können nicht heruntergeladen werden.")
    heights = sorted({f.get("height") for f in i.get("formats", []) if f.get("height")})
    return {"id": i.get("id"), "title": i.get("title"), "channel": i.get("channel") or i.get("uploader"),
            "duration": i.get("duration"), "thumbnail": i.get("thumbnail"),
            "max_height": heights[-1] if heights else None, "url": i.get("webpage_url") or url}


def _clean_error(e: Exception) -> str:
    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "")
    if "Private video" in msg or "Sign in" in msg:
        return "Das Video ist privat oder erfordert eine Anmeldung."
    if "unavailable" in msg.lower():
        return "Das Video ist nicht verfügbar."
    return msg[:300]


class DownloadManager:
    """Hält laufende Downloads im Speicher; jeder Download läuft in einem eigenen Thread."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.lock = threading.Lock()

    def start(self, url: str, quality: str = "1440") -> dict:
        url = _check_url(url)
        height = QUALITIES.get(quality, 1440)
        did = uuid.uuid4().hex[:10]
        item = {"id": did, "url": url, "status": "läuft", "progress": 0.0, "speed": None, "eta": None,
                "title": None, "path": None, "error": None, "started": time.time()}
        with self.lock:
            self.items[did] = item
        threading.Thread(target=self._run, args=(item, height), daemon=True).start()
        return dict(item)

    def get(self, did: str) -> dict | None:
        with self.lock:
            item = self.items.get(did)
            return dict(item) if item else None

    def _run(self, item: dict, height: int | None) -> None:
        import yt_dlp

        DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        limit = f"[height<={height}]" if height else ""
        parts = {"bytes": {}}

        def hook(d):
            if d["status"] == "downloading":
                # Video und Ton kommen als zwei Dateien – Fortschritt über beide zusammen
                parts["bytes"][d.get("filename")] = (d.get("downloaded_bytes") or 0,
                                                     d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
                done = sum(a for a, _ in parts["bytes"].values())
                total = sum(b for _, b in parts["bytes"].values()) or 1
                item.update(progress=min(0.97, done / total * (0.97 if len(parts["bytes"]) > 1 else 0.6)),
                            speed=d.get("speed"), eta=d.get("eta"))
            elif d["status"] == "finished":
                item["status"] = "läuft"

        def post_hook(d):
            if d.get("status") == "started" and d.get("postprocessor") == "Merger":
                item.update(status="zusammenführen", progress=0.97)

        try:
            meta = info(item["url"])
            item["title"] = meta["title"]
            name = file_title(meta["title"] or meta["id"])
            target = DOWNLOAD_DIR / f"{name}.mp4"
            # schon geladen? (auch unter dem früheren Namensschema „titel-als-slug-<id>“)
            old = DOWNLOAD_DIR / f"{slug(meta['title'] or meta['id'], 60)}-{meta['id']}.mp4"
            for done in (target, old):
                if done.exists():
                    item.update(status="fertig", progress=1.0, path=str(done))
                    return
            if any(DOWNLOAD_DIR.glob(f"{glob_escape(name)}.*")):  # gleicher Titel, anderes Video
                name = f"{name} ({meta['id']})"
                target = DOWNLOAD_DIR / f"{name}.mp4"
            opts = {
                **_base_opts(),
                # MP4/H.264 + AAC bevorzugen (läuft überall), sonst bestes Format und nach MP4 zusammenführen
                "format": (f"bv*{limit}[vcodec^=avc1]+ba[ext=m4a]/bv*{limit}[ext=mp4]+ba[ext=m4a]/"
                           f"bv*{limit}+ba/b{limit}/b"),
                "merge_output_format": "mp4",
                "outtmpl": str(DOWNLOAD_DIR / f"{name.replace('%', '%%')}.%(ext)s"),
                "progress_hooks": [hook], "postprocessor_hooks": [post_hook],
                "retries": 5, "fragment_retries": 5, "concurrent_fragment_downloads": 4,
            }
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([meta["url"]])
            found = target if target.exists() else next(iter(sorted(DOWNLOAD_DIR.glob(f"{glob_escape(name)}.*"))), None)
            if not found:
                raise DownloadError("Download abgeschlossen, aber keine Datei gefunden.")
            item.update(status="fertig", progress=1.0, path=str(found))
        except Exception as e:
            item.update(status="fehler", error=e.args[0] if isinstance(e, DownloadError) else _clean_error(e))
