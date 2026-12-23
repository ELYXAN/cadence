"""Stil-Lernen: Stilprofile aus erfolgreichen Vorbild-Kanälen und optional eigenen Videos.

Quellen eines Stils:
- Vorbild-Kanäle (YouTube Data API, nur Metadaten: Titel, Aufrufe, Länge, Veröffentlichungszeit).
  Es werden keine fremden Videos heruntergeladen.
- Videos aus einem lokalen Ordner (eigene oder Referenzvideos): Länge, Hook-Sätze (Whisper) und
  Optik (Claude schaut sich Standbilder an und leitet den Untertitel-Stil ab).

Ergebnis ist ein Stilprofil (JSON) mit Regeln für Titel und Hooks, idealen Längen, Beispielen,
Veröffentlichungszeiten und Untertitel-Einstellungen. Es fließt in die Clip-Auswahl, die Titel, die
Untertitel und die Long-Form-Skripte ein.
"""
from __future__ import annotations

import json
import re
import shutil
import statistics
import subprocess
import threading
import time
import traceback
import uuid
from collections import Counter
from datetime import datetime
from pathlib import Path

import requests

from . import accounts, config, llm, references

STYLES_DIR = config.DATA_DIR / "styles"
API = "https://www.googleapis.com/youtube/v3"
KEY_FILE = "youtube_api_key.json"
VIDEO_EXT = {".mp4", ".mkv", ".mov", ".webm", ".m4v"}
SHORT_MAX_SEC = 180

DEFAULT_SUBTITLES = {"position": "mitte", "highlight": "#FFE500", "uppercase": False, "words": 3, "size": "mittel",
                     "animation": "bunt", "font": "Montserrat Black", "emphasis_color": "#FF3B5C"}

# Schnitt/Tempo – wird vom Renderer umgesetzt (render.py)
CUT_LEVELS = ("aus", "sanft", "normal", "stark")
DEFAULT_CUT = {"jumpcuts": "normal", "zoom_alle": 0, "zoom_staerke": 8}

_lock = threading.RLock()
_running: set[str] = set()


class StyleError(RuntimeError):
    pass


# ---------------------------------------------------------------- Speicher

def _path(style_id: str) -> Path:
    p = (STYLES_DIR / f"{style_id}.json").resolve()
    if p.parent != STYLES_DIR.resolve():
        raise StyleError("Ungültige Stil-ID")
    return p


def load(style_id: str) -> dict:
    p = _path(style_id)
    if not p.exists():
        raise StyleError(f"Stil '{style_id}' nicht gefunden")
    return json.loads(p.read_text(encoding="utf-8"))


def save(style: dict) -> dict:
    with _lock:
        STYLES_DIR.mkdir(parents=True, exist_ok=True)
        style["updated"] = datetime.now().isoformat(timespec="seconds")
        accounts.write_json(_path(style["id"]), style)
    return style


def list_styles() -> list[dict]:
    if not STYLES_DIR.exists():
        return []
    out = []
    for p in STYLES_DIR.glob("*.json"):
        try:
            s = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        s["running"] = s["id"] in _running
        out.append(s)
    return sorted(out, key=lambda s: s.get("created", ""), reverse=True)


FORMATS = ("shorts", "long", "beide")


def create(name: str, fmt: str = "shorts") -> dict:
    name = (name or "").strip() or "Neuer Stil"
    style = {
        "id": uuid.uuid4().hex[:10], "name": name, "created": datetime.now().isoformat(timespec="seconds"),
        "format": fmt if fmt in FORMATS else "shorts", "aspekte": {},
        "channels": [], "folder": None, "status": "neu", "stage": "Quellen hinzufügen", "error": None,
        "profile": None, "subtitles": dict(DEFAULT_SUBTITLES),
    }
    return save(style)


def delete(style_id: str) -> None:
    _path(style_id).unlink(missing_ok=True)
    shutil.rmtree(STYLES_DIR / style_id, ignore_errors=True)


