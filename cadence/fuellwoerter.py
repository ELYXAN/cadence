"""Ähms, Füllwörter und Doppeltes finden und aus dem Clip schneiden.

Das normale Transkript hilft hier nicht: Whisper lässt „ähm“ meist weg. `find` hört den Clip deshalb noch einmal ab, mit einem
Prompt voller Ähms, dann schreibt das Modell sie mit. Schnittkanten liegen an der leisesten Stelle zwischen den Nachbarwörtern.

Am Clip gespeichert: clip["fueller"] = {"start", "end" (abgehörter Bereich), "items": [...]}, je Fund:
  text, art       – "laut" (ähm), "wort" (halt, quasi, …) oder "doppelt" (und und; auch neu angesetzte Sätze: „gestern habe ich … gestern habe ich mich“)
  start, end      – Schnitt im QUELLVIDEO (Sekunden)
  aktiv           – wird herausgeschnitten; von selbst an sind Ähms („mhm“ nicht) und Neuansätze ab zwei Wörtern (`_restarts`), bei Wörtern kann sich der Sinn ändern
  vor, nach       – Nachbarwörter für die Anzeige
render.edit_list zieht die aktiven Schnitte ab, words_for passt die Untertitel an – für Renderer und Live-Vorschau gleich.
"""
from __future__ import annotations

import re
import threading
import uuid

import numpy as np

from . import config, gpu

