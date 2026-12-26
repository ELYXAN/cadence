"""YouTube-Videos und Twitch-VODs in den Upload-Ordner von Cadence herunterladen (yt-dlp).

Ganze Videos: gedacht für eigene Videos oder Videos, an denen man die Rechte hat – die Oberfläche
fragt das vor jedem Download ab.
B-Roll: Suche auf YouTube und Download nur eines kurzen Abschnitts (`start_section`) nach Freigabe
durch den User im Storyboard – Content-ID-Risiko trägt der User bewusst.
"""
from __future__ import annotations

import re
import subprocess
import threading
import time
import uuid
from pathlib import Path

from glob import escape as glob_escape

from . import config, folge, twitch
from .render import slug

DOWNLOAD_DIR = config.DATA_DIR / "uploads"
BROLL_DIR = config.DATA_DIR / "broll"   # Abschnitte fremder Videos als B-Roll
QUALITIES = {"1080": 1080, "1440": 1440, "best": None}
URL_RE = re.compile(r"^https?://(www\.|m\.|music\.)?(youtube\.com|youtu\.be)/", re.I)


def video_name(stem: str) -> str:
    """Anzeigename ohne angehängte YouTube-ID: „Mein Video (fnwdR1Ks9_M)“ → „Mein Video“. Normale Wörter in Klammern bleiben."""
    m = re.search(r"\s*\(([\w-]{11})\)$", stem or "")
    return stem[:m.start()] if m and m.start() and re.search(r"\d|[_-]|[a-z][A-Z]", m[1]) and not m[1].isdigit() else stem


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


def _check_source(url: str) -> str:
    """Ganze Videos: YouTube oder ein Twitch-VOD (B-Roll-Abschnitte nur von YouTube)."""
    url = (url or "").strip()
    if vid := twitch.vod_id(url):
        return f"https://www.twitch.tv/videos/{vid}"
    if "twitch.tv/" in url:
        raise DownloadError("Bitte den Link eines einzelnen VODs verwenden (twitch.tv/videos/…).")
    return _check_url(url)


def _base_opts() -> dict:
    return {
        "quiet": True, "no_warnings": True, "noplaylist": True, "noprogress": True,
        "ffmpeg_location": str(Path(config.ffmpeg_bin()).parent),
    }


def info(url: str) -> dict:
    """Titel, Kanal, Länge und Vorschaubild – ohne Download."""
    import yt_dlp

    url = _check_source(url)
    is_twitch = bool(twitch.vod_id(url))
    try:
        with yt_dlp.YoutubeDL(_base_opts()) as ydl:
            if is_twitch:
                twitch.add_login(ydl)
            i = ydl.extract_info(url, download=False)
    except Exception as e:  # yt-dlp wirft viele Fehlertypen
        raise DownloadError(_clean_error(e))
    if i.get("_type") == "playlist":
        raise DownloadError("Das ist eine Playlist – bitte den Link eines einzelnen Videos verwenden.")
    if i.get("is_live") or i.get("live_status") == "is_live":
        raise DownloadError("Laufende Livestreams können nicht heruntergeladen werden.")
    heights = sorted({f.get("height") for f in i.get("formats", []) if f.get("height")})
    return {"id": i.get("id"), "title": i.get("title"), "channel": i.get("channel") or i.get("uploader"),
            "duration": i.get("duration"), "thumbnail": i.get("thumbnail"),
            "timestamp": i.get("timestamp"),
            "max_height": heights[-1] if heights else None, "url": i.get("webpage_url") or url}


BLOCKED = "YouTube bremst gerade die Abrufe von diesem Anschluss. Bitte in ein bis zwei Stunden noch einmal versuchen."


def is_blocked(e: Exception) -> bool:
    return "not a bot" in str(e) or "HTTP Error 429" in str(e)


def _clean_error(e: Exception) -> str:
    if is_blocked(e):
        return BLOCKED

    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "")
    if "subscriber-only" in msg:
        return twitch.subscriber_error()
    if "Private video" in msg or "Sign in" in msg:
        return "Das Video ist privat oder erfordert eine Anmeldung."
    if "unavailable" in msg.lower():
        return "Das Video ist nicht verfügbar."
    return msg[:300]