def update(style_id: str, patch: dict) -> dict:
    style = load(style_id)
    if "name" in patch:
        style["name"] = str(patch["name"]).strip() or style["name"]
    if patch.get("format") in FORMATS:
        style["format"] = patch["format"]
    if isinstance(patch.get("aspekte"), dict):
        # Stil-Baukasten: pro Aspekt Referenzen (IDs aus content/references) und eine eigene Notiz
        asp = {}
        for k, v in patch["aspekte"].items():
            if k not in references.ASPECTS or not isinstance(v, dict):
                continue
            refs = [r for r in dict.fromkeys(v.get("refs") or []) if isinstance(r, str)]
            notiz = str(v.get("notiz") or "").strip()
            if refs or notiz:
                asp[k] = {"refs": refs, "notiz": notiz}
        style["aspekte"] = asp
    if isinstance(patch.get("schnitt"), dict):
        style["schnitt"] = clean_cut({**cut_params(style), **patch["schnitt"]})
        style["schnitt_manuell"] = True  # von Hand gesetzt → Analyse überschreibt nicht
    if isinstance(patch.get("subtitles"), dict):
        style["subtitles"] = {**style.get("subtitles", DEFAULT_SUBTITLES),
                              **{k: v for k, v in patch["subtitles"].items() if k in DEFAULT_SUBTITLES}}
    return save(style)


DEFAULT_KEYS = {"shorts": "style_id", "long": "style_id_long"}


def default_style_id(kind: str = "shorts") -> str | None:
    data = accounts.read_json(config.DATA_DIR / "settings.json", {}) or {}
    key = DEFAULT_KEYS.get(kind, "style_id")
    if key not in data:  # früher gab es nur einen Standard für alles – der gilt weiter, bis einer gesetzt wird
        key = "style_id"
    return data.get(key)


def defaults() -> dict:
    return {k: default_style_id(k) for k in DEFAULT_KEYS}


def set_default(style_id: str | None, kind: str = "shorts") -> None:
    data = accounts.read_json(config.DATA_DIR / "settings.json", {}) or {}
    data[DEFAULT_KEYS.get(kind, "style_id")] = style_id
    accounts.write_json(config.DATA_DIR / "settings.json", data)


def clean_cut(c: dict) -> dict:
    lvl = c.get("jumpcuts") if c.get("jumpcuts") in CUT_LEVELS else DEFAULT_CUT["jumpcuts"]
    try:
        every = float(c.get("zoom_alle") or 0)
    except (TypeError, ValueError):
        every = 0
    every = 0 if every <= 0 else round(max(1.5, min(every, 12)), 1)
    try:
        strength = int(c.get("zoom_staerke") or DEFAULT_CUT["zoom_staerke"])
    except (TypeError, ValueError):
        strength = DEFAULT_CUT["zoom_staerke"]
    return {"jumpcuts": lvl, "zoom_alle": every, "zoom_staerke": max(3, min(strength, 25))}


def cut_params(style: dict | None) -> dict:
    """Schnitt-Parameter eines Stils (oder Standard ohne Stil)."""
    return clean_cut((style or {}).get("schnitt") or DEFAULT_CUT)


def fix_choice(style_id: str | None, kind: str = "shorts") -> str:
    """Beim Anlegen „Standard“ durch den konkreten Stil ersetzen – sonst ändert sich ein Job still,
    wenn später der Standard wechselt. Ergebnis: Stil-ID oder "keiner"."""
    if style_id in (None, "", "standard"):
        return default_style_id(kind) or "keiner"
    if style_id == "keiner":
        return "keiner"
    load(style_id)  # wirft StyleError, wenn es den Stil nicht gibt
    return style_id


def usable(style: dict) -> bool:
    """Wirkt ein Stil schon? Ja, wenn analysiert oder im Baukasten etwas hinterlegt ist."""
    return bool(style.get("profile") or style.get("aspekte") or style.get("schnitt_manuell"))


def resolve(style_id: str | None, kind: str = "shorts") -> dict | None:
    """Stil für einen Job: angegebener, sonst Standard für das Format (Shorts/Long-Form), sonst keiner."""
    sid = style_id if style_id not in (None, "", "standard") else default_style_id(kind)
    if not sid or style_id == "keiner":
        return None
    try:
        s = load(sid)
    except StyleError:
        return None
    return s if usable(s) else None


# ---------------------------------------------------------------- YouTube Data API (Vorbild-Kanäle)

def api_key() -> str:
    data = accounts.read_json(accounts.secret_path(KEY_FILE))
    if not data or not data.get("key"):
        raise StyleError("Kein YouTube-API-Schlüssel hinterlegt (Konten → YouTube-Daten-API).")
    return data["key"]


def save_api_key(key: str) -> None:
    key = key.strip()
    if not key:
        raise StyleError("Bitte einen API-Schlüssel eingeben.")
    accounts.write_json(accounts.secret_path(KEY_FILE), {"key": key})


