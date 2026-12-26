"""Geräuscherkennung mit einem Audio-Modell: Lachen, Jubel, Schreien.

Modell: MIT Audio Spectrogram Transformer (AST), trainiert auf Googles AudioSet (527 Klassen).
Läuft lokal auf der GPU. Das Modell (~350 MB) wird beim ersten Aufruf von Hugging Face geladen
und danach zwischengespeichert.

Das Audio wird in überlappende Fenster zerlegt (4 s, alle 2 s). Pro Fenster liefert das Modell
Wahrscheinlichkeiten für jede Klasse. Wir fassen verwandte Klassen zu Gruppen zusammen.

Optional: Sind torch/transformers nicht installiert, läuft die Tonauswertung ohne diesen Teil.
"""
from __future__ import annotations

import warnings

import numpy as np

MODEL_ID = "MIT/ast-finetuned-audioset-10-10-0.4593"
SR = 16000
WIN = 4.0
HOP = 2.0
BATCH = 32

# AudioSet-Klassennamen → unsere Gruppen
GROUPS = {
    "Lachen": ["Laughter", "Baby laughter", "Giggle", "Snicker", "Belly laugh", "Chuckle, chortle"],
    # Aufgeregte Laute: Bei Jubel ("Geil! Geil!") oder Frust ordnet das Modell Sprache oft als Wimmern,
    # Klagen oder Babyschreien ein – deshalb gehören diese Klassen hier dazu.
    "Ausruf": ["Screaming", "Shout", "Yell", "Bellow", "Battle cry", "Children shouting", "Cheering", "Whoop",
               "Whimper", "Wail, moan", "Groan", "Crying, sobbing", "Baby cry, infant cry"],
}


def available() -> bool:
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
        return True
    except ImportError:
        return False


def load_extractor():
    """Aufbereitung des Modells. Die Warnung zu leeren Mel-Filtern gehört zu seinen festen Einstellungen (so wurde es trainiert) und ist harmlos."""
    from transformers import ASTFeatureExtractor

    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="At least one mel filter")
        return ASTFeatureExtractor.from_pretrained(MODEL_ID)


def features(chunks: list[np.ndarray], ext, device: str):
    """Wie ext(chunks), aber alle Fenster auf einmal auf der GPU. transformers rechnet sie ohne torchaudio Bild für Bild in Python,
    das dauerte bei 70 Minuten Video zweieinhalb Minuten."""
    import torch

    if getattr(ext, "mel_filters", None) is None or not ext.do_normalize or len({len(c) for c in chunks}) > 1 or len(chunks[0]) < 400:
        return ext(chunks, sampling_rate=SR, return_tensors="pt")["input_values"].to(device)
    num = dict(dtype=torch.float64, device=device)
    x = torch.as_tensor(np.stack(chunks), **num).unfold(1, 400, 160)
    x = x - x.mean(-1, keepdim=True)
    x = torch.cat([x[..., :1] * (1 - 0.97), x[..., 1:] - 0.97 * x[..., :-1]], -1) * torch.as_tensor(ext.window, **num)
    mel = (torch.fft.rfft(x, 512).abs() ** 2 @ torch.as_tensor(ext.mel_filters, **num)).clamp_min(1.192092955078125e-07).log()
    mel = torch.nn.functional.pad(mel[:, :ext.max_length], (0, 0, 0, max(0, ext.max_length - mel.shape[1])))
    return ((mel - ext.mean) / (ext.std * 2)).float()


def detect(audio: np.ndarray, log=print, progress=None) -> dict:
    """Liefert {"hop", "win", "starts": [...], "Lachen": [...], "Jubel": [...], "Schreien": [...]}."""
    import torch
    from transformers import ASTForAudioClassification

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    log(f"Geräuscherkennung (Lachen, Ausrufe) mit Audio-Modell auf {device} …")
    extractor = load_extractor()
    model = ASTForAudioClassification.from_pretrained(MODEL_ID, torch_dtype=dtype).to(device).eval()

    labels = model.config.id2label
    idx = {g: [i for i, name in labels.items() if name in names] for g, names in GROUPS.items()}

    win, hop = int(WIN * SR), int(HOP * SR)
    starts = list(range(0, max(len(audio) - win, 0) + 1, hop)) or [0]
    result = {g: [] for g in GROUPS}
    try:
        for b in range(0, len(starts), BATCH):
            chunk = [audio[s:s + win] for s in starts[b:b + BATCH]]
            feats = features(chunk, extractor, device).to(dtype)
            with torch.inference_mode():
                probs = torch.sigmoid(model(feats).logits.float()).cpu().numpy()
            for g, ids in idx.items():
                result[g].extend(probs[:, ids].max(axis=1).round(3).tolist() if ids else [0.0] * len(chunk))
            if progress:
                progress(min((b + BATCH) / len(starts), 1.0))
    finally:
        del model
        if device == "cuda":
            torch.cuda.empty_cache()
    return {"hop": HOP, "win": WIN, "starts": [round(s / SR, 2) for s in starts], **result}


def segment_scores(events: dict, start: float, end: float, tail: float = 2.0) -> dict:
    """Höchste Wahrscheinlichkeit je Gruppe in [start, end + tail] (Lachen folgt oft auf den Satz)."""
    out = {}
    starts = events.get("starts", [])
    for g in GROUPS:
        vals = [p for s, p in zip(starts, events.get(g, [])) if s + events["win"] > start and s < end + tail]
        out[g] = max(vals) if vals else 0.0
    return out
