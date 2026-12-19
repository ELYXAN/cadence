"""Transkription mit faster-whisper (GPU) inklusive Zeitstempel pro Wort."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from . import config


def transcribe(video: Path, out_json: Path, model_name: str = config.DEFAULT_WHISPER_MODEL,
               language: str = config.DEFAULT_LANGUAGE, log=print, progress=None, track=None) -> dict:
    """Transkribiert `video` und speichert das Ergebnis. Vorhandenes Ergebnis wird wiederverwendet."""
    if out_json.exists():
        log(f"Transkript vorhanden: {out_json.name}")
        return json.loads(out_json.read_text(encoding="utf-8"))

    config.setup_cuda_dlls()
    from faster_whisper import WhisperModel  # erst nach DLL-Setup importieren

    try:
        model = WhisperModel(model_name, device="cuda", compute_type="float16")
        device = "cuda"
    except Exception as exc:  # z. B. keine GPU / CUDA-Problem
        log(f"GPU nicht nutzbar ({exc}); weiche auf CPU aus – das ist deutlich langsamer.")
        model = WhisperModel(model_name, device="cpu", compute_type="int8")
        device = "cpu"

    log(f"Transkribiere mit {model_name} auf {device} …")
    segments, info = model.transcribe(
        load_audio(video, track=track), language=language, word_timestamps=True,
        vad_filter=True, vad_parameters={"min_silence_duration_ms": 500},
        beam_size=5, condition_on_previous_text=False,
    )

    result = {"language": info.language, "duration": info.duration, "segments": []}
    for seg in segments:
        words = [{"start": round(w.start, 3), "end": round(w.end, 3), "word": w.word.strip()}
                 for w in (seg.words or []) if w.word.strip()]
        result["segments"].append({
            "start": round(seg.start, 3), "end": round(seg.end, 3),
            "text": seg.text.strip(), "words": words,
        })
        if progress:
            progress(min(seg.end / max(info.duration, 1e-6), 1.0))
        else:
            print(f"  {seg.end / 60:6.1f} / {info.duration / 60:.1f} min", end="\r")
    if not progress:
        print()

    out_json.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"{len(result['segments'])} Segmente transkribiert.")
    return result


def load_audio(video: Path, sr: int = 16000, track=None):
    """Ton per ffmpeg als 16-kHz-Mono-float32 laden (unabhängig von PyAV-Versionen)."""
    import numpy as np

    from .audio_tracks import input_audio_args

    cmd = [config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-i", str(video),
           *input_audio_args(video, track), "-vn", "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


def all_words(transcript: dict) -> list[dict]:
    return [w for s in transcript["segments"] for w in s["words"]]


_qc_model = None


def quick_text(audio, sr: int = 16000) -> tuple[str, list[dict]]:
    """Kurzes Audio (numpy, mono) transkribieren – für die Selbstkontrolle der KI-Stimme.

    Liefert (Text, Wörter mit Zeiten). Das Modell bleibt geladen.
    """
    import numpy as np

    global _qc_model
    if _qc_model is None:
        config.setup_cuda_dlls()
        from faster_whisper import WhisperModel
        try:
            _qc_model = WhisperModel(config.DEFAULT_WHISPER_MODEL, device="cuda", compute_type="float16")
        except Exception:
            _qc_model = WhisperModel(config.DEFAULT_WHISPER_MODEL, device="cpu", compute_type="int8")
    if sr != 16000:
        idx = np.linspace(0, len(audio) - 1, int(len(audio) * 16000 / sr)).astype(np.int64)
        audio = audio[idx]
    segs, _ = _qc_model.transcribe(audio.astype(np.float32), language="de", beam_size=5, word_timestamps=True,
                                   condition_on_previous_text=False, vad_filter=False)
    segs = list(segs)
    words = [{"start": w.start, "end": w.end, "word": w.word.strip()} for s in segs for w in (s.words or [])]
    return " ".join(s.text.strip() for s in segs), words
