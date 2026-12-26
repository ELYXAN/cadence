"""Tonauswertung: findet emotionale Momente, die im reinen Text untergehen.

Pro Transkript-Segment wird gemessen:
- Stimmlautstärke: Energie im Sprachband (300–3400 Hz) relativ zum typischen Pegel des Videos.
  Das Sprachband dämpft Spielmusik und Effekte. Relativwerte machen es unabhängig von der
  Aufnahmelautstärke.
- Spitzen: das 95. Perzentil innerhalb des Segments (Schreien, Jubeln).
- Sprechtempo: Wörter pro Sekunde relativ zum Median (aufgeregtes Schnellsprechen).
- Lachen und Ausrufe: mit einem Audio-Modell (audio_events.py) und aus dem Transkript ("haha", "(lacht)", "!", GROSSBUCHSTABEN).

Daraus entsteht ein Energiewert 0–1 pro Segment. Claude bekommt Markierungen wie [laut], [sehr laut],
[schnell], [Lachen] direkt im Transkript, dazu eine Liste der energiereichsten Abschnitte.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import audio_events

SR = 16000
FRAME = 800            # 50 ms
BAND = (300, 3400)     # Sprachband
LOUD_DB, VERY_LOUD_DB = 6.0, 10.0
FAST_RATIO = 1.35
WINDOW_SEC = 20.0      # Fenster für Top-Momente
TOP_MOMENTS = 12

_LAUGH = re.compile(r"\b(ha(ha)+|hah(a)+|hehe+|hihi+|lol)\b|\((lacht|lachen|gelächter)\)|\*lacht\*|\[lachen\]", re.I)
_CAPS = re.compile(r"\b[A-ZÄÖÜ]{3,}\b")


def _band_db(audio: np.ndarray) -> np.ndarray:
    """dB-Pegel im Sprachband pro 50-ms-Frame."""
    n = len(audio) // FRAME
    frames = audio[: n * FRAME].reshape(n, FRAME) * np.hanning(FRAME).astype(np.float32)
    db = np.empty(n, dtype=np.float32)
    freqs = np.fft.rfftfreq(FRAME, 1 / SR)
    band = (freqs >= BAND[0]) & (freqs <= BAND[1])
    for i in range(0, n, 4096):  # blockweise, damit lange Videos wenig Speicher brauchen
        spec = np.abs(np.fft.rfft(frames[i:i + 4096], axis=1)) ** 2
        db[i:i + 4096] = 10 * np.log10(spec[:, band].sum(axis=1) + 1e-10)
    return db


# Schwellen für das Audio-Modell. Bei gleichzeitiger Sprache und Musik liefert es nur niedrige
# Wahrscheinlichkeiten, aber deutliche Spitzen. Deshalb relativ zum Video: die stärksten ~3 %
# der Fenster, mindestens aber MIN_P (an fünf Podcast-Folgen und einem Let's Play kalibriert).
EVENT_MIN_P = {"Lachen": 0.15, "Ausruf": 0.2}
EVENT_TOP_PERCENT = 3.0
EVENTS_VERSION = 3  # erhöhen, wenn sich Gruppen oder Schwellen ändern → Cache wird neu berechnet


def event_thresholds(events: dict | None) -> dict:
    if not events:
        return {}
    return {g: max(mn, float(np.percentile(events.get(g) or [0], 100 - EVENT_TOP_PERCENT)))
            for g, mn in EVENT_MIN_P.items()}


def analyze(audio: np.ndarray, transcript: dict, events: dict | None = None) -> dict:
    db = _band_db(audio)
    segs = transcript["segments"]
    if not segs or db.size == 0:
        return {"segments": [], "top": []}

    def frames_of(a: float, b: float) -> np.ndarray:
        return db[int(a * SR / FRAME): max(int(b * SR / FRAME), int(a * SR / FRAME) + 1)]

    # Referenzpegel: Median der Frames, in denen gesprochen wird
    speech = np.concatenate([frames_of(w["start"], w["end"]) for s in segs for w in s["words"]] or [db])
    ref = float(np.median(speech))

    rates = [len(s["words"]) / max(s["end"] - s["start"], 0.3) for s in segs if s["words"]]
    med_rate = float(np.median(rates)) if rates else 2.5

    raw = []
    for s in segs:
        f = frames_of(s["start"], s["end"])
        raw.append((float(np.median(f)) if f.size else ref, float(np.percentile(f, 95)) if f.size else ref))
    # Relativ zum typischen Segment dieses Videos: passt sich an jede Aufnahme an
    med_level = float(np.median([r[0] for r in raw]))
    med_peak = float(np.median([r[1] for r in raw]))

    thr = event_thresholds(events)
    out = []
    for s, (lv, pk) in zip(segs, raw):
        level, peak = lv - med_level, pk - med_peak
        rate = len(s["words"]) / max(s["end"] - s["start"], 0.3)
        text = s["text"]
        ev = audio_events.segment_scores(events, s["start"], s["end"]) if events else {}
        text_laugh = bool(_LAUGH.search(text))
        laugh = text_laugh or ev.get("Lachen", 0.0) >= thr.get("Lachen", 9)
        outburst = ev.get("Ausruf", 0.0) >= thr.get("Ausruf", 9)
        exclaim = text.count("!") + len(_CAPS.findall(text))
        energy = (0.45 * np.clip((level - 2) / 10, 0, 1)
                  + 0.25 * np.clip((peak - 1) / 5, 0, 1)
                  + 0.15 * np.clip((rate / med_rate - 1) / 0.6, 0, 1)
                  + 0.10 * min(exclaim, 3) / 3
                  + (0.30 if laugh else 0.0)
                  + (0.20 if outburst else 0.0))
        tags = []
        if level >= VERY_LOUD_DB:
            tags.append("sehr laut")
        elif level >= LOUD_DB:
            tags.append("laut")
        if rate >= FAST_RATIO * med_rate and len(s["words"]) >= 4:
            tags.append("schnell")
        if laugh:
            tags.append("Lachen")
        if outburst:
            tags.append("Ausruf")
        out.append({"start": s["start"], "end": s["end"], "peak_db": round(peak, 1), "level_db": round(level, 1),
                    "rate": round(rate, 2), "energy": round(float(min(energy, 1.0)), 3), "tags": tags,
                    "events": {k: round(v, 2) for k, v in ev.items()}})
    return {"reference_db": round(ref, 1), "median_rate": round(med_rate, 2), "segments": out,
            "top": top_moments(out), "events_version": EVENTS_VERSION if events else None}


def top_moments(feats: list[dict], window: float = WINDOW_SEC, n: int = TOP_MOMENTS) -> list[dict]:
    """Die energiereichsten, sich nicht überschneidenden Abschnitte (gleitendes Fenster)."""
    if not feats:
        return []
    end_total = feats[-1]["end"]
    cands = []
    t = 0.0
    while t < end_total:
        inside = [f for f in feats if f["end"] > t and f["start"] < t + window]
        if inside:
            weights = [min(f["end"], t + window) - max(f["start"], t) for f in inside]
            mean = sum(f["energy"] * w for f, w in zip(inside, weights)) / max(sum(weights), 1e-6)
            peak = max(inside, key=lambda f: f["energy"])
            cands.append({"start": round(t, 1), "end": round(t + window, 1), "energy": round(mean, 3),
                          "peak_db": max(f["peak_db"] for f in inside),
                          "tags": _merge_tags(f["tags"] for f in inside), "peak_at": peak["start"]})
        t += window / 4
    picked: list[dict] = []
    for c in sorted(cands, key=lambda c: -c["energy"]):
        if c["energy"] < 0.25:
            break
        if all(c["end"] <= p["start"] or c["start"] >= p["end"] for p in picked):
            picked.append(c)
        if len(picked) >= n:
            break
    return sorted(picked, key=lambda c: c["start"])


def _merge_tags(tag_lists) -> list[str]:
    tags = {t for tl in tag_lists for t in tl}
    if "sehr laut" in tags:
        tags.discard("laut")
    order = ["sehr laut", "laut", "schnell", "Lachen", "Ausruf"]
    return [t for t in order if t in tags]


def load_or_analyze(video: Path, transcript: dict, cache: Path, log=print, track=None, progress=None) -> dict:
    """Tonauswertung inkl. Audio-Modell; Ergebnisse werden im Job zwischengespeichert."""
    if cache.exists():
        cached = json.loads(cache.read_text(encoding="utf-8"))
        if cached.get("events_version") == EVENTS_VERSION:
            return cached
    from .transcribe import load_audio

    log("Tonauswertung: suche laute, schnelle und lachende Momente …")
    audio = load_audio(video, SR, track=track)
    events = None
    events_file = cache.with_name("audio_events.json")
    if events_file.exists():
        events = json.loads(events_file.read_text(encoding="utf-8"))
        if events.get("modell") != audio_events.MODEL[0]:  # mit einem früheren Modell erkannt
            events = None
    if events is None:
        try:
            events = audio_events.detect(audio, log=log, progress=progress)
            events_file.write_text(json.dumps(events), encoding="utf-8")
        except Exception as exc:  # z. B. beim ersten Mal ohne Internet → ohne weitermachen, beim nächsten Mal neu versuchen
            log(f"  Audio-Modell nicht nutzbar ({type(exc).__name__}: {exc}). Lachen wird diesmal nur aus dem Text erkannt.")
    feats = analyze(audio, transcript, events)
    cache.write_text(json.dumps(feats, ensure_ascii=False), encoding="utf-8")
    count = lambda tag: sum(tag in s["tags"] for s in feats["segments"])  # noqa: E731
    log(f"  {count('laut') + count('sehr laut')} laute Segmente, {count('Lachen')} mit Lachen, "
        f"{count('Ausruf')} mit Ausrufen, {len(feats['top'])} Top-Momente")
    return feats


def clip_energy(feats: dict | None, start: float, end: float) -> dict | None:
    """Energie eines Clips (0–100) und lautester Moment, für die Anzeige."""
    if not feats:
        return None
    inside = [f for f in feats["segments"] if f["end"] > start and f["start"] < end]
    if not inside:
        return None
    dur = [min(f["end"], end) - max(f["start"], start) for f in inside]
    mean = sum(f["energy"] * d for f, d in zip(inside, dur)) / max(sum(dur), 1e-6)
    top = max(inside, key=lambda f: f["energy"])
    return {"energie": int(round(mean * 100)), "spitze": int(round(top["energy"] * 100)),
            "spitze_bei": round(max(top["start"] - start, 0.0), 1)}


def _lively(segments: list[dict], start: float, end: float) -> float:
    """Wie lebhaft ein Abschnitt ist: halb der Durchschnitt, halb sein stärkstes Viertel. Lachen und Ausrufe zählen auch, wenn sie leise sind."""
    parts = sorted(((max(f["energy"], 0.6) if {"Lachen", "Ausruf"} & set(f["tags"]) else f["energy"], min(f["end"], end) - max(f["start"], start))
                    for f in segments if f["end"] > start and f["start"] < end), reverse=True)
    total = sum(d for _, d in parts)
    if total <= 0:
        return 0.0
    left, top = total / 4, 0.0
    for e, d in parts:
        top += e * min(d, left)
        left -= min(d, left)
    return 0.5 * sum(e * d for e, d in parts) / total + 0.5 * top / (total / 4)


@lru_cache(maxsize=8)
def _video(path: str, stamp: int) -> tuple[list[dict], np.ndarray]:
    """Tonanalyse eines Videos und die Lebhaftigkeit aller seiner 30-Sekunden-Fenster als Maßstab."""
    segs = json.loads(Path(path).read_text(encoding="utf-8"))["segments"]
    last = segs[-1]["end"] if segs else 0
    return segs, np.array([_lively(segs, t, t + 30) for t in np.arange(0, max(last - 30, 1), 10)])


def clip_mood(cache: Path, start: float, end: float) -> dict | None:
    """Energie-Anzeige eines Clips: {"wert": 0–100 (lebhafter als so viel Prozent des Videos), "lachen", "ausruf", "laut": Anzahl der Stellen}."""
    try:
        segs, usual = _video(str(cache), cache.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError):
        return None
    inside = [f for f in segs if f["end"] > start and f["start"] < end]
    if not inside:
        return None

    def places(*tags: str) -> int:   # dicht aufeinander folgende Sätze sind eine Stelle
        n, last = 0, -9.0
        for f in inside:
            if set(tags) & set(f["tags"]):
                n += f["start"] - last > 1.5
                last = f["end"]
        return n

    return {"wert": round(100 * float((usual < _lively(segs, start, end)).mean())), "lachen": places("Lachen"), "ausruf": places("Ausruf"), "laut": places("laut", "sehr laut")}


def ton_line(feats: dict | None, start: float, end: float) -> str:
    """Ton eines Kandidaten in einer Zeile für die KI-Schlussrunde, z. B. „3x Lachen, 2x sehr laut, Energie 41 (Video im Schnitt 12)“."""
    ton = clip_energy(feats, start, end)
    if not ton:
        return ""
    tags = [t for f in feats["segments"] if f["end"] > start and f["start"] < end for t in f["tags"]]
    counts = [f"{tags.count(t)}x {t}" for t in ("Lachen", "Ausruf", "sehr laut", "laut", "schnell") if t in tags]
    usual = clip_energy(feats, feats["segments"][0]["start"], feats["segments"][-1]["end"])["energie"]
    if not counts:   # nichts melden: „keine Auffälligkeiten“ las die KI als Schwäche und zog ruhigen, starken Stellen Punkte ab
        return ""
    return ", ".join([*counts, f"Energie {ton['energie']} (Video im Schnitt {usual})"])
