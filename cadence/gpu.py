"""Whisper auf der NVIDIA-Karte: Karte erkennen, Zusatzdateien (cuBLAS, cuDNN) laden, Modell öffnen.

Der Windows-Installer enthält die Zusatzdateien nicht: über 1 GB, ohne NVIDIA-Karte nutzlos und sonst in jedem Update dabei.
Cadence bietet sie an, wenn es eine Karte findet. Sie liegen neben data/ und überstehen Updates. Die Entwicklerversion hat sie
aus requirements.txt.
"""
from __future__ import annotations

import ctypes
import hashlib
import os
import shutil
import site
import sys
import threading
import zipfile
from functools import lru_cache
from pathlib import Path

import requests

# Feste Fassungen von PyPI (Adresse, SHA-256, Größe); müssen zu ctranslate2 passen (CUDA 12, cuDNN 9)
_PYPI = "https://files.pythonhosted.org/packages/"
WHEELS = [
    (_PYPI + "70/61/7d7b3c70186fb651d0fbd35b01dbfc8e755f69fd58f817f3d0f642df20c3/nvidia_cublas_cu12-12.8.4.1-py3-none-win_amd64.whl",
     "47e9b82132fa8d2b4944e708049229601448aaad7e6f296f630f2d1a32de35af", 567544208),
    (_PYPI + "a7/a5/48f07449fc9c6cc146dcafe6149fa5d69630137d2ec5b7d9e09f255fadd7/nvidia_cudnn_cu12-9.19.0.56-py3-none-win_amd64.whl",
     "cec70596b9ce878fab83810c3f5a2e606d35f510e5fee579759e4cbc68a23750", 644003014),
]
VERSION = "cublas12.8.4.1-cudnn9.19.0.56"     # eigener Ordner je Fassung
UNUSED = ("nvblas64_12.dll", "nvrtc64_120_0.alt.dll")
NEEDED = ("cublas64_12.dll", "cublasLt64_12.dll", "cudnn64_9.dll")
SIZE = sum(w[2] for w in WHEELS)
SPACE = 4_000_000_000                         # Download und ausgepackte Dateien liegen kurz nebeneinander

_home = os.environ.get("CADENCE_UPDATE_DIR")  # setzt nur das Startprogramm der installierten Version
BASE = Path(_home).parent / "nvidia" if _home else None
_lock = threading.Lock()
_load: dict = {"status": None, "progress": 0.0, "error": None}


class GpuError(RuntimeError):
    pass


# ---------------------------------------------------------------- Karte und Dateien

@lru_cache
def card() -> str | None:
    """Name der NVIDIA-Karte, None ohne Karte oder ohne Treiber."""
    try:
        cuda = ctypes.WinDLL("nvcuda.dll") if sys.platform == "win32" else ctypes.CDLL("libcuda.so.1")
        count, dev, name = ctypes.c_int(), ctypes.c_int(), ctypes.create_string_buffer(100)
        if cuda.cuInit(0) or cuda.cuDeviceGetCount(ctypes.byref(count)) or not count.value:
            return None
        if cuda.cuDeviceGet(ctypes.byref(dev), 0) or cuda.cuDeviceGetName(name, len(name), dev):
            return None
        return name.value.decode(errors="replace")
    except (OSError, AttributeError):
        return None


def _bin_dirs() -> list[Path]:
    roots = [Path(p) for p in [*site.getsitepackages(), site.getusersitepackages()]]
    if BASE:
        roots.append(BASE / VERSION)
    return [d for r in roots for d in sorted((r / "nvidia").glob("*/bin")) if d.is_dir()]


def libs_ready() -> bool:
    """Sind cuBLAS und cuDNN da? Whisper selbst merkt es erst mitten in der Transkription und bricht dann ab."""
    if sys.platform != "win32":
        return _preload_linux()
    dirs = [*_bin_dirs(), *(Path(p) for p in os.environ.get("PATH", "").split(os.pathsep) if p)]
    return all(any((d / name).is_file() for d in dirs) for name in NEEDED)


@lru_cache
def _preload_linux() -> bool:
    """cuBLAS/cuDNN vorab laden, ctranslate2 findet sie dann über ihren Namen im Prozess."""
    for root in site.getsitepackages():
        for pattern in ("cublas/lib/libcublasLt.so.12", "cublas/lib/libcublas.so.12", "cudnn/lib/libcudnn.so.9", "cudnn/lib/libcudnn_*.so.9"):
            for lib in sorted((Path(root) / "nvidia").glob(pattern)):
                try:
                    ctypes.CDLL(str(lib), mode=ctypes.RTLD_GLOBAL)
                except OSError:
                    pass
    try:
        for name in ("libcublas.so.12", "libcudnn.so.9"):   # aus den Paketen oder vom System
            ctypes.CDLL(name)
        return True
    except OSError:
        return False


