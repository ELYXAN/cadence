"""Ähms, Füllwörter und doppelte Wörter finden und aus dem Clip schneiden.

Das normale Transkript hilft hier nicht: Whisper lässt „ähm“ meist weg. `find` hört den Clip deshalb noch einmal ab, mit einem
Prompt voller Ähms, dann schreibt das Modell sie mit. Schnittkanten liegen an der leisesten Stelle zwischen den Nachbarwörtern.

Am Clip gespeichert: clip["fueller"] = {"start", "end" (abgehörter Bereich), "items": [...]}, je Fund:
  text, art       – "laut" (ähm), "wort" (halt, quasi, …) oder "doppelt" (und und)
  start, end      – Schnitt im QUELLVIDEO (Sekunden)
  aktiv           – wird herausgeschnitten; nur Ähms sind von selbst an („mhm“ nicht), bei Wörtern kann sich der Sinn ändern
  vor, nach       – Nachbarwörter für die Anzeige
render.edit_list zieht die aktiven Schnitte ab, words_for passt die Untertitel an – für Renderer und Live-Vorschau gleich.
"""
from __future__ import annotations

import re
import threading
import uuid

import numpy as np

from . import config

ARTEN = ("laut", "wort", "doppelt")
PROMPT = "Ähm, also, äh, ich hab, ich hab halt, ähm, öh, hm, so sozusagen, äh, das gemacht. Und, ähm, ja, äh, genau."
LAUT = re.compile(r"(ä+h*m*|ö+h*m*|e+h+m+|h+m+|m+h*m+|u+h+m*|ä+hh*)")
WORTE = {"halt", "quasi", "sozusagen", "irgendwie", "eigentlich", "praktisch", "also", "genau", "ne", "nä", "ey", "naja"}
NUR_ALLEIN = {"ja", "so", "gut", "okay"}      # nur als Einschub zwischen Satzzeichen, sonst gehören sie zum Satz
PHRASEN = (("weißt", "du"), ("ich", "sag", "mal"), ("sag", "ich", "mal"), ("wie", "gesagt"))
CHUNK = 24.0        # Whisper wendet den Prompt nur auf das erste 30-s-Fenster an, also in Stücken abhören
SR = 16000
_lock = threading.Lock()


def norm(w: str) -> str:
    return re.sub(r"[^\wäöüß]", "", w.lower())


def is_sound(w: str) -> bool:
    return bool(LAUT.fullmatch(norm(w)))


def clean(f) -> dict | None:
    if not isinstance(f, dict):
        return None
    items = []
    for i in (f.get("items") or [])[:400]:
        a, b = round(float(i["start"]), 3), round(float(i["end"]), 3)
        if b - a >= 0.03 and i.get("art") in ARTEN:
            items.append({"id": str(i.get("id") or uuid.uuid4().hex[:8])[:16], "text": str(i.get("text") or "")[:60], "art": i["art"],
                          "start": a, "end": b, "aktiv": bool(i.get("aktiv")), "vor": str(i.get("vor") or "")[:80], "nach": str(i.get("nach") or "")[:80]})
    return {"start": round(float(f.get("start") or 0), 2), "end": round(float(f.get("end") or 0), 2), "items": items}


# ---------------------------------------------------------------- Finden

def _chunks(words: list[dict], a: float, b: float) -> list[tuple[float, float]]:
    """Bereich an den größten Sprechpausen in Stücke bis CHUNK Sekunden teilen."""
    out, cur = [], a
    while b - cur > CHUNK:
        gaps = [(w2["start"] - w1["end"], (w1["end"] + w2["start"]) / 2) for w1, w2 in zip(words, words[1:])
                if cur + CHUNK * 0.5 < (w1["end"] + w2["start"]) / 2 < cur + CHUNK]
        cut = max(gaps)[1] if gaps else cur + CHUNK
        out.append((cur, cut))
        cur = cut
    return [*out, (cur, b)]