def has_api_key() -> bool:
    return bool((accounts.read_json(accounts.secret_path(KEY_FILE)) or {}).get("key"))


def _get(endpoint: str, **params) -> dict:
    params["key"] = api_key()
    try:
        r = requests.get(f"{API}/{endpoint}", params=params, timeout=30)
        data = r.json()
    except (requests.RequestException, ValueError) as exc:
        raise StyleError(f"YouTube-API nicht erreichbar: {exc}")
    if "error" in data:
        err = data["error"]
        raise StyleError(f"YouTube-API: {err.get('message', err)}")
    return data


def _parse_duration(iso: str) -> int:
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def resolve_channel(text: str) -> dict:
    """Akzeptiert @handle, Kanal-URL (/@name, /channel/UC…) oder Kanal-ID."""
    t = text.strip()
    m = re.search(r"(UC[\w-]{22})", t)
    params = {"part": "snippet,contentDetails,statistics"}
    if m:
        params["id"] = m.group(1)
    else:
        h = re.search(r"@([\w.\-]+)", t)
        handle = h.group(1) if h else t.rstrip("/").split("/")[-1]
        if not handle:
            raise StyleError("Kanal nicht erkannt. Bitte @Name oder Kanal-Link angeben.")
        params["forHandle"] = f"@{handle}"
    items = _get("channels", **params).get("items", [])
    if not items:
        raise StyleError(f"Kanal „{text}“ nicht gefunden.")
    c = items[0]
    return {
        "id": c["id"], "title": c["snippet"]["title"], "handle": c["snippet"].get("customUrl"),
        "thumbnail": c["snippet"].get("thumbnails", {}).get("default", {}).get("url"),
        "subscribers": int(c.get("statistics", {}).get("subscriberCount", 0) or 0),
        "video_count": int(c.get("statistics", {}).get("videoCount", 0) or 0),
        "uploads": c["contentDetails"]["relatedPlaylists"]["uploads"],
    }


def fetch_videos(uploads_playlist: str, limit: int = 250) -> list[dict]:
    ids, token = [], None
    while len(ids) < limit:
        data = _get("playlistItems", part="contentDetails", playlistId=uploads_playlist, maxResults=50,
                    **({"pageToken": token} if token else {}))
        ids += [it["contentDetails"]["videoId"] for it in data.get("items", [])]
        token = data.get("nextPageToken")
        if not token:
            break
    videos = []
    for i in range(0, min(len(ids), limit), 50):
        data = _get("videos", part="snippet,contentDetails,statistics", id=",".join(ids[i:i + 50]))
        for v in data.get("items", []):
            st = v.get("statistics", {})
            videos.append({
                "id": v["id"], "title": v["snippet"]["title"],
                "description": (v["snippet"].get("description") or "")[:300],
                "published": v["snippet"].get("publishedAt"),
                "duration": _parse_duration(v["contentDetails"].get("duration")),
                "views": int(st.get("viewCount", 0) or 0), "likes": int(st.get("likeCount", 0) or 0),
                "comments": int(st.get("commentCount", 0) or 0),
                "tags": (v["snippet"].get("tags") or [])[:15],
            })
    return videos


def add_channel(style_id: str, text: str) -> dict:
    style = load(style_id)
    ch = resolve_channel(text)
    if any(c["id"] == ch["id"] for c in style["channels"]):
        raise StyleError(f"„{ch['title']}“ ist schon in diesem Stil.")
    ch["videos"] = fetch_videos(ch["uploads"])
    ch["fetched"] = datetime.now().isoformat(timespec="seconds")
    style["channels"].append(ch)
    style["stage"] = "Quellen bereit – jetzt analysieren"
    return save(style)


def remove_channel(style_id: str, channel_id: str) -> dict:
    style = load(style_id)
    style["channels"] = [c for c in style["channels"] if c["id"] != channel_id]
    return save(style)


def set_folder(style_id: str, path: str | None, max_videos: int = 12) -> dict:
    style = load(style_id)
    if path:
        p = Path(path)
        if not p.is_dir():
            raise StyleError("Ordner nicht gefunden.")
        files = [f for f in p.rglob("*") if f.suffix.lower() in VIDEO_EXT]
        style["folder"] = {"path": str(p), "count": len(files), "max_videos": int(max_videos)}
    else:
        style["folder"] = None
    return save(style)