def _add_dll_dirs() -> None:
    path = os.environ.get("PATH", "").split(os.pathsep)
    for d in _bin_dirs():
        if str(d) not in path:
            os.add_dll_directory(str(d))
            path.insert(0, str(d))
    os.environ["PATH"] = os.pathsep.join(path)


def _cached(model_name: str) -> bool:
    """Liegt das Whisper-Modell schon auf dem PC? Im Zweifel ja, es geht nur um einen Hinweis."""
    try:
        from faster_whisper.utils import _MODELS
        from huggingface_hub import try_to_load_from_cache

        return Path(model_name).exists() or isinstance(try_to_load_from_cache(_MODELS.get(model_name, model_name), "model.bin"), str)
    except Exception:
        return True


def whisper(model_name: str, log=lambda *_: None):
    """Whisper-Modell öffnen: auf der Karte, sonst auf dem Prozessor. Gibt (Modell, "cuda" oder "cpu") zurück."""
    use = libs_ready()
    if use and sys.platform == "win32":
        _add_dll_dirs()
    from faster_whisper import WhisperModel  # erst importieren, wenn die Bibliotheken auffindbar sind

    if not _cached(model_name):
        log("Dieses Modell der Spracherkennung wird jetzt einmalig aus dem Internet geladen, das kann ein paar Minuten dauern …")

    if use:
        try:
            return WhisperModel(model_name, device="cuda", compute_type="float16"), "cuda"
        except Exception as exc:  # z. B. keine NVIDIA-Karte
            log(f"GPU nicht nutzbar ({exc}); weiche auf CPU aus – das ist deutlich langsamer.")
    elif card():
        log("Für die NVIDIA-Karte fehlen noch Zusatzdateien (Einstellungen → Grafikkarte). Bis dahin rechnet der Prozessor, das ist deutlich langsamer.")
    else:
        log("Keine NVIDIA-Karte gefunden, der Prozessor transkribiert. Das dauert länger.")
    return WhisperModel(model_name, device="cpu", compute_type="int8"), "cpu"


# ---------------------------------------------------------------- Zusatzdateien laden

def cleanup() -> None:
    """Reste abgebrochener Downloads und Dateien älterer Fassungen wegräumen."""
    if BASE and BASE.is_dir():
        for p in BASE.iterdir():
            if p.name != VERSION:
                shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)


def loading() -> bool:
    return _load["status"] == "läuft"


def download() -> None:
    if not BASE:
        raise GpuError("Bei der Entwicklerversion kommen die Dateien über requirements.txt.")
    if not card():
        raise GpuError("Cadence findet keine NVIDIA-Karte. Ist eine eingebaut, installiere zuerst den aktuellen NVIDIA-Treiber.")
    with _lock:
        if loading() or libs_ready():
            return
        BASE.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(BASE).free < SPACE:
            raise GpuError(f"Zu wenig Speicherplatz: Es sollten etwa {SPACE / 1e9:.0f} GB frei sein.")
        _load.update(status="läuft", progress=0.0, error=None)
    threading.Thread(target=_download, name="cadence-nvidia", daemon=True).start()


def _download() -> None:
    tmp, part = BASE / "neu", BASE / "paket.part"
    try:
        shutil.rmtree(tmp, ignore_errors=True)
        done = 0
        for url, sha, _ in WHEELS:
            digest = hashlib.sha256()
            with requests.get(url, headers={"User-Agent": "Cadence"}, stream=True, timeout=60) as r, open(part, "wb") as f:
                r.raise_for_status()
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
                    digest.update(chunk)
                    done += len(chunk)
                    _load["progress"] = min(0.99, done / SIZE)
            if digest.hexdigest() != sha:
                raise GpuError("Der Download ist beschädigt und wurde verworfen. Bitte noch einmal laden.")
            with zipfile.ZipFile(part) as z:
                for name in z.namelist():
                    if name.startswith("nvidia/") and "/bin/" in name and name.endswith(".dll") and Path(name).name not in UNUSED:
                        z.extract(name, tmp)
        shutil.rmtree(BASE / VERSION, ignore_errors=True)
        tmp.replace(BASE / VERSION)     # erst jetzt sichtbar, nie halb fertig
        _load.update(status="fertig", progress=1.0)
    except Exception as e:
        text = str(e) if isinstance(e, GpuError) else "Der Download wurde unterbrochen. Bitte noch einmal versuchen."
        if isinstance(e, OSError) and getattr(e, "errno", None) == 28:
            text = "Der Speicherplatz reicht nicht."
        _load.update(status="fehler", error=text)
    finally:
        part.unlink(missing_ok=True)
        shutil.rmtree(tmp, ignore_errors=True)


def status() -> dict:
    ready = libs_ready()
    return {"card": card(), "ready": ready, "offer": bool(BASE and card() and not ready), "size": SIZE, "download": dict(_load)}