def _listen(video, words: list[dict], a: float, b: float, track) -> tuple[list[dict], np.ndarray]:
    from .render import read_audio

    config.setup_cuda_dlls()
    from faster_whisper import WhisperModel

    audio = read_audio(video, a, b, sr=SR, track=track).mean(axis=1)
    with _lock:
        try:
            model = WhisperModel(config.DEFAULT_WHISPER_MODEL, device="cuda", compute_type="float16")
        except Exception:
            model = WhisperModel(config.DEFAULT_WHISPER_MODEL, device="cpu", compute_type="int8")
        out = []
        for x, y in _chunks(words, a, b):
            segs, _ = model.transcribe(audio[int((x - a) * SR):int((y - a) * SR)], language=config.DEFAULT_LANGUAGE, initial_prompt=PROMPT, beam_size=5,
                                       word_timestamps=True, condition_on_previous_text=False, vad_filter=False)
            out += [{"word": w.word.strip(), "start": x + float(w.start), "end": x + float(w.end)} for s in segs for w in (s.words or []) if w.word.strip()]
    return out, audio


def _loudness(audio: np.ndarray) -> np.ndarray:
    """dB je 10 ms."""
    n = SR // 100
    f = audio[: len(audio) // n * n].reshape(-1, n)
    return 20 * np.log10(np.sqrt((f ** 2).mean(axis=1)) + 1e-9)


def find(video, words: list[dict], start: float, end: float, track=None) -> dict:
    """words: normales Transkript (für die Stückelung). Liefert den Wert für clip["fueller"]."""
    a0, b0 = max(0.0, start - 0.3), end + 0.3
    near = [w for w in words if a0 <= w["start"] < b0]
    heard, audio = _listen(video, near, a0, b0, track)
    return {"start": round(start, 2), "end": round(end, 2), "items": [i for i in pick(heard, _loudness(audio), a0) if start <= i["start"] and i["end"] <= end]}


def pick(ws: list[dict], db: np.ndarray, a0: float) -> list[dict]:
    """Gehörte Wörter + Lautstärke → Funde mit Schnittkanten."""
    loud = float(np.percentile(db, 90)) - 22 if len(db) else 0.0

    def quietest(lo: float, hi: float) -> float:
        i, j = int((lo - a0) * 100), int((hi - a0) * 100)
        i, j = max(0, i), min(len(db), max(j, i + 1))
        return a0 + (i + int(np.argmin(db[i:j])) + 0.5) / 100 if j > i else lo

    out, used = [], set()
    ns = [norm(w["word"]) for w in ws]

    def add(i: int, n: int, art: str) -> None:
        if used & set(range(i, i + n)):
            return
        s, e = ws[i]["start"], ws[i + n - 1]["end"]
        prev = ws[i - 1]["end"] if i else a0
        nxt = ws[i + n]["start"] if i + n < len(ws) else a0 + len(db) / 100
        if art == "laut" and nxt - prev <= 1.6:  # die ganze Lücke zwischen den Nachbarwörtern: Whisper setzt Ähms nur ungefähr
            a, b = quietest(prev - 0.02, min(prev + 0.1, max(s, prev + 0.02))), quietest(max(e, nxt - 0.1) if e < nxt else nxt - 0.03, nxt + 0.02)
        else:
            a, b = quietest(max(prev - 0.02, s - 0.08), s + 0.04), quietest(e - 0.04, min(nxt + 0.02, e + 0.08))
        part = db[max(0, int((a - a0) * 100)):int((b - a0) * 100)]
        if b - a < 0.06 or (art == "laut" and (part > loud).sum() < 6):  # nichts zu hören: vom Prompt erfunden
            return
        used.update(range(i, i + n))
        out.append({"id": uuid.uuid4().hex[:8], "text": " ".join(w["word"].strip(" ,.;:!?") for w in ws[i:i + n]), "art": art, "start": round(a, 3), "end": round(b, 3),
                    "aktiv": art == "laut" and not re.fullmatch("m+h+m+", ns[i]), "vor": " ".join(w["word"] for w in ws[max(0, i - 3):i]), "nach": " ".join(w["word"] for w in ws[i + n:i + n + 3])})

    for i, n in enumerate(ns):
        if is_sound(n):
            add(i, 1, "laut")
    for i in range(len(ns)):
        for p in PHRASEN:
            if tuple(ns[i:i + len(p)]) == p:
                add(i, len(p), "wort")
        for k in (2, 1):  # „ich hab ich hab“, „und und“: der erste Anlauf fliegt raus
            if ns[i:i + k] == ns[i + k:i + 2 * k] and all(ns[i:i + k]) and len(ns[i:i + 2 * k]) == 2 * k and ws[i + k]["start"] - ws[i + k - 1]["end"] < 1:
                add(i, k, "doppelt")
        alone = ws[i]["word"][-1:] in ",.!?" and (i == 0 or ws[i - 1]["word"][-1:] in ",.!?")
        if ns[i] in WORTE or (ns[i] in NUR_ALLEIN and alone):
            add(i, 1, "wort")
    return sorted(out, key=lambda x: x["start"])


# ---------------------------------------------------------------- Anwenden

def active(clip: dict) -> list[dict]:
    a, b = float(clip["start"]), float(clip["end"])
    return [i for i in ((clip.get("fueller") or {}).get("items") or []) if i["aktiv"] and i["start"] >= a - 0.01 and i["end"] <= b + 0.01]


def cuts(clip: dict) -> list[tuple[float, float]]:
    """Aktive Schnitte, sortiert; dicht aufeinanderfolgende zusammengefasst (dazwischen läge nur ein Knacks)."""
    out: list[list[float]] = []
    for i in sorted(active(clip), key=lambda i: i["start"]):
        if out and i["start"] - out[-1][1] < 0.05:
            out[-1][1] = max(out[-1][1], i["end"])
        else:
            out.append([i["start"], i["end"]])
    return [(a, b) for a, b in out]


def words_for(clip: dict, words: list[dict]) -> list[dict]:
    """Untertitelwörter ohne die herausgeschnittenen; Nachbarn, deren Zeiten in den Schnitt ragen, werden gekürzt statt verschluckt."""
    items = active(clip)
    if not items:
        return words
    drop = set()
    for it in items:
        targets = [norm(t) for t in it["text"].split()]
        close = [k for k, w in enumerate(words) if w["end"] > it["start"] - 0.25 and w["start"] < it["end"] + 0.25 and k not in drop]
        for t in targets:
            same = [k for k in close if k not in drop and (is_sound(words[k]["word"]) if it["art"] == "laut" else norm(words[k]["word"]) == t)]
            if same:
                drop.add(max(same, key=lambda k: min(words[k]["end"], it["end"]) - max(words[k]["start"], it["start"])))
    out = []
    spans = cuts(clip)
    for k, w in enumerate(words):
        if k in drop:
            continue
        s, e = w["start"], w["end"]
        for a, b in spans:
            if e <= a or s >= b:
                continue
            if max(a - s, e - b) < 0.04:  # läge ganz im Schnitt, ist aber kein Füllwort: an den Rand der näheren Seite
                s, e = (a - 0.08, a) if (s + e) / 2 < (a + b) / 2 else (b, b + 0.08)
            elif a - s >= e - b:
                e = a
            else:
                s = b
        out.append(w if (s, e) == (w["start"], w["end"]) else {**w, "start": s, "end": e})
    return out


def subtract(pieces: list[dict], clip: dict, words: list[dict]) -> list[dict]:
    """Schnitte aus den Clip-Stücken herausnehmen. Reste ohne Wort (z. B. Atmer zwischen Ähm und Pause) fallen weg."""
    spans = cuts(clip)
    if not spans:
        return pieces
    out = []
    for p in pieces:
        if p["src"] != "main":
            out.append(p)
            continue
        cur, parts = p["start"], []
        for a, b in spans:
            if b <= cur or a >= p["end"]:
                continue
            parts.append((cur, a))
            cur = b
        parts.append((cur, p["end"]))
        for a, b in parts:
            spoken = any(min(w["end"], b) - max(w["start"], a) > 0.03 for w in words)
            if b - a > (0.06 if spoken else 0.4):
                out.append({**p, "start": a, "end": b})
    return out if any(p["src"] == "main" for p in out) else pieces
