"""Pfade, Werkzeuge und Standardwerte von Cadence."""
from __future__ import annotations

import os
import shutil
import site
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# Test-Server (python -m cadence web --test): läuft neben dem echten Cadence auf denselben Daten.
# Er startet keinen Planer (sonst könnten zwei Server denselben Post hochladen) und markiert beim Start keine
# laufenden Jobs/Projekte als „unterbrochen“ (die gehören dem echten Server).
TEST_SERVER = os.environ.get("CADENCE_TESTSERVER") == "1"

DATA_DIR = Path(os.environ.get("CF_DATA_DIR", PROJECT_ROOT / "data"))
JOBS_DIR = Path(os.environ.get("CF_JOBS_DIR", DATA_DIR / "jobs"))
# Referenzen (in der App bearbeitbar). Installierte Version: außerhalb des Programmordners, sonst gingen sie beim Update verloren.
REF_DIR = Path(os.environ.get("CF_CONTENT_DIR", PROJECT_ROOT / "content")) / "references"

# Zielformat für Shorts
OUT_W, OUT_H = 1080, 1920

# Standardwerte (später im Dashboard änderbar)
DEFAULT_WHISPER_MODEL = os.environ.get("CF_WHISPER_MODEL", "large-v3-turbo")
DEFAULT_LANGUAGE = "de"
DEFAULT_CLIP_COUNT = 8
MIN_CLIP_SEC, MAX_CLIP_SEC = 20.0, 75.0


def _first_existing(candidates: list[Path]) -> str | None:
    for c in candidates:
        if c and Path(c).is_file():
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


def codex_bin() -> str:
    """Findet Codex (OpenAI), das mit dem ChatGPT-Abo läuft."""
    found = os.environ.get("CF_CODEX") or _first_existing([
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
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


@lru_cache
def _preload_cuda_libs() -> None:
    """Linux: cuBLAS/cuDNN (CUDA 12) vorab laden, ctranslate2 findet sie dann über ihren Namen im Prozess."""
    import ctypes

    for root in site.getsitepackages():
        for pattern in ("cublas/lib/libcublasLt.so.12", "cublas/lib/libcublas.so.12", "cudnn/lib/libcudnn.so.9", "cudnn/lib/libcudnn_*.so.9"):
            for lib in sorted((Path(root) / "nvidia").glob(pattern)):
                try:
                    ctypes.CDLL(str(lib), mode=ctypes.RTLD_GLOBAL)
                except OSError:
                    pass  # fehlt eine Bibliothek, meldet sich ctranslate2 selbst


def setup_cuda_dlls() -> None:
    """Macht die CUDA-Bibliotheken aus den nvidia-*-pip-Paketen für ctranslate2 auffindbar."""
    if sys.platform != "win32":
        _preload_cuda_libs()
        return
    roots = [Path(p) for p in site.getsitepackages()] + [Path(site.getusersitepackages())]
    for root in roots:
        nv = root / "nvidia"
        if not nv.is_dir():
            continue
        for bin_dir in nv.glob("*/bin"):
            os.add_dll_directory(str(bin_dir))
            os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")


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
