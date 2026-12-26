"""Geräuscherkennung mit einem Audio-Modell: Lachen, Jubel, Schreien.

Modell: CED-small (Xiaomi), trainiert auf Googles AudioSet (527 Klassen), als ONNX-Datei mit 22 MB. Es wird beim ersten Mal von Hugging Face
geladen und rechnet auf dem Prozessor: 15 Minuten Ton in wenigen Sekunden, ohne Grafikkarte und ohne PyTorch. onnxruntime kommt mit faster-whisper.

Das Audio wird in überlappende Fenster zerlegt (4 s, alle 2 s). Pro Fenster liefert das Modell Wahrscheinlichkeiten für jede Klasse.
Verwandte Klassen sind zu Gruppen zusammengefasst.
"""
from __future__ import annotations

import os
from functools import lru_cache

import numpy as np

MODEL = ("k2-fsa/sherpa-onnx-ced-small-audio-tagging-2024-04-19", "model.int8.onnx", "afbf166bdf847d68f2adfe0c358be20d704c2289")  # feste Fassung
SR = 16000
WIN = 4.0
HOP = 2.0
BATCH = 16

# AudioSet-Klassen (Nummern in der Ausgabe des Modells) → unsere Gruppen
GROUPS = {
    # Laughter, Baby laughter, Giggle, Snicker, Belly laugh, Chuckle
    "Lachen": [16, 17, 18, 19, 20, 21],
    # Screaming, Shout, Yell, Bellow, Battle cry, Children shouting, Cheering, Whoop. Aufgeregte Laute („Geil! Geil!“, Frust) hält das Modell
    # oft für Wimmern, Klagen oder Babyschreien, deshalb gehören dazu auch Whimper, Wail, Groan, Crying, Baby cry
    "Ausruf": [14, 8, 11, 9, 12, 13, 66, 10, 24, 25, 38, 22, 23],
}
SPEECH, MUSIC = 0, 137


def _session(log=print):
    """Modell öffnen, beim ersten Mal herunterladen."""
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download, try_to_load_from_cache

    repo, name, revision = MODEL
    path = try_to_load_from_cache(repo, name, revision=revision)
    if not isinstance(path, str):
        log("Das Modell für Lachen und Ausrufe (22 MB) wird einmalig aus dem Internet geladen …")
        path = hf_hub_download(repo, name, revision=revision)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = max(1, min(8, (os.cpu_count() or 2) // 2))   # der PC soll nebenbei benutzbar bleiben
    return ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])


@lru_cache
def _filters() -> tuple[np.ndarray, np.ndarray]:
    """64 Mel-Bänder von 0 bis 8 kHz und das Hann-Fenster, so wurde das Modell trainiert."""
    freqs = np.linspace(0, SR / 2, 257)
    points = 700 * (10 ** (np.linspace(0, 2595 * np.log10(1 + SR / 2 / 700), 66) / 2595) - 1)
    width, gap = np.diff(points), points[None] - freqs[:, None]
    bank = np.maximum(0, np.minimum(-gap[:, :-2] / width[:-1], gap[:, 2:] / width[1:]))
    return bank.astype(np.float32), np.hanning(513)[:-1].astype(np.float32)


def features(chunk: np.ndarray) -> np.ndarray:
    """Mel-Spektrogramm in dB, 64 × Zeit."""
    bank, window = _filters()
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(chunk, 256, mode="reflect"), 512)[::160]
    db = 10 * np.log10(np.maximum(np.abs(np.fft.rfft(frames * window, axis=1)) ** 2 @ bank, 1e-10))
    return np.maximum(db, db.max() - 120).T.astype(np.float32)


def classify(session, chunks: list[np.ndarray]) -> np.ndarray:
    """Wahrscheinlichkeiten (Fenster × 527 Klassen) für gleich lange Ausschnitte."""
    return session.run(None, {"feats": np.stack([features(c) for c in chunks])})[0]


def detect(audio: np.ndarray, log=print, progress=None) -> dict:
    """Liefert {"modell", "hop", "win", "starts": [...], "Lachen": [...], "Ausruf": [...]}."""
    log("Geräuscherkennung: suche Lachen und Ausrufe …")
    session = _session(log)
    win, hop = int(WIN * SR), int(HOP * SR)
    if len(audio) < win:
        audio = np.pad(audio, (0, win - len(audio)))
    starts = list(range(0, len(audio) - win + 1, hop))
    result = {g: [] for g in GROUPS}
    for b in range(0, len(starts), BATCH):
        probs = classify(session, [audio[s:s + win] for s in starts[b:b + BATCH]])
        for g, ids in GROUPS.items():
            result[g].extend(probs[:, ids].max(axis=1).round(3).tolist())
        if progress:
            progress(min((b + BATCH) / len(starts), 1.0))
    return {"modell": MODEL[0], "hop": HOP, "win": WIN, "starts": [round(s / SR, 2) for s in starts], **result}


def segment_scores(events: dict, start: float, end: float, tail: float = 2.0) -> dict:
    """Höchste Wahrscheinlichkeit je Gruppe in [start, end + tail] (Lachen folgt oft auf den Satz)."""
    out = {}
    starts = events.get("starts", [])
    for g in GROUPS:
        vals = [p for s, p in zip(starts, events.get(g, [])) if s + events["win"] > start and s < end + tail]
        out[g] = max(vals) if vals else 0.0
    return out