ARTEN = ("laut", "wort", "doppelt")
PROMPT = "Ähm, also, äh, ich hab, ich hab halt, ähm, öh, hm, so sozusagen, äh, das gemacht. Und, ähm, ja, äh, genau."
LAUT = re.compile(r"(ä+h*m*|ö+h*m*|e+h+m+|h+m+|m+h*m+|u+h+m*|ä+hh*)")
WORTE = {"halt", "quasi", "sozusagen", "irgendwie", "eigentlich", "praktisch", "also", "genau", "ne", "nä", "ey", "naja"}
NUR_ALLEIN = {"ja", "so", "gut", "okay"}      # nur als Einschub zwischen Satzzeichen, sonst gehören sie zum Satz
PHRASEN = (("weißt", "du"), ("ich", "sag", "mal"), ("sag", "ich", "mal"), ("wie", "gesagt"))
MAX_ANLAUF, MAX_PAUSE = 8, 3.0                # Neuansatz: höchstens so viele Wörter, höchstens so viele Sekunden bis zum zweiten Anlauf
GLEICH = {"habe": "hab", "is": "ist", "ne": "eine", "nen": "einen", "n": "ein"}   # im zweiten Anlauf oft anders geschrieben
# Endet der erste Anlauf damit, ist der Satz abgebrochen, auch wenn Whisper einen Punkt dahinter setzt
OFFEN = set("""ich wir der die das den dem ein eine einen einem einer mein meine und oder aber dass weil wenn ob als wie mit in im zu zum zur von vom für auf an am
bei hab habe""".split())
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
            items.append({"id": str(i.get("id") or uuid.uuid4().hex[:8])[:16], "text": str(i.get("text") or "")[:120], "art": i["art"],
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

    audio = read_audio(video, a, b, sr=SR, track=track).mean(axis=1)
    with _lock:
        model, _ = gpu.whisper(config.DEFAULT_WHISPER_MODEL)

        def hear(x: float, y: float) -> list[dict]:
            segs, _ = model.transcribe(audio[int((x - a) * SR):int((y - a) * SR)], language=config.DEFAULT_LANGUAGE, initial_prompt=PROMPT, beam_size=5,
                                       word_timestamps=True, condition_on_previous_text=False, vad_filter=False)
            return [{"word": w.word.strip(), "start": x + float(w.start), "end": x + float(w.end)} for s in segs for w in (s.words or []) if w.word.strip()]

        db, out = _loudness(audio), []
        for x, y in _chunks(words, a, b):
            out += _hear_again(hear(x, y), db, a, y, hear)
    return out, audio


def _loudness(audio: np.ndarray) -> np.ndarray:
    """dB je 10 ms."""
    n = SR // 100
    f = audio[: len(audio) // n * n].reshape(-1, n)
    return 20 * np.log10(np.sqrt((f ** 2).mean(axis=1)) + 1e-9)


def _level(db: np.ndarray) -> float:
    """Ab hier zählt es als Stimme."""
    return float(np.percentile(db, 90)) - 22 if len(db) else 0.0


def _after_pause(db: np.ndarray, loud: float, lo: float, hi: float) -> float:
    """Ende der längsten Stille zwischen lo und hi, knapp vor dem nächsten Ton (auch vor einem leisen); 0, wenn es keine gibt.
    Whisper dehnt das erste Wort des zweiten Anlaufs oft über die Pause davor."""
    i, j = max(0, int(lo * 100)), max(0, int(hi * 100))
    best, run = (0, 0), 0
    for k, on in enumerate(db[i:j] > loud):
        run = 0 if on else run + 1
        best = max(best, (run, i + k + 1))
    n, end = best
    if n < 15:
        return 0.0
    still = db[end - n:end]
    return (end - n + int(np.flatnonzero(still <= np.percentile(still, 25) + 6)[-1]) + 1) / 100 - 0.04


def _swallowed(ws: list[dict], db: np.ndarray, a0: float) -> tuple[int, float, float] | None:
    """Setzt jemand neu an, schreibt Whisper oft nur einen Anlauf und dehnt dafür ein Wort über Pause und zweiten Anlauf.
    Liefert die erste solche Stelle: (Wort, Pause von, bis)."""
    speech = db > _level(db)
    for n, w in enumerate(ws):
        i, j = max(0, int((w["start"] - a0) * 100)), int((w["end"] - a0) * 100)
        part = speech[i:j]
        if part.sum() < 25 + 5 * len(norm(w["word"])):   # so lang kann das Wort selbst sein
            continue
        run = 0
        for k, on in enumerate(part):
            if on and run >= 18 and part[k:].sum() >= 20:
                return n, a0 + (i + k - run) / 100, a0 + (i + k) / 100
            run = 0 if on else run + 1
    return None


def _hear_again(ws: list[dict], db: np.ndarray, a0: float, y: float, hear) -> list[dict]:
    """Verschluckte Anläufe nachholen: ab der Pause noch einmal abhören. Zählt nur, wenn dort wirklich ein Neuansatz steht."""
    done: list[dict] = []
    for _ in range(3):   # auf dem Prozessor dauert jedes Abhören, also nicht endlos
        hit = _swallowed(ws, db, a0)
        if not hit:
            break
        n, p, q = hit
        first = ws[:n + 1] if p - ws[n]["start"] > 0.12 else ws[:n]
        first = [{**w, "end": min(w["end"], p)} for w in first]
        again = hear(max(a0, q - 0.06), y)
        if any(i < len(first) <= j for i, j, _k, _s in _restarts(first + again)):
            done, ws = done + first, again
        else:   # nur eine normale Pause: alles lassen und dahinter weitersuchen
            done, ws = done + ws[:n + 1], ws[n + 1:]
    return done + ws


def find(video, words: list[dict], start: float, end: float, track=None) -> dict:
    """words: normales Transkript (für die Stückelung). Liefert den Wert für clip["fueller"]."""
    a0, b0 = max(0.0, start - 0.3), end + 0.3
    near = [w for w in words if a0 <= w["start"] < b0]
    heard, audio = _listen(video, near, a0, b0, track)
    items = pick(heard, _loudness(audio), a0)
    for i in items:
        if i["art"] == "doppelt" and i["start"] < start < i["end"] - 0.06:   # Neuansatz gleich zu Beginn: die Kante liegt knapp vor dem Clip
            i["start"] = round(start, 3)
    return {"start": round(start, 2), "end": round(end, 2), "items": [i for i in items if start <= i["start"] and i["end"] <= end]}


def _key(w: str) -> str:
    n = norm(w)
    return GLEICH.get(n, n)


def _times(ks: list[str], p: int, q: int) -> int:
    """Wie oft stehen die q Wörter ab p direkt hintereinander?"""
    n = 1
    while ks[p:p + q] == ks[p + n * q:p + (n + 1) * q]:
        n += 1
    return n


def _restarts(ws: list[dict]) -> list[tuple[int, int, int, bool]]:
    """Sätze, die zweimal angesetzt werden: (erstes Wort, Anfang des zweiten Anlaufs, Wörter, sicher). Ähms dazwischen stören nicht.
    Unsicher und damit nur ein Vorschlag: ganze Sätze (Echo, zweiter Sprecher) und Wiederholungen am Satzende (Betonung: „nie wieder, nie wieder.“)."""
    idx = [i for i, w in enumerate(ws) if norm(w["word"]) and not is_sound(w["word"])]
    ks, out, p = [_key(ws[i]["word"]) for i in idx], [], 0
    while p < len(idx):
        loop = next((q * n for q in range(2, 5) for n in [_times(ks, p, q)] if n >= 4), 0)
        if loop:   # so oft setzt niemand neu an: Whisper hat sich verhakt
            p += loop
            continue
        for k in range(min(MAX_ANLAUF, (len(idx) - p) // 2), 1, -1):
            last, again = ws[idx[p + k - 1]], ws[idx[p + k]]
            if ks[p:p + k] != ks[p + k:p + 2 * k] or len(set(ks[p:p + k])) == 1 or again["start"] - last["end"] > MAX_PAUSE:
                continue
            a, b = last["word"].strip(), ws[idx[p + 2 * k - 1]]["word"].strip()
            broken = a[-1:] not in ".!?" or a.endswith("..") or (a[-1:] == "." and ks[p + k - 1] in OFFEN)
            out.append((idx[p], idx[p + k], k, broken and (b[-1:] not in ".!?" or b.endswith("..")) and p + 2 * k < len(idx)))
            p += k   # der zweite Anlauf kann selbst wieder abgebrochen sein
            break
        else:
            p += 1
    return out


def pick(ws: list[dict], db: np.ndarray, a0: float) -> list[dict]:
    """Gehörte Wörter + Lautstärke → Funde mit Schnittkanten."""
    loud = _level(db)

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

    for i, j, k, sure in _restarts(ws):   # vor den Ähms: was zwischen den Anläufen liegt, geht mit weg
        prev = ws[i - 1]["end"] if i else a0
        a = quietest(max(prev - 0.02, ws[i]["start"] - 0.08), ws[i]["start"] + 0.04)
        b = quietest(max(ws[j - 1]["end"] - 0.02, ws[j]["start"] - 0.12), ws[j]["start"] + 0.03)
        b = max(b, _after_pause(db, loud, ws[j - 1]["end"] - 0.1 - a0, ws[j]["end"] - 0.1 - a0) + a0)
        if b - a < 0.08 * k or (db[max(0, int((a - a0) * 100)):int((b - a0) * 100)] > loud).sum() < 5 * k:   # zu wenig Ton für so viele Wörter: erfunden
            continue
        used.update(range(i, j))
        out.append({"id": uuid.uuid4().hex[:8], "text": " ".join(w["word"].strip(" ,.;:!?") for w in ws[i:j]), "art": "doppelt", "start": round(a, 3), "end": round(b, 3),
                    "aktiv": sure, "vor": " ".join(w["word"] for w in ws[max(0, i - 3):i]), "nach": " ".join(w["word"] for w in ws[j:j + k + 1])})
    for i, n in enumerate(ns):
        if is_sound(n):
            add(i, 1, "laut")
    for i in range(len(ns)):
        for p in PHRASEN:
            if tuple(ns[i:i + len(p)]) == p:
                add(i, len(p), "wort")
        if ns[i] and ns[i:i + 1] == ns[i + 1:i + 2] and ws[i + 1]["start"] - ws[i]["end"] < 1:  # „und und“
            add(i, 1, "doppelt")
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


def _first_of_two(words: list[dict], drop: set, it: dict) -> list[int]:
    """Stehen beide Anläufe im Transkript, die Wörter des ersten (die Zeiten dort weichen vom Abgehörten etwas ab)."""
    want = [_key(t) for t in it["text"].split() if not is_sound(t)]
    live, n = [k for k, w in enumerate(words) if k not in drop and abs(w["start"] - it["start"]) < 3 + it["end"] - it["start"] and norm(w["word"])], len(want)
    ks = [_key(words[k]["word"]) for k in live]
    hits = [p for p in range(len(live)) if ks[p:p + n] == want == ks[p + n:p + 2 * n] and abs(words[live[p]]["start"] - it["start"]) < 1.5]
    best = min(hits, key=lambda p: abs(words[live[p]]["start"] - it["start"]), default=None)
    return [] if best is None else live[best:best + n]


def words_for(clip: dict, words: list[dict]) -> list[dict]:
    """Untertitelwörter ohne die herausgeschnittenen; Nachbarn, deren Zeiten in den Schnitt ragen, werden gekürzt statt verschluckt."""
    from .handschnitt import restored

    items = [i for i in active(clip) if not restored(clip, i)]
    if not items:
        return words
    drop, moved = set(), {}
    for it in items:
        mine = []
        targets = [norm(t) for t in it["text"].split()]
        if it["art"] == "doppelt":
            both = _first_of_two(words, drop, it)
            if both:
                drop.update(both)
                continue
        close = [k for k, w in enumerate(words) if w["end"] > it["start"] - 0.25 and w["start"] < it["end"] + 0.25 and k not in drop]
        for t in targets:
            same = [k for k in close if k not in drop and (is_sound(words[k]["word"]) if it["art"] == "laut" else norm(words[k]["word"]) == t)]
            if same:
                hit = max(same, key=lambda k: min(words[k]["end"], it["end"]) - max(words[k]["start"], it["start"]))
                drop.add(hit)
                mine.append(hit)
        if it["art"] == "doppelt":   # Das normale Transkript kennt oft nur einen der beiden Anläufe. Dann gehören seine Wörter zum zweiten.
            until = it["end"] + 1 + 0.6 * len(targets)
            only = [k for k in mine if not any(j not in drop and _key(words[j]["word"]) == _key(words[k]["word"]) and words[j]["start"] < until for j in range(k + 1, len(words)))]
            if only:
                nxt = next((w["start"] for w in words[max(only) + 1:] if w["start"] > it["end"] + 0.05), it["end"] + 0.3 * len(only))
                step = min(0.4, (nxt - it["end"]) / len(only))
                for n, k in enumerate(sorted(only)):
                    drop.discard(k)
                    moved[k] = {**words[k], "start": it["end"] + n * step, "end": it["end"] + (n + 1) * step}
    out = []
    spans = cuts(clip)
    for k, w in enumerate(words):
        if k in drop:
            continue
        w = moved.get(k, w)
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


def subtract(pieces: list[dict], spans: list[tuple[float, float]], words: list[dict]) -> list[dict]:
    """Schnitte aus den Clip-Stücken herausnehmen. Reste ohne Wort (z. B. Atmer zwischen Ähm und Pause) fallen weg."""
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
