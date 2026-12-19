"""Stimmen für die KI-Sprachausgabe, inklusive Stimmklon aus einer kurzen Sprachprobe.

Ein Stimmklon braucht 10–30 Sekunden saubere Sprache (ohne Musik). Erlaubt nur für die eigene Stimme
oder mit ausdrücklicher Einwilligung der Person – das wird beim Anlegen bestätigt und gespeichert.
Chatterbox versieht erzeugte Audios mit einem unhörbaren Wasserzeichen (Resemble Perth).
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
TTS_PYTHON = config.PROJECT_ROOT / ".venv-tts" / "Scripts" / "python.exe"
WORKER = Path(__file__).with_name("tts_worker.py")


class VoiceError(RuntimeError):
    pass


def available() -> bool:
    return TTS_PYTHON.exists()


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


def create(name: str, source: str, start: float = 0.0, duration: float = 20.0, consent: bool = False,
           track=None, provider: str = "chatterbox") -> dict:
    if not consent:
        raise VoiceError("Bitte bestätigen, dass es deine eigene Stimme ist oder die Person eingewilligt hat.")
    src = Path(source)
    if not src.is_file():
        raise VoiceError("Datei für die Sprachprobe nicht gefunden.")
    if provider not in ("chatterbox", "elevenlabs"):
        raise VoiceError("Unbekannter Anbieter")
    # ElevenLabs profitiert von längeren Proben (ideal 1–2 Minuten), Chatterbox braucht 10–30 s
    duration = max(6.0, min(float(duration), 180.0 if provider == "elevenlabs" else 40.0))
    vid = uuid.uuid4().hex[:10]
    d = VOICES_DIR / vid
    d.mkdir(parents=True)
    from .audio_tracks import input_audio_args

    ref = d / "reference.wav"
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                           "-ss", f"{start:.2f}", "-t", f"{duration:.2f}", "-i", str(src), *input_audio_args(src, track),
                           "-vn", "-ac", "1", "-ar", "44100" if provider == "elevenlabs" else "24000", str(ref)],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120)
    if proc.returncode != 0 or not ref.exists() or ref.stat().st_size < 24000 * 2 * 3:
        shutil.rmtree(d, ignore_errors=True)
        raise VoiceError(f"Sprachprobe konnte nicht erstellt werden: {proc.stderr[-300:]}")
    meta = {"id": vid, "name": (name or "Meine Stimme").strip(), "source": str(src), "start": start,
            "duration": duration, "consent": True, "consent_at": datetime.now().isoformat(timespec="seconds"),
            "created": datetime.now().isoformat(timespec="seconds"), "provider": provider}
    if provider == "elevenlabs":
        try:
            meta["remote_id"] = elevenlabs.clone(meta["name"], ref)
        except elevenlabs.ElevenLabsError as exc:
            shutil.rmtree(d, ignore_errors=True)
            raise VoiceError(str(exc))
    accounts.write_json(d / "voice.json", meta)
    return meta


def delete(voice_id: str) -> None:
    v = get(voice_id)
    if v.get("provider") == "elevenlabs" and v.get("remote_id") and elevenlabs.has_key():
        elevenlabs.delete_voice(v["remote_id"])  # Klon auch im ElevenLabs-Konto entfernen
    shutil.rmtree(VOICES_DIR / voice_id, ignore_errors=True)


def resolve(spec: str | None) -> tuple[str, str | None]:
    """Stimmangabe aus einem Projekt → (Anbieter, ID).

    ""            → Chatterbox, neutrale Stimme
    "<lokale ID>" → eigene Stimme (Chatterbox-Klon oder ElevenLabs-Klon)
    "el:<id>"     → Stimme aus dem ElevenLabs-Konto
    """
    if not spec:
        return "chatterbox", None
    if spec.startswith("el:"):
        return "elevenlabs", spec[3:]
    v = get(spec)
    if v.get("provider") == "elevenlabs":
        return "elevenlabs", v["remote_id"]
    return "chatterbox", spec


def preview(spec: str | None, text: str) -> Path:
    """Hörprobe einer Stimme (wird zwischengespeichert)."""
    import hashlib

    text = (text or "").strip()[:400] or "Hallo! So klingt diese Stimme in einem fertigen Video."
    provider, _ = resolve(spec)
    settings = accounts.load_settings()
    key = hashlib.sha1(json.dumps([spec, text, settings.get(provider)], ensure_ascii=False).encode()).hexdigest()[:16]
    out = VOICES_DIR / "_hoerproben" / f"{key}.wav"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        synthesize([{"id": "probe", "text": text, "out": str(out)}], spec, out.parent / key, log=lambda m: None)
    return out


def reference_path(voice_id: str | None) -> str | None:
    """Pfad der aufbereiteten Sprachprobe (wird beim ersten Mal aus dem Original erzeugt)."""
    if not voice_id:
        return None
    get(voice_id)
    d = VOICES_DIR / voice_id
    clean = d / "reference_clean.wav"
    if not clean.exists():
        prepare_reference(d / "reference.wav", clean)
    return str(clean)


def prepare_reference(src: Path, out: Path) -> None:
    """Sprachprobe aufbereiten: Brummen raus, Pausen/Atmer kürzen, Pegel angleichen.

    Pausen in der Probe bringen dem Modell genau diese Pausen bei – deshalb werden sie gekürzt.
    """
    import numpy as np

    audio, sr = _read_wav(src)
    spec = np.fft.rfft(audio)
    spec[np.fft.rfftfreq(len(audio), 1 / sr) < 70] = 0  # Trittschall/Brummen
    audio = np.fft.irfft(spec, n=len(audio)).astype(np.float32)
    global MAX_SILENCE
    saved, MAX_SILENCE = MAX_SILENCE, 0.30
    try:
        audio, _ = clean_take(audio, sr)
    finally:
        MAX_SILENCE = saved
    rms = float(np.sqrt(np.mean(audio ** 2)) + 1e-9)
    audio = audio * (10 ** (-20 / 20) / rms)  # ≈ -20 dBFS
    peak = float(np.max(np.abs(audio)))
    if peak > 0.95:
        audio *= 0.95 / peak
    _write_mono(out, audio, sr)


def synthesize(items: list[dict], voice_spec: str | None, work_dir: Path, log=print, progress=None) -> None:
    """items: [{"id", "text", "out"}]. Erzeugt WAV-Dateien – je nach Stimme über ElevenLabs oder Chatterbox."""
    provider, vid = resolve(voice_spec)
    settings = accounts.load_settings()
    if provider == "elevenlabs":
        work_dir.mkdir(parents=True, exist_ok=True)
        try:
            el = dict(settings["elevenlabs"])
            if not el.get("model"):
                models = elevenlabs.models()
                el["model"] = models[0]["id"] if models else "eleven_multilingual_v2"
            elevenlabs.synthesize(items, vid, el, log=log, progress=progress)
        except elevenlabs.ElevenLabsError as exc:
            raise VoiceError(str(exc))
        return
    _synthesize_chatterbox(items, vid, work_dir, log, progress, settings["chatterbox"])


# ---------------------------------------------------------------- Chatterbox mit Selbstkontrolle

QC_MIN_SCORE = 92       # Mindest-Übereinstimmung (Whisper-Abhörung vs. Skript), sonst neu sprechen
RATE_RANGE = (8.0, 24.0)  # plausible Zeichen pro Sekunde
SENTENCE_PAUSE = 0.24   # Pause zwischen Sätzen (s)
MAX_SILENCE = 0.40      # längere Pausen innerhalb eines Satzes werden darauf gekürzt


class ChatterboxWorker:
    """Hält das Chatterbox-Modell in einem Unterprozess geladen; spricht Satz für Satz."""

    def __init__(self, work_dir: Path):
        self.err = open(work_dir / "tts_fehlerprotokoll.txt", "w", encoding="utf-8")
        self.proc = subprocess.Popen([str(TTS_PYTHON), str(WORKER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=self.err, text=True, encoding="utf-8", errors="replace", cwd=str(work_dir))
        self.sr = 24000
        for line in self.proc.stdout:
            if line.startswith("BEREIT"):
                parts = line.split()
                self.sr = int(parts[1]) if len(parts) > 1 else 24000
                return
        raise VoiceError("Sprachmodell konnte nicht gestartet werden (siehe tts_fehlerprotokoll.txt).")

    def say(self, job: dict) -> None:
        self.proc.stdin.write(json.dumps(job, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()
        for line in self.proc.stdout:
            line = line.strip()
            if line == f"FERTIG {job['id']}":
                return
            if line.startswith(f"FEHLER {job['id']}"):
                raise VoiceError(line[len(f"FEHLER {job['id']} "):])
        raise VoiceError("Sprachmodell wurde unerwartet beendet (siehe tts_fehlerprotokoll.txt).")

    def close(self) -> None:
        try:
            self.proc.stdin.write("\n")
            self.proc.stdin.flush()
            self.proc.wait(timeout=20)
        except Exception:
            self.proc.kill()
        self.err.close()


def _read_wav(path: Path):
    import numpy as np
    import wave as _wave

    try:
        with _wave.open(str(path)) as w:
            sr, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
            data = np.frombuffer(w.readframes(n), np.int16).astype(np.float32) / 32768.0
    except _wave.Error:  # z. B. Float-WAV → über ffmpeg dekodieren
        sr, ch = 24000, 1
        raw = subprocess.run([config.ffmpeg_bin(), "-nostdin", "-loglevel", "error", "-i", str(path), "-ac", "1",
                              "-ar", str(sr), "-f", "s16le", "-"], capture_output=True, stdin=subprocess.DEVNULL, timeout=120).stdout
        data = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    return data, sr


def _write_mono(path: Path, audio, sr: int) -> None:
    import numpy as np
    import wave as _wave

    with _wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())


def clean_take(audio, sr: int):
    """Stille/Atmer an den Rändern entfernen, lange Pausen kürzen, weiche Blenden.

    Liefert (bereinigtes Audio, längste Pause vorher in s).
    """
    import numpy as np

    frame = int(sr * 0.02)
    n = len(audio) // frame
    if n < 5:
        return audio, 0.0
    rms = 20 * np.log10(np.sqrt((audio[: n * frame].reshape(n, frame) ** 2).mean(axis=1)) + 1e-9)
    thr = max(np.percentile(rms, 90) - 32, -55)  # leiser als das: Stille/Atmen
    voiced = rms > thr
    if not voiced.any():
        return audio, 0.0
    first, last = int(np.argmax(voiced)), int(n - 1 - np.argmax(voiced[::-1]))
    keep, longest, run = [], 0.0, []
    for i in range(max(first - 2, 0), min(last + 3, n)):
        if voiced[i]:
            if run:
                pause = len(run) * 0.02
                longest = max(longest, pause)
                keep += run if pause <= MAX_SILENCE else run[: int(MAX_SILENCE / 0.02 / 2)] + run[-int(MAX_SILENCE / 0.02 / 2):]
                run = []
            keep.append(i)
        else:
            run.append(i)
    out = np.concatenate([audio[i * frame:(i + 1) * frame] for i in keep])
    fade = min(len(out) // 4, int(sr * 0.012))
    if fade:
        ramp = np.linspace(0, 1, fade, dtype=np.float32)
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]
    return out, longest


def _score_take(expected: str, audio, sr: int) -> tuple[float, str, float, list[dict]]:
    """Whisper hört den Satz ab: (Übereinstimmung 0-100, gehörter Text, Zeichen/s, Wörter mit Zeiten)."""
    from rapidfuzz import fuzz

    from . import textnorm
    from .transcribe import quick_text

    heard, words = quick_text(audio, sr)
    exp, got = textnorm.compare_text(expected), textnorm.compare_text(heard)
    score = fuzz.ratio(exp, got) if exp else 100.0
    span = (words[-1]["end"] - words[0]["start"]) if words else len(audio) / sr
    rate = len(exp) / max(span, 0.1)
    return score, heard, rate, words


def crop_to_words(audio, sr: int, words: list[dict], max_gap: float = 0.45, keep_gap: float = 0.24):
    """Auf erstes bis letztes erkanntes Wort zuschneiden; Lücken zwischen Wörtern, in denen nur
    Atmer/Geräusche stecken, auf keep_gap kürzen. Entfernt Störgeräusche an den Satzrändern."""
    import numpy as np

    if not words:
        return audio
    pieces = []
    start = max(words[0]["start"] - 0.06, 0)
    for a, b in zip(words, words[1:]):
        if b["start"] - a["end"] > max_gap:
            pieces.append((start, a["end"] + keep_gap / 2))
            start = b["start"] - keep_gap / 2
    pieces.append((start, min(words[-1]["end"] + 0.18, len(audio) / sr)))
    out = [audio[int(x * sr):int(y * sr)] for x, y in pieces if y > x]
    fade = int(sr * 0.008)
    for seg in out:
        if len(seg) > 2 * fade:
            ramp = np.linspace(0, 1, fade, dtype=np.float32)
            seg[:fade] *= ramp
            seg[-fade:] *= ramp[::-1]
    return np.concatenate(out) if out else audio


def _synthesize_chatterbox(items: list[dict], voice_id: str | None, work_dir: Path, log, progress, cb: dict) -> None:
    import numpy as np

    from . import textnorm

    if not available():
        raise VoiceError("Sprachausgabe nicht installiert (.venv-tts fehlt). Siehe README → KI-Stimme.")
    work_dir.mkdir(parents=True, exist_ok=True)
    settings = accounts.load_settings()
    lexicon = textnorm.parse_lexicon(settings.get("aussprache", {}).get("eintraege"))
    qc = bool(cb.get("qc", True))
    attempts = max(1, int(cb.get("max_attempts", 3))) if qc else 1
    ref = reference_path(voice_id)

    plan = []  # (Abschnitt, Satz-Nr., Originalsatz, Sprechtext)
    for it in items:
        for k, sent in enumerate(textnorm.split_sentences(it["text"])):
            plan.append((it, k, sent, textnorm.normalize(sent, lexicon)))
    total = len(plan)
    log(f"KI-Stimme spricht {total} Sätze in {len(items)} Abschnitt(en){' mit Stimmklon' if voice_id else ''}"
        f"{' – mit Selbstkontrolle' if qc else ''} …")

    worker = ChatterboxWorker(work_dir)
    sr = worker.sr
    takes: dict[str, list] = {it["id"]: [] for it in items}
    redone, weak = 0, []
    try:
        for done, (it, k, sent, spoken) in enumerate(plan, 1):
            best = None
            for attempt in range(attempts):
                out = work_dir / f"{it['id']}_{k:03d}_{attempt}.wav"
                worker.say({"id": f"{it['id']}_{k}_{attempt}", "text": spoken, "out": str(out), "reference": ref,
                            "seed": 1000 + 97 * attempt + k, "exaggeration": float(cb.get("exaggeration", 0.5)),
                            "cfg_weight": float(cb.get("cfg_weight", 0.5)), "temperature": float(cb.get("temperature", 0.7))})
                audio, _ = _read_wav(out)
                if not qc:
                    best = (100.0, clean_take(audio, sr)[0], "")
                    break
                score, heard, rate, words = _score_take(sent, audio, sr)
                audio = crop_to_words(audio.copy(), sr, words)  # Störgeräusche/Atmer an den Rändern weg
                ok = score >= QC_MIN_SCORE and RATE_RANGE[0] <= rate <= RATE_RANGE[1]
                if best is None or score > best[0]:
                    best = (score, audio, heard)
                if ok:
                    break
                if attempt + 1 < attempts:
                    redone += 1
            if qc and best[0] < QC_MIN_SCORE:
                weak.append((sent, best[2], best[0]))
            takes[it["id"]].append(best[1])
            if progress:
                progress(done / total)
    finally:
        worker.close()

    pause = np.zeros(int(sr * SENTENCE_PAUSE), np.float32)
    for it in items:
        parts = []
        for a in takes[it["id"]]:
            parts += [a, pause]
        _write_mono(Path(it["out"]), np.concatenate(parts[:-1]) if parts else np.zeros(sr // 2, np.float32), sr)
    for f in work_dir.glob("*_[0-9][0-9][0-9]_[0-9].wav"):
        f.unlink(missing_ok=True)
    if qc:
        log(f"Selbstkontrolle: {redone} Satz-Versuche wiederholt, {len(weak)} von {total} Sätzen unter {QC_MIN_SCORE} %")
        for sent, heard, sc in weak[:5]:
            log(f"  unsicher ({sc:.0f} %): „{sent[:70]}“ → gehört: „{heard[:70]}“")
