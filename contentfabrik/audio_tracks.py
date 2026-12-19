"""Mehrere Tonspuren (z. B. OBS: Spur 1 = Mischung, Spur 2 = Mikrofon, Spur 3 = Spiel).

- Analyse (Whisper, Lautstärke, Lachen) läuft am besten auf der reinen Mikrofonspur: keine Spielmusik,
  keine Effekte, keine Fehlalarme.
- Ins fertige Video kommt die Mischung: eine vorhandene Mischspur oder, falls es keine gibt,
  alle Spuren zusammengemischt ("mix").

Spurnummern zählen ab 0 unter den Tonspuren (ffmpeg: 0:a:N). OBS „Spur 1“ ist also 0.
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import numpy as np

from . import config

MIX = "mix"  # alle Spuren zusammenmischen
_MIC_NAMES = re.compile(r"mic|mikro|voice|stimme|commentary|kommentar|cam|webcam|vocals", re.I)
_GAME_NAMES = re.compile(r"game|spiel|desktop|music|musik|system|discord|alert", re.I)
_MIX_NAMES = re.compile(r"mix|master|stream|all|gesamt|alles", re.I)

SR = 16000


def probe(video: str | Path) -> list[dict]:
    out = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-select_streams", "a",
                          "-show_entries", "stream=index,codec_name,channels:stream_tags=title,name,handler_name,language",
                          "-of", "json", str(video)],
                         capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60).stdout
    streams = json.loads(out or "{}").get("streams", [])
    tracks = []
    for i, s in enumerate(streams):
        tags = s.get("tags", {}) or {}
        title = tags.get("title") or tags.get("name") or ""  # MKV: title, MP4: name
        handler = tags.get("handler_name") or ""
        if "handler" in handler.lower() or handler.lower() in ("core media audio",):
            handler = ""  # Standardnamen sagen nichts
        tracks.append({"track": i, "title": title or handler, "codec": s.get("codec_name"),
                       "channels": s.get("channels")})
    return tracks


def input_audio_args(video: str | Path, track) -> list[str]:
    """Argumente, um aus `video` genau den gewünschten Ton zu lesen (für Audio-only-Aufrufe)."""
    if track is None or track == "":
        return []
    if track == MIX:
        n = len(probe(video))
        if n <= 1:
            return []
        inputs = "".join(f"[0:a:{i}]" for i in range(n))
        return ["-filter_complex", f"{inputs}amix=inputs={n}:normalize=0:dropout_transition=0[aout]", "-map", "[aout]"]
    return ["-map", f"0:a:{int(track)}"]


def _excerpt(video: str | Path, track: int, start: float, dur: float) -> np.ndarray:
    raw = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error",
                          "-ss", f"{start:.2f}", "-t", f"{dur:.2f}", "-i", str(video),
                          "-map", f"0:a:{track}", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                         capture_output=True, stdin=subprocess.DEVNULL, timeout=120).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


def _envelope(x: np.ndarray, frame: int = SR // 20) -> np.ndarray:
    n = len(x) // frame
    return np.sqrt(np.mean(x[: n * frame].reshape(n, frame) ** 2, axis=1) + 1e-12) if n else np.zeros(0)


def _speech_music(samples: list[np.ndarray]) -> tuple[float, float] | None:
    """Mittlere Sprach- und Musikwahrscheinlichkeit laut Audio-Modell (falls installiert)."""
    from . import audio_events

    if not audio_events.available():
        return None
    import torch
    from transformers import ASTFeatureExtractor, ASTForAudioClassification

    ext = ASTFeatureExtractor.from_pretrained(audio_events.MODEL_ID)
    model = ASTForAudioClassification.from_pretrained(audio_events.MODEL_ID)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = model.to(device).eval()
    lab = {v: k for k, v in model.config.id2label.items()}
    with torch.inference_mode():
        p = torch.sigmoid(model(ext(samples, sampling_rate=SR, return_tensors="pt")["input_values"].to(device)).logits).cpu().numpy()
    del model
    return float(p[:, lab["Speech"]].mean()), float(p[:, lab["Music"]].mean())


def suggest(video: str | Path, tracks: list[dict] | None = None, duration: float | None = None) -> dict:
    """Schlägt Analyse- (Mikrofon) und Video-Spur vor. Liefert auch eine Begründung."""
    tracks = tracks if tracks is not None else probe(video)
    if len(tracks) <= 1:
        return {"analysis": None, "render": None, "reason": "Nur eine Tonspur."}

    # 1) Namen
    named_mic = [t["track"] for t in tracks if _MIC_NAMES.search(t["title"] or "")]
    named_mix = [t["track"] for t in tracks if _MIX_NAMES.search(t["title"] or "")]
    if named_mic:
        render = named_mix[0] if named_mix else MIX
        return {"analysis": named_mic[0], "render": render, "reason": f"Anhand der Spurnamen erkannt."}

    # 2) Messen: Ausschnitte über das Video verteilt
    dur = duration or 600.0
    points = [dur * f for f in (0.1, 0.25, 0.4, 0.55, 0.7, 0.85)]
    clips = {t["track"]: [_excerpt(video, t["track"], p, 4.0) for p in points] for t in tracks}
    env = {k: np.concatenate([_envelope(c) for c in v]) for k, v in clips.items()}
    n = min(len(e) for e in env.values())
    if n < 20:
        return {"analysis": None, "render": None, "reason": "Spuren zu kurz zum Auswerten."}
    env = {k: e[:n] for k, e in env.items()}
    silent = {k: float(np.max(e)) < 1e-3 for k, e in env.items()}

    # Mischspur: hängt mit allen anderen (nicht stummen) Spuren zusammen
    keys = [k for k in env if not silent[k]]
    corr = {k: np.mean([np.corrcoef(env[k], env[j])[0, 1] for j in keys if j != k] or [0]) for k in keys}
    mix_track = max(corr, key=corr.get) if len(keys) >= 3 else None

    # Mikrofon: viel Sprache, wenig Musik (Audio-Modell); sonst: viel Stille zwischen Sätzen
    candidates = [k for k in keys if k != mix_track] or keys
    scores = {}
    for k in candidates:
        sm = _speech_music([c for c in clips[k] if c.size])
        if sm:
            scores[k] = sm[0] - sm[1]
        else:
            e = env[k]
            scores[k] = float(np.mean(e < 0.1 * np.median(e[e > 0]) if np.any(e > 0) else 0))
    mic = max(scores, key=scores.get) if scores else None
    if mic is None:
        return {"analysis": None, "render": None, "reason": "Keine eindeutige Mikrofonspur gefunden."}
    if mix_track is None and len(keys) == 2:
        # Zwei Spuren: Hängt die andere stark mit dem Mikrofon zusammen, ist sie die Mischung
        other = next(k for k in keys if k != mic)
        if np.corrcoef(env[mic], env[other])[0, 1] > 0.5:
            mix_track = other
    render = mix_track if mix_track is not None else MIX
    reason = (f"Spur {mic + 1} klingt am meisten nach Sprache"
              + (f", Spur {mix_track + 1} ist die Mischung." if mix_track is not None else "; für das Video werden alle Spuren gemischt."))
    return {"analysis": mic, "render": render, "reason": reason,
            "scores": {str(k): round(v, 3) for k, v in scores.items()}}