# ---------------------------------------------------------------- Kennzahlen aus Metadaten

_EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")


def _title_features(titles: list[str]) -> dict:
    if not titles:
        return {}
    n = len(titles)
    return {
        "laenge_median": int(statistics.median(len(t) for t in titles)),
        "mit_emoji": round(sum(bool(_EMOJI.search(t)) for t in titles) / n, 2),
        "mit_frage": round(sum("?" in t for t in titles) / n, 2),
        "mit_ausruf": round(sum("!" in t for t in titles) / n, 2),
        "mit_zahl": round(sum(bool(re.search(r"\d", t)) for t in titles) / n, 2),
        "mit_grossbuchstaben_wort": round(sum(bool(re.search(r"\b[A-ZÄÖÜ]{3,}\b", t)) for t in titles) / n, 2),
        "mit_hashtag": round(sum("#" in t for t in titles) / n, 2),
    }


def channel_stats(videos: list[dict]) -> dict:
    out = {}
    for kind, sel in (("shorts", lambda v: v["duration"] <= SHORT_MAX_SEC), ("long", lambda v: v["duration"] > SHORT_MAX_SEC)):
        vs = sorted([v for v in videos if sel(v) and v["duration"] > 0], key=lambda v: -v["views"])
        if len(vs) < 3:
            continue
        k = max(3, len(vs) // 5)
        top, rest = vs[:k], vs[k:]
        hours = Counter(datetime.fromisoformat(v["published"].replace("Z", "+00:00")).astimezone().hour for v in top if v.get("published"))
        days = Counter(datetime.fromisoformat(v["published"].replace("Z", "+00:00")).astimezone().strftime("%A") for v in top if v.get("published"))
        out[kind] = {
            "anzahl": len(vs),
            "views_median": int(statistics.median(v["views"] for v in vs)),
            "views_top_median": int(statistics.median(v["views"] for v in top)),
            "laenge_top_median_s": int(statistics.median(v["duration"] for v in top)),
            "laenge_rest_median_s": int(statistics.median(v["duration"] for v in rest)) if rest else None,
            "titel_top": _title_features([v["title"] for v in top]),
            "titel_rest": _title_features([v["title"] for v in rest]),
            "beste_stunden": [h for h, _ in hours.most_common(3)],
            "beste_tage": [d for d, _ in days.most_common(3)],
        }
    return out


# ---------------------------------------------------------------- Ordner-Analyse (eigene/Referenzvideos)

def _probe_duration(path: Path) -> float:
    try:
        return float(subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries", "format=duration",
                                     "-of", "csv=p=0", str(path)], capture_output=True, text=True,
                                    stdin=subprocess.DEVNULL, timeout=30).stdout.strip() or 0)
    except ValueError:
        return 0.0


def _scene_cuts_per_min(path: Path, seconds: float = 60.0) -> float | None:
    """Schnitte pro Minute (Szenenwechsel-Erkennung von ffmpeg) in der ersten Minute."""
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-t", f"{seconds}", "-i", str(path), "-an",
                           "-vf", "scale=320:-2,select='gt(scene,0.32)',showinfo", "-f", "null", "-"],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=180, errors="replace")
    cuts = proc.stderr.count("pts_time:")
    dur = min(seconds, _probe_duration(path) or seconds)
    return round(cuts / max(dur / 60, 0.1), 1) if dur else None


