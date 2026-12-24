"""Stimmen für die KI-Sprachausgabe, inklusive Stimmklon aus einer kurzen Sprachprobe.

Sprachausgabe und Klone laufen über ElevenLabs. Ein Klon braucht saubere Sprache ohne Musik (ideal 1–2 Minuten). Erlaubt nur für die eigene Stimme
oder mit ausdrücklicher Einwilligung der Person – das wird beim Anlegen bestätigt und gespeichert.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path

from . import accounts, config, elevenlabs

VOICES_DIR = config.DATA_DIR / "voices"


class VoiceError(RuntimeError):
    pass


def list_voices() -> list[dict]:
    if not VOICES_DIR.exists():
        return []
    out = []
    for d in VOICES_DIR.iterdir():
        meta = d / "voice.json"
        if meta.exists():
            out.append(json.loads(meta.read_text(encoding="utf-8")))
    return sorted(out, key=lambda v: v.get("created", ""), reverse=True)


def get(voice_id: str) -> dict:
    d = (VOICES_DIR / voice_id).resolve()
    if d.parent != VOICES_DIR.resolve() or not (d / "voice.json").exists():
        raise VoiceError("Stimme nicht gefunden")
    return json.loads((d / "voice.json").read_text(encoding="utf-8"))


def create(name: str, source: str, start: float = 0.0, duration: float = 60.0, consent: bool = False,
           track=None) -> dict:
    if not consent:
        raise VoiceError("Bitte bestätigen, dass es deine eigene Stimme ist oder die Person eingewilligt hat.")
    src = Path(source)
    if not src.is_file():
        raise VoiceError("Datei für die Sprachprobe nicht gefunden.")
    duration = max(6.0, min(float(duration), 180.0))
    vid = uuid.uuid4().hex[:10]
    d = VOICES_DIR / vid
    d.mkdir(parents=True)
    from .audio_tracks import input_audio_args

    ref = d / "reference.wav"
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                           "-ss", f"{start:.2f}", "-t", f"{duration:.2f}", "-i", str(src), *input_audio_args(src, track),
                           "-vn", "-ac", "1", "-ar", "44100", str(ref)],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120)
    if proc.returncode != 0 or not ref.exists() or ref.stat().st_size < 44100 * 2 * 3:
        shutil.rmtree(d, ignore_errors=True)
        raise VoiceError(f"Sprachprobe konnte nicht erstellt werden: {proc.stderr[-300:]}")
    meta = {"id": vid, "name": (name or "Meine Stimme").strip(), "source": str(src), "start": start,
            "duration": duration, "consent": True, "consent_at": datetime.now().isoformat(timespec="seconds"),
            "created": datetime.now().isoformat(timespec="seconds"), "provider": "elevenlabs"}
    try:
        meta["remote_id"] = elevenlabs.clone(meta["name"], ref)
    except elevenlabs.ElevenLabsError as exc:
        shutil.rmtree(d, ignore_errors=True)
        raise VoiceError(str(exc))
    accounts.write_json(d / "voice.json", meta)
    return meta


def delete(voice_id: str) -> None:
    v = get(voice_id)
    if v.get("remote_id") and elevenlabs.has_key():
        elevenlabs.delete_voice(v["remote_id"])  # Klon auch im ElevenLabs-Konto entfernen
    shutil.rmtree(VOICES_DIR / voice_id, ignore_errors=True)


def resolve(spec: str | None) -> str:
    """Stimmangabe aus einem Projekt → ElevenLabs-voice_id.

    "<lokale ID>" → eigener ElevenLabs-Klon
    "el:<id>"     → Stimme aus dem ElevenLabs-Konto
    """
    if not spec:
        raise VoiceError("Bitte zuerst eine ElevenLabs-Stimme auswählen.")
    if spec.startswith("el:"):
        return spec[3:]
    v = get(spec)
    if not v.get("remote_id"):
        raise VoiceError(f"Die Stimme „{v.get('name')}“ war ein lokaler Klon und wird nicht mehr unterstützt. "
                         "Bitte bei ElevenLabs neu klonen oder eine andere Stimme wählen.")
    return v["remote_id"]


def preview(spec: str | None, text: str) -> Path:
    """Hörprobe einer Stimme (wird zwischengespeichert)."""
    import hashlib

    text = (text or "").strip()[:400] or "Hallo! So klingt diese Stimme in einem fertigen Video."
    resolve(spec)  # ungültige Auswahl gleich melden
    settings = accounts.load_settings()
    key = hashlib.sha1(json.dumps([spec, text, settings["elevenlabs"]], ensure_ascii=False).encode()).hexdigest()[:16]
    out = VOICES_DIR / "_hoerproben" / f"{key}.wav"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        synthesize([{"id": "probe", "text": text, "out": str(out)}], spec, out.parent / key, log=lambda m: None)
    return out


def synthesize(items: list[dict], voice_spec: str | None, work_dir: Path, log=print, progress=None) -> None:
    """items: [{"id", "text", "out"}]. Erzeugt WAV-Dateien über ElevenLabs."""
    vid = resolve(voice_spec)
    work_dir.mkdir(parents=True, exist_ok=True)
    try:
        el = dict(accounts.load_settings()["elevenlabs"])
        if not el.get("model"):
            models = elevenlabs.models()
            el["model"] = models[0]["id"] if models else "eleven_multilingual_v2"
        elevenlabs.synthesize(items, vid, el, log=log, progress=progress)
    except elevenlabs.ElevenLabsError as exc:
        raise VoiceError(str(exc))
