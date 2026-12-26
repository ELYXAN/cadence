"""Bewegte Bilder im Short: fliegen herein (oder zoomen auf), rücken langsam näher und zoomen wieder weg, dazu ein Whoosh.

`pose` zeichnet die Vorschau mit denselben Formeln (web/src/bildAnim.js), Änderungen immer in beiden machen.
Die Klänge sind kurze CC0-Aufnahmen (klaenge/QUELLEN.txt).
"""
from __future__ import annotations

import io
import subprocess
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import abbruch, config
from .config import OUT_H, OUT_W

ARTEN = ("", "flug", "zoom")
KLAENGE = ("whoosh", "flip")
ABGANG = 0.25   # so lange vor dem Ende kommt der Klang zum Wegfliegen
PAD, RADIUS, BLUR, DROP = 60, 28, 20, 10   # Rand für den Schatten, runde Ecken, Schatten (px bei 1080×1920)


def pose(anim: str, x: float, d: float, seite: int) -> tuple[float, float, float]:
    """→ (Verschiebung als Anteil der Bildbreite, Größe, Deckkraft) x Sekunden nach Beginn, d = Dauer."""
    rein, raus = min(0.45, d * 0.3), min(0.3, d * 0.25)
    u, v = min(max(x / rein, 0.0), 1.0), min(max((x - d + raus) / raus, 0.0), 1.0)
    e = 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2   # schießt leicht über das Ziel hinaus
    push = (1 + 0.06 * min(max(x / d, 0.0), 1.0)) * (1 - 0.6 * v * v)
    if anim == "zoom":
        return 0.0, (0.4 + 0.6 * e) * push, min(1.0, u * 3) * (1 - v * v)
    return seite * (1 - e) * 0.9, (0.7 + 0.3 * e) * push, min(1.0, u * 4) * (1 - v * v)


