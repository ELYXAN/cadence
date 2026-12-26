"""Sprechpausen im Ton finden, für den Schnitt (render._pause_list).

Wortzeiten allein taugen dafür nicht: Whisper dehnt Wörter gern über die Pause danach, und unter Spielsound ist es nie still. Darum entscheidet
Silero VAD (liegt faster-whisper bei, rechnet einen Clip in Millisekunden), wo jemand spricht. Lacher und Ausrufe ohne Worte bleiben im Video.
"""
from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict
from functools import lru_cache

import numpy as np

SR, FRAME = 16000, 512
STEP = FRAME / SR        # 32 ms je Messwert
SPRACHE = 0.3            # ab dieser Wahrscheinlichkeit gilt ein Messwert als Sprache
KURZ = 0.25              # kürzere Pausen gehören zum Sprechen
STILL = -30.0            # so viel dB unter der Stimme ist es sicher ruhig, dort muss niemand nach Lachern suchen
LAUT = -12.0             # ohne Lach-Erkennung bleibt stehen, was fast so laut ist wie die Stimme
LACHEN, AUSRUF = 0.15, 0.2

_cache: OrderedDict = OrderedDict()
_lock = threading.Lock()


@lru_cache(maxsize=1)
def _vad():
    from faster_whisper.vad import get_vad_model
    return get_vad_model()


@lru_cache(maxsize=1)
def _events():
    from . import audio_events
    try:
        return audio_events._session()
    except Exception as exc:   # ohne Internet beim ersten Mal
        print(f"Lach-Erkennung für Pausen nicht verfügbar: {exc}")
        return None


def _mono16(audio: np.ndarray, sr: int) -> np.ndarray:
    mono = audio.mean(axis=1) if audio.ndim == 2 else audio
    if sr % SR == 0:
        k = sr // SR
        return mono[: len(mono) // k * k].reshape(-1, k).mean(axis=1).astype(np.float32)
    return np.interp(np.arange(int(len(mono) * SR / sr)) * sr / SR, np.arange(len(mono)), mono).astype(np.float32)


def _laughs(x: np.ndarray, a: float, b: float) -> bool | None:
    """Wird zwischen a und b gelacht oder gerufen? None: nicht feststellbar."""
    from . import audio_events
    session = _events()
    if session is None:
        return None
    n = int(max(1.0, b - a) * SR)
    i = max(0, min(int((a + b) / 2 * SR) - n // 2, len(x) - n))
    p = audio_events.classify(session, [x[i:i + n]])[0]
    return bool(p[audio_events.GROUPS["Lachen"]].max() >= LACHEN or p[audio_events.GROUPS["Ausruf"]].max() >= AUSRUF)


def find(audio: np.ndarray, sr: int) -> dict:
    """{"pausen": [(von, bis)], "db": Lautstärke im Vergleich zur Stimme, "stimme": Wahrscheinlichkeit für Sprache, je 32 ms}, Sekunden ab Beginn des Tons."""
    key = hashlib.blake2b(np.ascontiguousarray(audio).data, digest_size=16).digest() + str(sr).encode()
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    res = _find(_mono16(audio, sr))
    with _lock:
        _cache[key] = res
        while len(_cache) > 32:
            _cache.popitem(last=False)
    return res


def _find(x: np.ndarray) -> dict:
    if len(x) < SR:
        return {"pausen": [], "lacher": [], "db": np.zeros(0), "stimme": np.zeros(0)}
    x = np.pad(x, (0, -len(x) % FRAME))
    voice = np.asarray(_vad()(x)).reshape(-1)
    talk = voice >= SPRACHE
    db = 20 * np.log10(np.sqrt((x.reshape(-1, FRAME) ** 2).mean(axis=1)) + 1e-7)
    if talk.sum() * STEP < 1.0:   # kaum Sprache: hier gibt es nichts zu straffen
        return {"pausen": [], "lacher": [], "db": db, "stimme": voice}
    db = db - np.percentile(db[talk], 70)
    edge = np.flatnonzero(np.diff(np.concatenate([[1], talk.astype(int), [1]])))
    out, laughter = [], []
    for i, j in zip(edge[::2], edge[1::2]):
        a, b = i * STEP, j * STEP
        if b - a < KURZ:
            continue
        level = 10 * np.log10((10 ** (db[i:j] / 10)).mean())
        if level > STILL:
            laughs = _laughs(x, a, b)
            if laughs or (laughs is None and level > LAUT):
                laughter.append((float(a), float(b)))
                continue
        out.append((float(a), float(b)))
    return {"pausen": out, "lacher": laughter, "db": db, "stimme": voice}


def silences(audio: np.ndarray, sr: int, words: list[dict], start: float) -> list[tuple[float, float]]:
    """Pausen in Quellzeit. Liegt darin ein Wort, das dort auch hörbar ist (leise Stimme im Hintergrund), bleibt es stehen."""
    res = find(audio, sr)
    db, voice, out = res["db"], res["stimme"], []
    for a, b in res["pausen"]:
        parts = [(a, b)]
        for w in words:
            s, e = w["start"] - start, w["end"] - start
            if e <= a or s >= b or e - s > 0.7:   # überlange Wörter sind gedehnt, ihre Zeiten sagen nichts
                continue
            x, y = max(s, a), min(e, b)
            span = slice(int(x / STEP), max(int(x / STEP) + 1, int(np.ceil(y / STEP))))
            if y - x < 0.5 * (e - s) or not len(db[span]) or db[span].max() < -14 or voice[span].max() < 0.2:
                continue
            parts = [p for u, v in parts for p in ((u, min(v, x)), (max(u, y), v)) if p[1] - p[0] > 0.05]
        out += parts
    return [(start + a, start + b) for a, b in out]


REST, REST_STIMME = 0.4, 0.5   # nach dem Schnitt: ab dieser Länge und unter dieser Sprach-Wahrscheinlichkeit nachfragen


def leftovers(audio: np.ndarray, sr: int, pieces: list[dict], start: float) -> list[dict]:
    """Stellen im fertigen Schnitt, an denen womöglich noch eine Pause steckt: {"start", "end"} in Quellzeit, "t" im Short, "grund"."""
    res, out = find(audio, sr), []
    if not res["pausen"] and not res["lacher"] and not len(res["stimme"]):
        return out
    calm = (res["stimme"] < REST_STIMME).astype(int)
    edge = np.flatnonzero(np.diff(np.concatenate([[0], calm, [0]])))
    main = [p for p in pieces if p["src"] == "main"]
    for i, j in zip(edge[::2], edge[1::2]):
        for p in main:
            a, b = max(start + i * STEP, p["start"]), min(start + j * STEP, p["end"])
            if b - a < REST or (p is main[-1] and b > p["end"] - 0.05):   # der letzte Moment darf ausklingen
                continue
            laugh = any(x < b - start and y > a - start for x, y in res["lacher"])
            out.append({"start": round(float(a), 3), "end": round(float(b), 3), "t": round(float(p["o0"] + a - p["start"]), 3),
                        "grund": "Lachen oder Ausruf" if laugh else "leise Stimme oder Geräusch" if res["stimme"][i:j].max() >= 0.2 else "kurze Pause"})
    return out
