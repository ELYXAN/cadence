"""Pfade, Werkzeuge und Standardwerte von Cadence."""
from __future__ import annotations

import json
import os
import re
import shutil
import string
import subprocess
from functools import lru_cache
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# Test-Server (python -m cadence web --test): läuft neben dem echten Cadence auf denselben Daten.
# Er startet keinen Planer (sonst könnten zwei Server denselben Post hochladen) und markiert beim Start keine
# laufenden Jobs/Projekte als „unterbrochen“ (die gehören dem echten Server).
TEST_SERVER = os.environ.get("CADENCE_TESTSERVER") == "1"

# Fester Basisordner: Zugangsdaten, Einstellungen und der Verweis auf den gewählten Speicherort (speicher.py)
BASE_DIR = Path(os.environ.get("CF_DATA_DIR", PROJECT_ROOT / "data"))
POINTER = BASE_DIR / "speicherort.json"
MARKER = "cadence-speicher.json"


def data_dir() -> Path:
    """Datenordner laut Verweis. Hat die externe Festplatte einen neuen Laufwerksbuchstaben, wird sie an der Kennung wiedererkannt."""
    try:
        ort = json.loads(POINTER.read_text(encoding="utf-8"))
        p = Path(ort["pfad"])
    except (OSError, ValueError, KeyError, TypeError):   # meist: kein Verweis, also Standardordner
        return BASE_DIR
    if os.name == "nt" and p.drive and not (p / MARKER).is_file():
        for d in string.ascii_uppercase:
            other = Path(f"{d}:\\", *p.parts[1:])
            try:
                if json.loads((other / MARKER).read_text(encoding="utf-8"))["id"] == ort["id"]:
                    return other
            except (OSError, ValueError, KeyError):
                continue
    return p


DATA_DIR = data_dir()
OWN_HF_CACHE = "HF_HUB_CACHE" not in os.environ and (DATA_DIR != BASE_DIR or (DATA_DIR / "modelle").is_dir())
if OWN_HF_CACHE:
    os.environ["HF_HUB_CACHE"] = str(DATA_DIR / "modelle")   # die Modelle der Spracherkennung ziehen mit um
JOBS_DIR = Path(os.environ.get("CF_JOBS_DIR", DATA_DIR / "jobs"))
# Referenzen (in der App bearbeitbar). Installierte Version: außerhalb des Programmordners, sonst gingen sie beim Update verloren.
REF_DIR = Path(os.environ.get("CF_CONTENT_DIR", PROJECT_ROOT / "content")) / "references"

# Zielformat für Shorts
OUT_W, OUT_H = 1080, 1920

# Standardwerte (später im Dashboard änderbar)
DEFAULT_WHISPER_MODEL = os.environ.get("CF_WHISPER_MODEL", "large-v3-turbo")
DEFAULT_LANGUAGE = "de"
DEFAULT_MIN_SCORE = 70     # nur Clips ab dieser KI-Wertung vorschlagen (Skala: highlights.SCALE)
MIN_CLIP_SEC, MAX_CLIP_SEC = 20.0, 75.0


def _first_existing(candidates: list[Path]) -> str | None:
    for c in candidates:
        if c and os.path.isfile(c):   # anders als Path.is_file nie ein Fehler, auch nicht bei gesperrten Verknüpfungen
            return str(c)
    return None


@lru_cache
def ffmpeg_bin(name: str = "ffmpeg") -> str:
    """Findet ffmpeg/ffprobe: Umgebungsvariable, PATH oder winget-Installation."""
    env = os.environ.get(f"CF_{name.upper()}")
    if env:
        return env
    found = shutil.which(name)
    if found:
        return found
    winget = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet"
    hits = sorted(winget.glob(f"**/bin/{name}.exe")) if winget.exists() else []
    if hits:
        return str(hits[-1])
    raise FileNotFoundError(f"{name} nicht gefunden. Installieren oder CF_{name.upper()} setzen.")


@lru_cache
def claude_bin() -> str:
    """Findet die native claude.exe (Claude Code CLI)."""
    env = os.environ.get("CF_CLAUDE")
    if env:
        return env
    appdata = Path(os.environ.get("APPDATA", ""))
    native = _first_existing([
        appdata / "npm" / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe",
        Path.home() / ".local" / "bin" / "claude.exe",
    ])
    if native:
        return native
    found = shutil.which("claude")
    if found:
        return found
    raise FileNotFoundError("Claude ist auf diesem PC nicht eingerichtet. Das geht unter „Einstellungen → KI“.")


def _codex_releases() -> list[Path]:
    """Codex im echten Ordner von OpenAIs Installer, neueste Version zuerst. Der übliche Pfad unter Programs besteht nur aus Verknüpfungen, und denen
    folgt Windows nicht, wenn Cadence vom Installer aus gestartet wurde (Redirection Guard, vererbt sich auf alle Unterprozesse)."""
    root = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "packages" / "standalone" / "releases"
    try:
        dirs = [d for d in root.iterdir() if d.name[:1].isdigit()]
    except OSError:
        return []
    dirs.sort(key=lambda d: [int(x) for x in re.findall(r"\d+", d.name.split("-")[0])], reverse=True)
    return [d / "bin" / "codex.exe" for d in dirs]


def codex_bin() -> str:
    """Findet Codex (OpenAI), das mit dem ChatGPT-Abo läuft."""
    found = os.environ.get("CF_CODEX") or _first_existing([
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
        *_codex_releases(),
        Path.home() / ".local" / "bin" / "codex",
    ]) or shutil.which("codex")
    if found:
        return found
    raise FileNotFoundError("ChatGPT ist auf diesem PC nicht eingerichtet. Das geht unter „Einstellungen → KI“.")


@lru_cache
def video_encoder() -> list[str]:
    """NVENC auf der GPU, sonst libx264. Probe-Kodierung, denn ffmpeg listet NVENC auch auf PCs ohne NVIDIA-Karte auf."""
    try:
        ok = subprocess.run([ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "color=s=256x256:d=0.2",
                             "-c:v", "h264_nvenc", "-f", "null", "-"], capture_output=True, stdin=subprocess.DEVNULL, timeout=30).returncode == 0
    except Exception:
        ok = False
    if ok:
        return ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "21", "-b:v", "0"]
    return ["-c:v", "libx264", "-preset", "medium", "-crf", "20"]


def relocate(path: str | os.PathLike) -> Path:
    """Pfad zu einer Datei in data/ – auch wenn der Projektordner inzwischen umbenannt/verschoben wurde.

    Ältere Jobs speichern absolute Pfade (z. B. …/Projekte/contentfabrik/data/uploads/x.mp4). Fehlt die Datei
    dort, wird derselbe Rest unterhalb des aktuellen DATA_DIR gesucht."""
    p = Path(path)
    if p.exists():
        return p
    parts = [x.lower() for x in p.parts]
    if "data" in parts:
        i = len(parts) - 1 - parts[::-1].index("data")
        alt = DATA_DIR.joinpath(*p.parts[i + 1:])
        if alt.exists():
            return alt
    return p