def card(file: str, w: int, h: int, fit: str) -> np.ndarray:
    """Bild in seinem Feld (w×h) mit runden Ecken und Schatten, vormultipliziertes RGBA 0..1, ringsum PAD Pixel Rand."""
    from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

    with Image.open(file) as src:
        im = src.convert("RGBA")
    clear = im.getchannel("A").getextrema()[0] < 250   # freigestellte Bilder (Logos) behalten ihre Form
    if fit == "cover":
        im = ImageOps.fit(im, (w, h), Image.LANCZOS)
    else:
        k = min(w / im.width, h / im.height)
        im = im.resize((max(2, round(im.width * k)), max(2, round(im.height * k))), Image.LANCZOS)
    if not clear and w < 0.99 * OUT_W:   # über die ganze Breite: Ecken bleiben eckig
        big = Image.new("L", (im.width * 3, im.height * 3), 0)
        ImageDraw.Draw(big).rounded_rectangle([0, 0, big.width - 1, big.height - 1], RADIUS * 3, fill=255)
        im.putalpha(ImageChops.multiply(im.getchannel("A"), big.resize(im.size, Image.LANCZOS)))
    out = Image.new("RGBA", (w + 2 * PAD, h + 2 * PAD), (0, 0, 0, 0))
    at = ((out.width - im.width) // 2, (out.height - im.height) // 2)
    shade = Image.new("L", out.size, 0)
    shade.paste(im.getchannel("A"), (at[0], at[1] + DROP))
    out.putalpha(shade.filter(ImageFilter.GaussianBlur(BLUR)).point(lambda a: round(a * 0.5)))
    top = Image.new("RGBA", out.size, (0, 0, 0, 0))
    top.paste(im, at)
    out.alpha_composite(top)
    a = np.asarray(out).astype(np.float32) / 255
    a[..., :3] *= a[..., 3:]
    return a


def render(e: dict, fps: int, target: Path) -> tuple[Path, int]:
    """Bewegung einer Einblendung als durchsichtiges Video in voller Bildbreite → (Datei, y im Short). Auf Bruchteile von Pixeln genau, damit nichts zittert."""
    import cv2

    x, y, w, h = e["box"][0] * OUT_W, e["box"][1] * OUT_H, e["box"][2] * OUT_W, e["box"][3] * OUT_H
    pic = card(e["file"], max(2, round(w)), max(2, round(h)), e["fit"])
    cx, cy, d = x + w / 2, y + h / 2, e["t1"] - e["t0"]
    half = pic.shape[0] / 2 * 1.12
    y0 = int(max(0, cy - half)) // 2 * 2
    y1 = min(OUT_H, int(cy + half) // 2 * 2 + 2)
    p = subprocess.Popen([config.ffmpeg_bin(), "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{OUT_W}x{y1 - y0}", "-r", str(fps),
                          "-i", "-", "-c:v", "qtrle", "-pix_fmt", "argb", str(target)], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for n in range(max(1, round(d * fps))):
            if n % 10 == 0:
                abbruch.pruefen()
            dx, s, alpha = pose(e["anim"], n / fps, d, e["seite"])
            m = np.float32([[s, 0, cx + dx * OUT_W - s * pic.shape[1] / 2], [0, s, cy - y0 - s * pic.shape[0] / 2]])
            f = cv2.warpAffine(pic, m, (OUT_W, y1 - y0), flags=cv2.INTER_LINEAR)
            f[..., :3] /= np.maximum(f[..., 3:], 1e-4)
            f[..., 3] *= alpha
            p.stdin.write((np.clip(f, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
        p.stdin.close()
    except BrokenPipeError:
        pass
    except abbruch.Abgebrochen:
        p.kill()
        p.communicate()
        raise
    err = p.stderr.read().decode(errors="replace")
    p.stderr.close()
    if p.wait():
        raise RuntimeError(f"Bild-Animation fehlgeschlagen: {err[-300:]}")
    return target, y0


# ---------------------------------------------------------------- Klang

@lru_cache(maxsize=16)
def woosh(sr: int, seite: int, raus: bool = False, klang: str = KLAENGE[0]) -> np.ndarray:
    """Klang (Stereo), so laut wie die Sprache im Short. seite: woher das Bild kommt; raus: leiserer Abgang."""
    from .render import TARGET_SPEECH_DB

    with wave.open(str(Path(__file__).parent / "klaenge" / f"{klang}{'-raus' if raus else ''}.wav")) as w:
        mono, own = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768, w.getframerate()
    if own != sr:
        mono = np.interp(np.arange(int(len(mono) * sr / own)) * own / sr, np.arange(len(mono)), mono).astype(np.float32)
    k = min(len(mono), int(0.1 * sr))
    loud = np.sqrt(np.convolve(mono ** 2, np.ones(k) / k, "valid").max())
    mono = 0.8 * np.tanh(mono * 10 ** (TARGET_SPEECH_DB / 20) / loud / 0.8) * (0.6 if raus else 1)   # Spitzen weich begrenzen
    pan = 0.5 + 0.2 * seite
    return np.stack([mono * np.sqrt(2 * (1 - pan)), mono * np.sqrt(2 * pan)], axis=1).astype(np.float32)


def woosh_wav(seite: int, raus: bool, klang: str) -> bytes:
    from .render import AUDIO_SR

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(AUDIO_SR)
        w.writeframes((np.clip(woosh(AUDIO_SR, seite, raus, klang), -1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue()


def leave_at(e: dict, entries: list[dict]) -> float | None:
    """Beginn des Abgangs; None, wenn gleich das nächste Bild kommt (dessen Klang reicht)."""
    if any(o is not e and o["woosh"] > 0 and e["t1"] - 0.4 < o["t0"] < e["t1"] + 0.4 for o in entries):
        return None
    return max(e["t0"], e["t1"] - ABGANG)


def mix(audio: np.ndarray, entries: list[dict], sr: int) -> np.ndarray:
    out = audio.copy()
    for e in entries:
        if e["woosh"] <= 0:
            continue
        for at, raus in ((e["t0"], False), (leave_at(e, entries), True)):
            if at is None:
                continue
            a, i = woosh(sr, e["seite"], raus, e["klang"]), int(at * sr)
            n = min(len(a), len(out) - i)
            if n > 0:
                out[i:i + n] += a[:n] * e["woosh"]
    peak = float(np.abs(out).max()) if out.size else 0.0
    return out / peak * 0.98 if peak > 0.98 else out