def _hook_text(path: Path, log) -> str:
    """Die ersten ~12 Sekunden transkribieren (Hook)."""
    import numpy as np

    config.setup_cuda_dlls()
    from faster_whisper import WhisperModel

    global _whisper
    if "_whisper" not in globals() or _whisper is None:
        try:
            _whisper = WhisperModel("large-v3-turbo", device="cuda", compute_type="float16")
        except Exception:  # keine NVIDIA-Karte
            _whisper = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8")
    raw = subprocess.run([config.ffmpeg_bin(), "-nostdin", "-loglevel", "error", "-t", "12", "-i", str(path),
                          "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True, timeout=60).stdout
    audio = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    if audio.size < 16000:
        return ""
    segs, _ = _whisper.transcribe(audio, language="de", beam_size=1, vad_filter=True)
    return " ".join(s.text.strip() for s in segs)


_whisper = None

VISUAL_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["untertitel_vorhanden", "position", "highlight", "uppercase", "words", "size", "beschreibung"],
    "properties": {
        "untertitel_vorhanden": {"type": "boolean"},
        "position": {"type": "string", "enum": ["oben", "mitte", "unten"]},
        "highlight": {"type": "string", "description": "Hervorhebungsfarbe des aktiven Worts als Hex, z. B. #FFE500"},
        "uppercase": {"type": "boolean"},
        "words": {"type": "integer", "description": "Typische Wörter pro Einblendung (1-6)"},
        "size": {"type": "string", "enum": ["klein", "mittel", "gross"]},
        "beschreibung": {"type": "string", "description": "Kurze Beschreibung des visuellen Stils (Layout, Zooms, Untertitel, Overlays)"},
    },
}


def _visual_style(frames: list[Path], log) -> dict | None:
    """Claude schaut sich Standbilder an (über das Read-Werkzeug von Claude Code)."""
    if not frames:
        return None
    listing = "\n".join(str(f) for f in frames)
    prompt = (
        "Du analysierst den visuellen Stil von Kurzvideos (Shorts/TikTok) anhand von Standbildern. "
        "Lies jede der folgenden Bilddateien mit dem Read-Werkzeug und beschreibe den gemeinsamen Stil: "
        "Gibt es eingebrannte Untertitel? Wo stehen sie (oben/mitte/unten)? Welche Farbe hat das hervorgehobene Wort? "
        "Großbuchstaben? Wie viele Wörter pro Einblendung? Schriftgröße? Dazu Layout, Zooms und Overlays.\n\n"
        f"Bilddateien:\n{listing}\n\nAntworte ausschließlich im vorgegebenen JSON-Format."
    )
    try:
        return llm.ask_claude_code(prompt, VISUAL_SCHEMA, tools="Read", add_dir=str(frames[0].parent), timeout=600)
    except llm.LLMError as exc:
        log(f"  Optische Analyse nicht möglich: {exc}")
        return None


def analyze_folder(style: dict, log) -> dict:
    folder = Path(style["folder"]["path"])
    files = sorted([f for f in folder.rglob("*") if f.suffix.lower() in VIDEO_EXT])
    if not files:
        raise StyleError("Im Ordner wurden keine Videos gefunden.")
    log(f"Ordner: {len(files)} Videos gefunden")
    durations = [d for d in (_probe_duration(f) for f in files[:400]) if d > 0]
    sample = files[:: max(1, len(files) // style["folder"].get("max_videos", 12))][: style["folder"].get("max_videos", 12)]
    work = STYLES_DIR / style["id"] / "frames"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    hooks, cuts, frames = [], [], []
    for i, f in enumerate(sample):
        log(f"  Analysiere {f.name} ({i + 1}/{len(sample)}) …")
        try:
            hooks.append({"datei": f.name, "hook": _hook_text(f, log)})
        except Exception as exc:
            log(f"    Transkript übersprungen: {exc}")
        c = _scene_cuts_per_min(f)
        if c is not None:
            cuts.append(c)
        if len(frames) < 8:
            d = _probe_duration(f)
            for j, at in enumerate((0.25, 0.6)):
                out = work / f"bild_{i:02d}_{j}.jpg"
                subprocess.run([config.ffmpeg_bin(), "-nostdin", "-loglevel", "error", "-y", "-ss", f"{d * at:.1f}",
                                "-i", str(f), "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", str(out)],
                               stdin=subprocess.DEVNULL, timeout=60)
                if out.exists():
                    frames.append(out)
    log("  Optischer Stil: Claude schaut sich Standbilder an …")
    visual = _visual_style(frames[:8], log)
    return {
        "anzahl": len(files),
        "laenge_median_s": int(statistics.median(durations)) if durations else None,
        "schnitte_pro_minute": round(statistics.median(cuts), 1) if cuts else None,
        "hooks": [h for h in hooks if h["hook"]],
        "optik": visual,
    }


# ---------------------------------------------------------------- Stilprofil mit Claude

PROFILE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["zusammenfassung", "titel_regeln", "hook_regeln", "themen", "shorts_laenge", "long_laenge",
                 "beispiel_titel", "beispiel_hooks", "veroeffentlichung", "long_struktur", "aspekt_regeln",
                 "schnitt_parameter"],
    "properties": {
        "zusammenfassung": {"type": "string", "description": "3-5 Sätze: Was diese Inhalte erfolgreich macht"},
        "titel_regeln": {"type": "array", "items": {"type": "string"}, "description": "5-8 konkrete, umsetzbare Regeln für Titel"},
        "hook_regeln": {"type": "array", "items": {"type": "string"}, "description": "4-6 Regeln für die ersten Sekunden"},
        "themen": {"type": "array", "items": {"type": "string"}, "description": "Themen/Formate, die besonders gut laufen"},
        "shorts_laenge": {"type": "object", "additionalProperties": False, "required": ["min", "max"],
                          "properties": {"min": {"type": "integer"}, "max": {"type": "integer"}}},
        "long_laenge": {"type": "object", "additionalProperties": False, "required": ["min", "max"],
                        "properties": {"min": {"type": "integer", "description": "Minuten"}, "max": {"type": "integer", "description": "Minuten"}}},
        "beispiel_titel": {"type": "array", "items": {"type": "string"}, "description": "8 Titel im Stil der erfolgreichsten Videos (nicht kopiert, sondern nach den Mustern formuliert)"},
        "beispiel_hooks": {"type": "array", "items": {"type": "string"}, "description": "5 Beispiel-Hooks (erste Sätze)"},
        "veroeffentlichung": {"type": "string", "description": "Empfehlung zu Wochentagen und Uhrzeiten"},
        "long_struktur": {"type": "string", "description": "Typischer Aufbau erfolgreicher Langvideos (Intro, Kapitel, Spannungsbogen)"},
        "schnitt_parameter": {
            "type": "object", "additionalProperties": False, "required": ["jumpcuts", "zoom_alle", "zoom_staerke", "begruendung"],
            "description": "Konkrete Werte für den automatischen Schnitt, abgeleitet aus Schnitt/Tempo der Quellen",
            "properties": {
                "jumpcuts": {"type": "string", "enum": list(CUT_LEVELS), "description": "Wie konsequent Sprechpausen entfernt werden"},
                "zoom_alle": {"type": "number", "description": "Alle wie viele Sekunden ein Punch-in-Zoom wechselt (0 = keine Zooms, sonst 2-8)"},
                "zoom_staerke": {"type": "integer", "description": "Zoom in Prozent (5-15 üblich)"},
                "begruendung": {"type": "string"},
            },
        },
        "aspekt_regeln": {
            "type": "object", "additionalProperties": False, "required": list(references.ASPECTS),
            "description": "Pro Aspekt 2-5 konkrete, umsetzbare Regeln für Schnitt und Gestaltung; leere Liste, wenn keine Quelle dazu",
            "properties": {k: {"type": "array", "items": {"type": "string"}} for k in references.ASPECTS},
        },
    },
}


def _profile_prompt(style: dict, folder_info: dict | None) -> str:
    parts = [
        "Du bist Analyst für YouTube- und TikTok-Wachstum. Leite aus den folgenden Daten ein Stilprofil ab, "
        "das ein deutschsprachiger Creator nutzen soll, um erfolgreicher zu werden. Konzentriere dich auf übertragbare "
        "Muster (Titelformeln, Hook-Typen, Länge, Themen, Timing) – nicht auf das Kopieren fremder Inhalte. "
        "Vergleiche die erfolgreichsten Videos jeweils mit den übrigen: Was unterscheidet sie?\n"
    ]
    for ch in style["channels"]:
        vids = ch.get("videos", [])
        stats = channel_stats(vids)
        parts.append(f"\n## Vorbild-Kanal: {ch['title']} ({ch['subscribers']:,} Abonnenten)\nKennzahlen: {json.dumps(stats, ensure_ascii=False)}")
        for kind, sel in (("Shorts", lambda v: v["duration"] <= SHORT_MAX_SEC), ("Langvideos", lambda v: v["duration"] > SHORT_MAX_SEC)):
            vs = sorted([v for v in vids if sel(v)], key=lambda v: -v["views"])
            if not vs:
                continue
            top = vs[:25]
            low = vs[-10:] if len(vs) > 35 else []
            parts.append(f"\n### {kind} – erfolgreichste (Aufrufe | Länge s | Titel)")
            parts += [f"- {v['views']:,} | {v['duration']} | {v['title']}" for v in top]
            if low:
                parts.append(f"### {kind} – schwächste")
                parts += [f"- {v['views']:,} | {v['duration']} | {v['title']}" for v in low]
    if folder_info:
        parts.append(f"\n## Eigene/Referenz-Videos aus Ordner\nAnzahl: {folder_info['anzahl']}, Länge Median: "
                     f"{folder_info['laenge_median_s']} s, Schnitte pro Minute: {folder_info['schnitte_pro_minute']}")
        if folder_info.get("optik"):
            parts.append(f"Optik: {json.dumps(folder_info['optik'], ensure_ascii=False)}")
        if folder_info.get("hooks"):
            parts.append("Hooks (erste Sätze):")
            parts += [f"- {h['hook']}" for h in folder_info["hooks"][:15]]
    asp = aspect_sources(style)
    if asp:
        fmt = {"shorts": "Shorts", "long": "Long-Form-Videos", "beide": "Shorts und Long-Form"}.get(style.get("format"), "Shorts")
        parts.append(f"\n## Stil-Baukasten (vom Creator gewählte Referenzen pro Aspekt, Format: {fmt})\n"
                     "Leite daraus pro Aspekt konkrete Regeln ab (aspekt_regeln). Die Notizen des Creators haben Vorrang.")
        parts.append(asp)
    if not style["channels"]:
        parts.append("\nEs gibt keine Kanaldaten. Felder ohne Grundlage (Längen, Veröffentlichung, Beispieltitel) "
                     "vorsichtig aus den Referenzen ableiten oder allgemein halten.")
    parts.append("\nSchreibe alles auf Deutsch. Antworte ausschließlich im vorgegebenen JSON-Format.")
    return "\n".join(parts)


def aspect_sources(style: dict) -> str:
    """Text: pro Aspekt die Notiz des Creators und die passenden Bausteine der gewählten Referenzen."""
    out = []
    for k, label in references.ASPECTS.items():
        a = (style.get("aspekte") or {}).get(k)
        if not a:
            continue
        lines = [f"### {label}"]
        if a.get("notiz"):
            lines.append(f"Vorgabe des Creators: {a['notiz']}")
        for r in references.by_ids(a.get("refs", [])):
            detail = r["bausteine"].get(k) or r.get("gut") or ""
            src = f"{r['titel']}" + (f" ({r['creator']})" if r.get("creator") else "")
            lines.append(f"- Referenz „{src}“: {detail or 'ohne Beschreibung'}")
            notes = [f"„{l['titel'] or l['url']}“: {l['notiz']}" for l in r.get("links", []) if l.get("notiz")][:5]
            if notes:
                lines.append("  Notizen zu einzelnen Videos: " + "; ".join(notes))
        out.append("\n".join(lines))
    return "\n".join(out)


def analyze_async(style_id: str) -> None:
    style = load(style_id)
    if not style["channels"] and not style.get("folder") and not style.get("aspekte"):
        raise StyleError("Bitte zuerst Referenzen im Baukasten, einen Vorbild-Kanal oder einen Ordner hinzufügen.")
    if style_id in _running:
        return
    _running.add(style_id)
    style.update(status="analysiert", stage="Analyse läuft", error=None, log=[])
    save(style)
    threading.Thread(target=_analyze, args=(style_id,), daemon=True).start()


def _analyze(style_id: str) -> None:
    def log(msg: str):
        s = load(style_id)
        s.setdefault("log", []).append(f"[{datetime.now():%H:%M:%S}] {msg}")
        s["stage"] = msg.strip()
        save(s)

    try:
        style = load(style_id)
        folder_info = None
        if style.get("folder"):
            folder_info = analyze_folder(style, log)
        log("Claude leitet das Stilprofil ab …")
        style = load(style_id)
        profile = llm.ask("claude", _profile_prompt(style, folder_info), PROFILE_SCHEMA)
        style = load(style_id)
        style["profile"] = profile
        style["folder_info"] = folder_info
        style["stats"] = {ch["title"]: channel_stats(ch.get("videos", [])) for ch in style["channels"]}
        optik = (folder_info or {}).get("optik")
        if not optik:
            sub_refs = references.by_ids(((style.get("aspekte") or {}).get("untertitel") or {}).get("refs", []))
            imgs = [references.REF_DIR / b for r in sub_refs for b in r["bilder"] if (references.REF_DIR / b).exists()][:8]
            if imgs:
                log("  Untertitel-Stil: Claude schaut sich die Screenshots der Untertitel-Referenzen an …")
                optik = _visual_style(imgs, log)
        if optik and optik.get("untertitel_vorhanden"):
            style["subtitles"] = {
                "position": optik.get("position", "mitte"), "highlight": optik.get("highlight", "#FFE500"),
                "uppercase": bool(optik.get("uppercase")), "words": max(1, min(6, int(optik.get("words") or 3))),
                "size": optik.get("size", "mittel"),
            }
        sp = profile.get("schnitt_parameter")
        if sp and not style.get("schnitt_manuell"):
            style["schnitt"] = clean_cut(sp)
        style.update(status="fertig", stage="Stilprofil fertig", analyzed=datetime.now().isoformat(timespec="seconds"))
        save(style)
    except Exception as exc:
        traceback.print_exc()
        s = load(style_id)
        s.update(status="fehler", stage="Fehlgeschlagen", error=f"{type(exc).__name__}: {exc}")
        save(s)
    finally:
        _running.discard(style_id)


# ---------------------------------------------------------------- Anwendung im Prompt

PLAYBOOKS = {"shorts": "shorts.md", "long": "longform.md"}


def playbook_block(kind: str) -> str:
    """Content-Regeln aus content/playbooks/ (eine Wahrheit für Content-Regeln, auch für die KI)."""
    f = config.PROJECT_ROOT / "content" / "playbooks" / PLAYBOOKS.get(kind, "shorts.md")
    if not f.exists():
        return ""
    text = f.read_text(encoding="utf-8")
    text = re.sub(r"(?s)## Offene Hypothesen.*", "", text).strip()  # unbestätigte Ideen nicht als Regel geben
    return f"\nContent-Playbook des Kanals (verbindliche Regeln):\n{text}\n"


def prompt_block(style: dict | None, kind: str = "shorts") -> str:
    """Abschnitt für die Clip-Auswahl bzw. das Long-Form-Skript: Playbook + Stilprofil + Stil-Baukasten."""
    parts = [playbook_block(kind)]
    if kind == "shorts":
        from . import lernen
        parts.append(lernen.prompt_block())
    if not style or not usable(style):
        return "".join(parts)
    p = style.get("profile") or {}
    lines = [f"\nStil „{style['name']}“ (daran orientieren):"]
    if p.get("zusammenfassung"):
        lines.append(p["zusammenfassung"])
    if p.get("titel_regeln"):
        lines.append("Titelregeln:\n" + "\n".join(f"- {r}" for r in p["titel_regeln"]))
    if p.get("hook_regeln"):
        lines.append("Hook-Regeln:\n" + "\n".join(f"- {r}" for r in p["hook_regeln"]))
    if p.get("beispiel_titel"):
        lines.append("Beispieltitel in diesem Stil: " + " | ".join(p["beispiel_titel"][:6]))
    if kind == "shorts" and p.get("shorts_laenge"):
        lines.append(f"Ideale Short-Länge laut Vorbildern: {p['shorts_laenge']['min']}-{p['shorts_laenge']['max']} Sekunden.")
    if kind == "long":
        if p.get("long_laenge"):
            lines.append(f"Typische Länge erfolgreicher Langvideos: {p['long_laenge']['min']}-{p['long_laenge']['max']} Minuten.")
        if p.get("long_struktur"):
            lines.append(f"Typischer Aufbau: {p['long_struktur']}")
    rules = p.get("aspekt_regeln") or {}
    asp = style.get("aspekte") or {}
    for k, label in references.ASPECTS.items():
        r = rules.get(k) or []
        note = (asp.get(k) or {}).get("notiz")
        if not r and not note and not (asp.get(k) or {}).get("refs"):
            continue
        block = [f"{label}:"]
        if note:
            block.append(f"- Vorgabe: {note}")
        block += [f"- {x}" for x in r]
        if not r:  # noch nicht analysiert: Bausteine der Referenzen direkt mitgeben
            for ref in references.by_ids((asp.get(k) or {}).get("refs", [])):
                if ref["bausteine"].get(k):
                    block.append(f"- wie in „{ref['titel']}“: {ref['bausteine'][k]}")
        lines.append("\n".join(block))
    parts.append("\n".join(lines) + "\n")
    return "".join(parts)


def clip_length(style: dict | None) -> tuple[float, float] | None:
    if not style or not style.get("profile") or not style["profile"].get("shorts_laenge"):
        return None
    lo, hi = style["profile"]["shorts_laenge"]["min"], style["profile"]["shorts_laenge"]["max"]
    lo, hi = max(12, min(lo, 80)), max(20, min(hi, 90))
    return (float(lo), float(hi)) if hi > lo else None