def _start_at_zero(path: Path) -> None:
    """Twitch-VODs beginnen oft nicht bei 0 (gemessen: 62 s). Ohne Neukodieren verschieben, sonst passen Transkript,
    Vorschau und Schnitt nicht zusammen."""
    probe = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", str(path)],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120)
    try:
        if abs(float(probe.stdout.strip())) < 0.1:
            return
    except ValueError:
        raise DownloadError("Die geladene Datei ist nicht lesbar. Bitte noch einmal importieren.")
    tmp = path.with_name(f"{path.stem}.null{path.suffix}")
    res = subprocess.run([config.ffmpeg_bin(), "-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i", str(path), "-map", "0:v:0", "-map", "0:a?",
                          "-c", "copy", "-movflags", "+faststart", str(tmp)], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if res.returncode:
        tmp.unlink(missing_ok=True)
        raise DownloadError(f"Die Datei ließ sich nicht fertigstellen (genug Speicherplatz frei?): {res.stderr.strip()[-200:]}")
    tmp.replace(path)


class DownloadManager:
    """Hält laufende Downloads im Speicher; jeder Download läuft in einem eigenen Thread."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.lock = threading.Lock()

    def start(self, url: str, quality: str = "1440") -> dict:
        url = _check_source(url)
        with self.lock:   # zweiter Klick auf dasselbe Video: laufenden Download weiterverwenden
            for x in self.items.values():
                if x["url"] == url and "start" not in x and x["status"] not in ("fertig", "fehler"):
                    return dict(x)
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

    def running(self) -> list[dict]:
        with self.lock:
            return [dict(x) for x in reversed(self.items.values()) if "start" not in x and x["status"] not in ("fertig", "fehler")]

    def start_section(self, url: str, start: float, end: float) -> dict:
        url = _check_url(url)
        start, end = max(0.0, float(start)), float(end)
        from .broll import MAX_DUR
        if end - start < 0.5 or end - start > MAX_DUR + 30:   # + Puffer vor/nach der Einblendung
            raise DownloadError(f"Der Abschnitt muss zwischen 0,5 s und {int(MAX_DUR // 60)} min lang sein.")
        did = uuid.uuid4().hex[:10]
        item = {"id": did, "url": url, "status": "läuft", "progress": 0.0, "speed": None, "eta": None,
                "title": None, "channel": None, "path": None, "error": None, "started": time.time(),
                "start": start, "end": end}
        with self.lock:
            self.items[did] = item
        threading.Thread(target=self._run_section, args=(item,), daemon=True).start()
        return dict(item)

    def section(self, url: str, start: float, end: float) -> dict:
        """Abschnitt laden und darauf warten (für die automatische Materialsuche)."""
        item = {"id": uuid.uuid4().hex[:10], "url": _check_url(url), "status": "läuft", "progress": 0.0, "eta": None, "title": None,
                "channel": None, "path": None, "error": None, "start": max(0.0, float(start)), "end": float(end)}
        self._run_section(item)
        return item

    def _run_section(self, item: dict) -> None:
        import yt_dlp

        BROLL_DIR.mkdir(parents=True, exist_ok=True)

        try:
            meta = info(item["url"])
            if meta.get("duration") and item["start"] >= meta["duration"]:
                raise DownloadError("Der Startpunkt liegt hinter dem Videoende.")
            item.update(title=meta["title"], channel=meta["channel"], url=meta["url"])
            name = f"{file_title(meta['title'] or meta['id'], 90)} ({meta['id']}) {_clock(item['start'])}-{_clock(item['end'])}"
            target = BROLL_DIR / f"{name}.mp4"
            outtmpl = str(BROLL_DIR / f"{name.replace('%', '%%')}.%(ext)s")
            pfile = BROLL_DIR / f".progress-{item['id']}.txt"
            for attempt in (1, 2):   # ffmpeg bricht gelegentlich ab (einmal beobachtet) – dann ein zweiter Versuch
                if target.exists():
                    break
                stop = threading.Event()
                threading.Thread(target=_watch_progress, args=(item, pfile, stop), daemon=True).start()
                try:
                    with yt_dlp.YoutubeDL(_section_opts(item["start"], item["end"], outtmpl, pfile)) as ydl:
                        ydl.download([meta["url"]])
                except Exception:
                    if attempt == 2:
                        raise
                    item.update(progress=0.0, eta=None)
                finally:
                    stop.set()
                    pfile.unlink(missing_ok=True)
            if not target.exists():
                target = next(iter(sorted(BROLL_DIR.glob(f"{glob_escape(name)}.*"))), None)
                if not target:
                    raise DownloadError("Download abgeschlossen, aber keine Datei gefunden.")
            item.update(status="fertig", progress=1.0, path=str(target))
        except Exception as e:
            item.update(status="fehler", error=e.args[0] if isinstance(e, DownloadError) else _clean_error(e))

    def _run(self, item: dict, height: int | None) -> None:
        import yt_dlp

        DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        limit = f"[height<={height}]" if height else ""
        parts = {"bytes": {}}
        vid = twitch.vod_id(item["url"])

        def hook(d):
            if d["status"] == "downloading":
                # Video und Ton kommen als zwei Dateien – Fortschritt über beide zusammen
                parts["bytes"][d.get("filename")] = (d.get("downloaded_bytes") or 0,
                                                     d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
                done = sum(a for a, _ in parts["bytes"].values())
                total = sum(b for _, b in parts["bytes"].values()) or 1
                share = done / total * (0.97 if len(parts["bytes"]) > 1 else 0.6)
                if vid:   # Twitch: eine Datei aus vielen Stücken
                    share = (d.get("fragment_index") or 0) / (d.get("fragment_count") or 1) * 0.97
                item.update(progress=min(0.97, share),
                            speed=d.get("speed"), eta=d.get("eta"))
            elif d["status"] == "finished":
                item["status"] = "läuft"

        def post_hook(d):
            if d.get("status") == "started" and d.get("postprocessor") in ("Merger", "FixupM3u8"):
                item.update(status="zusammenführen", progress=0.97)

        try:
            if vid and (have := twitch.loaded(vid)):
                item.update(status="fertig", progress=1.0, path=str(have), title=have.stem)
                return
            meta = info(item["url"])
            item["title"] = meta["title"]
            name = file_title(meta["title"] or meta["id"])
            if vid:   # Streams heißen oft gleich: Datum dazu, sonst gälte der falsche als „schon geladen“
                day = time.strftime(" (%d.%m.%Y)", time.localtime(meta["timestamp"])) if meta.get("timestamp") else f" ({vid})"
                name = file_title(meta["title"], 130) + day
                if (DOWNLOAD_DIR / f"{name}.mp4").exists():
                    name = f"{file_title(meta['title'], 130)} ({vid})"
            target = DOWNLOAD_DIR / f"{name}.mp4"
            # schon geladen? (auch unter dem früheren Namensschema „titel-als-slug-<id>“)
            old = DOWNLOAD_DIR / f"{slug(meta['title'] or meta['id'], 60)}-{meta['id']}.mp4"
            for done in () if vid else (target, old):
                if done.exists():
                    folge.remember(done, meta["id"], meta["title"])
                    item.update(status="fertig", progress=1.0, path=str(done))
                    return
            for rest in DOWNLOAD_DIR.glob(f"{glob_escape(name)}.*"):   # Reste eines abgebrochenen Downloads
                if rest.suffix in (".part", ".ytdl") or re.search(r"\.f\d+$", rest.stem):
                    rest.unlink(missing_ok=True)
            if not vid and any(DOWNLOAD_DIR.glob(f"{glob_escape(name)}.*")):  # gleicher Titel, anderes Video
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
            if vid:   # Bild und Ton stecken in einer Datei
                opts.update(format=f"b{limit}/b", concurrent_fragment_downloads=8)
            print(f"Download läuft: {name}")
            with yt_dlp.YoutubeDL(opts) as ydl:
                if vid:
                    twitch.add_login(ydl)
                ydl.download([meta["url"]])
            found = target if target.exists() else next(iter(sorted(DOWNLOAD_DIR.glob(f"{glob_escape(name)}.*"))), None)
            if not found:
                raise DownloadError("Download abgeschlossen, aber keine Datei gefunden.")
            if vid:
                item.update(status="zusammenführen", progress=0.97)
                _start_at_zero(found)
                twitch.remember(vid, found)
            else:
                folge.remember(found, meta["id"], meta["title"])
            item.update(status="fertig", progress=1.0, path=str(found))
            print(f"Download fertig: {found.name}")
        except Exception as e:
            item.update(status="fehler", error=e.args[0] if isinstance(e, DownloadError) else _clean_error(e))
            print(f"Fehler beim Download: {item['error']}")


# ---------------------------------------------------------------- B-Roll: YouTube-Suche + Abschnitt laden

# Hinweise im Titel → Punkte: reines Gameplay ohne Kommentar zählt am meisten, Reaktionen/Reviews/Facecam schlecht
_HINTS = [("no commentary", "ohne Kommentar", 3), ("no talking", "ohne Kommentar", 3), ("ohne kommentar", "ohne Kommentar", 3),
          ("keine kommentare", "ohne Kommentar", 3), ("gameplay", "Gameplay", 1), ("walkthrough", "Walkthrough", 1),
          ("longplay", "Longplay", 1), ("full game", "ganzes Spiel", 1), ("4k", "4K", 1), ("2160p", "4K", 1),
          ("1440p", "1440p", 1), ("60fps", "60 fps", 1), ("60 fps", "60 fps", 1),
          ("reaction", "Reaktion", -3), ("react", "Reaktion", -3), ("review", "Review", -3), ("trailer", "Trailer", -2),
          ("facecam", "Facecam", -3), ("livestream", "Stream", -2), ("#shorts", "Short", -3), ("tier list", "Tierlist", -3),
          ("explained", "Erklärvideo", -2), ("podcast", "Podcast", -3), ("compilation", "Zusammenschnitt", -1),
          ("meme", "Meme", -2)]


def _rate(title: str, duration: float | None) -> tuple[int, list[str], list[str]]:
    t = (title or "").lower()
    hits = {}
    for key, label, pts in _HINTS:
        if key in t:
            hits[label] = pts   # gleiche Bezeichnung nur einmal zählen
    if duration and duration < 60:
        hits["sehr kurz"] = -3
    good = [k for k, v in hits.items() if v > 0]
    bad = [k for k, v in hits.items() if v < 0]
    return sum(hits.values()), good, bad


def search(query: str, n: int = 12) -> list[dict]:
    """YouTube-Suche für B-Roll-Material (nur Metadaten, kein Download). Passendes reines Gameplay zuerst."""
    import yt_dlp

    query = (query or "").strip()
    if not query:
        raise DownloadError("Bitte einen Suchbegriff eingeben.")
    try:
        with yt_dlp.YoutubeDL({**_base_opts(), "extract_flat": "in_playlist", "skip_download": True}) as ydl:
            res = ydl.extract_info(f"ytsearch{max(1, min(n, 25))}:{query}", download=False)
    except Exception as e:
        raise DownloadError(_clean_error(e))
    out = []
    for rank, e in enumerate(res.get("entries") or []):
        if not e or not e.get("id") or e.get("live_status") in ("is_live", "is_upcoming"):
            continue
        score, good, bad = _rate(e.get("title"), e.get("duration"))
        out.append({"id": e["id"], "title": e.get("title"), "channel": e.get("channel") or e.get("uploader"),
                    "duration": e.get("duration"), "views": e.get("view_count"),
                    "thumbnail": f"https://i.ytimg.com/vi/{e['id']}/mqdefault.jpg",
                    "url": f"https://www.youtube.com/watch?v={e['id']}",
                    "good": good, "bad": bad, "score": score, "rank": rank})
    out.sort(key=lambda r: (-r["score"], r["rank"]))  # passendes reines Gameplay zuerst, sonst YouTube-Reihenfolge
    return out


def _clock(s: float) -> str:
    s = int(s)
    return f"{s // 60}-{s % 60:02d}"


def _section_opts(start: float, end: float, outtmpl: str, progress_file: Path) -> dict:
    from yt_dlp.utils import download_range_func

    # Für den genauen Schnitt kodiert ffmpeg den Abschnitt neu. Engpass ist YouTube (~1,2 MB/s pro Verbindung,
    # ≈ 1,8× Echtzeit), nicht der Encoder – NVENC war nicht schneller, aber die Datei 3× größer.
    # yt-dlp meldet bei Abschnitten keinen Fortschritt → ffmpeg schreibt ihn per -progress in eine Datei.
    args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-progress", str(progress_file)]
    return {
        **_base_opts(),
        "format": ("bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/"
                   "bv*[height<=1080]+ba/b[height<=1080]/b"),
        "merge_output_format": "mp4",
        "download_ranges": download_range_func(None, [(start, end)]),
        "force_keyframes_at_cuts": True,   # genauer Schnitt statt nächstem Keyframe
        "external_downloader_args": {"ffmpeg_o": args},
        "outtmpl": outtmpl, "retries": 5, "fragment_retries": 5,
    }


def _watch_progress(item: dict, progress_file: Path, stop: threading.Event) -> None:
    """Liest out_time aus der -progress-Datei von ffmpeg → item["progress"] und Restzeit."""
    total = max(0.5, item["end"] - item["start"])
    while not stop.wait(0.5):
        try:
            lines = progress_file.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        us = [ln.split("=", 1)[1] for ln in lines if ln.startswith("out_time_us=")]
        sp = [ln.split("=", 1)[1].rstrip("x") for ln in lines if ln.startswith("speed=")]
        try:
            done = int(us[-1]) / 1e6 if us else 0.0
            speed = float(sp[-1]) if sp and sp[-1] not in ("N/A", "") else None
        except ValueError:
            continue
        item["progress"] = min(0.97, max(0.0, done / total))
        item["eta"] = round((total - done) / speed) if speed else None
