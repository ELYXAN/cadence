"""Transkript-Korrektur: Erkennungsfehler von Whisper (z. B. „Chiserei“ statt „Schießerei“, falsch geschriebene
Spielnamen) per KI im Satzzusammenhang finden und ausbessern – bevor Untertitel daraus werden.

Ablage im Job-Ordner:
  transcript.orig.json – unverändertes Whisper-Ergebnis (wird beim ersten Mal angelegt)
  korrekturen.json     – {"geprueft": [[start, end], …], "items": [{id, falsch, richtig, kontext, grund, quelle, at, stelle?}]}
                         stelle = Startzeit: gilt nur für genau dieses Vorkommen; richtig "" = Wort entfernen
  transcript.json      – Original + alle Korrekturen (wird bei jeder Änderung neu erzeugt)

So bleibt jede Korrektur einzeln rückgängig zu machen; Wortzeiten bleiben erhalten (Ersatz im selben Zeitfenster).
"""
from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path

from . import llm
from .textmatch import find_phrase, norm as _norm

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["korrekturen"],
    "properties": {
        "korrekturen": {
            "type": "array",
            "description": "Nur eindeutige Erkennungsfehler; leer, wenn alles stimmt",
            "items": {
                "type": "object", "additionalProperties": False,
                "required": ["falsch", "richtig", "kontext", "grund"],
                "properties": {
                    "falsch": {"type": "string", "description": "Das falsch erkannte Wort/die Wörter, GENAU wie im Transkript (1-3 Wörter)"},
                    "richtig": {"type": "string", "description": "Korrekte Schreibweise"},
                    "kontext": {"type": "string", "description": "4-8 Wörter WÖRTLICH aus dem Transkript, die das falsche Wort enthalten"},
                    "grund": {"type": "string", "description": "Sehr kurz, z. B. 'Schießerei – Hörfehler', 'Spielname'"},
                },
            },
        },
    },
}

PROMPT = """Du prüfst automatisch erzeugte Untertitel (Whisper-Spracherkennung) eines deutschen Gaming-Podcasts:
Streamer Kilodawe, Thema Trophy Hunting / PlayStation-Trophäen, Gäste, Chat. Finde ERKENNUNGSFEHLER – Wörter, die
im Satzzusammenhang offensichtlich falsch gehört wurden – und gib die richtige Schreibweise an. Beispiele:
- „Chiserei“ → „Schießerei“, „Platin Trophäe“ bleibt (nur Schreibstil), „Bio Shock“ → „BioShock“
- falsch geschriebene Spiel-, Firmen- oder Personennamen (z. B. „Elten Ring“ → „Elden Ring“, „Fromsoftware“ → „FromSoftware“)
Nicht ändern: Umgangssprache, Dialekt, Füllwörter, Grammatik des Sprechers, Satzzeichen, englische Begriffe, die
richtig sind. Im Zweifel NICHT korrigieren. Feld „falsch“ exakt wie im Transkript.

Transkripte der Clips:
{texte}

Antworte ausschließlich im JSON-Format."""


def _paths(job_dir: Path) -> tuple[Path, Path, Path]:
    return job_dir / "transcript.json", job_dir / "transcript.orig.json", job_dir / "korrekturen.json"


def load(job_dir: Path) -> dict:
    f = _paths(job_dir)[2]
    data = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    return {"geprueft": data.get("geprueft") or [], "items": data.get("items") or []}


def _save(job_dir: Path, data: dict) -> None:
    _paths(job_dir)[2].write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")


def original(job_dir: Path) -> dict:
    tr, orig, _ = _paths(job_dir)
    if not orig.exists():
        shutil.copy2(tr, orig)
    return json.loads(orig.read_text(encoding="utf-8"))


def _bereich(words: list[dict], item: dict) -> tuple[float, float] | None:
    """Zeitbereich, in dem die Korrektur gilt: gespeichert, sonst rund um die Kontextstelle."""
    if item.get("bereich"):
        return tuple(item["bereich"])
    hit = find_phrase(words, item.get("kontext") or item["falsch"])
    return (hit[0] - 45, hit[1] + 45) if hit else None


def _apply_one(words: list[dict], item: dict) -> float | None:
    """Ersetzt alle Vorkommen von `falsch` durch `richtig` im Bereich der Korrektur (Wortzeiten bleiben).
    Liefert die Startzeit des ersten Ersatzes oder None."""
    target = [t for t in (_norm(x) for x in item["falsch"].split()) if t]
    rng = _bereich(words, item) if target else None
    if not rng:
        return None
    a, b = rng
    n, first_t, i = len(target), None, 0
    stelle = item.get("stelle")
    while i <= len(words) - n:
        w0 = words[i]
        here = abs(w0["start"] - stelle) < 0.02 if stelle is not None else a - 0.5 <= w0["start"] <= b + 0.5
        if here and [_norm(words[i + k]["word"]) for k in range(n)] == target:
            last = words[i + n - 1]
            tail = last["word"][len(last["word"].rstrip(",.;:!?")):]  # Satzzeichen am Ende behalten
            new = item["richtig"].split()  # leer = Wort entfernen
            t0, t1 = w0["start"], last["end"]
            step = (t1 - t0) / max(len(new), 1)
            repl = [{"start": round(t0 + k * step, 3), "end": round(t0 + (k + 1) * step, 3), "word": wd,
                     "korrigiert": True} for k, wd in enumerate(new)]
            if repl and repl[-1]["word"][-1] not in ",.;:!?":  # eigenes Satzzeichen ersetzt das alte
                repl[-1]["word"] += tail
            words[i:i + n] = repl
            first_t = t0 if first_t is None else first_t
            i += len(repl)
        else:
            i += 1
    return first_t


def rebuild(job_dir: Path) -> dict:
    """transcript.json = Original + alle Korrekturen. Segmente behalten ihre Grenzen."""
    tr = original(job_dir)
    data = load(job_dir)
    words = [dict(w, _seg=si) for si, s in enumerate(tr["segments"]) for w in s["words"]]
    for item in data["items"]:
        at = _apply_one(words, item)
        if at is not None:
            item["at"] = round(at, 2)
            item["ok"] = True
        else:
            item["ok"] = False
    # Wörter zurück in ihre Segmente (Ersatzwörter erben das Segment über die Startzeit)
    segs = tr["segments"]
    counts = [len(s["words"]) for s in segs]
    for s in segs:
        s["words"] = []
    si = 0
    for w in words:
        seg = w.pop("_seg", None)
        if seg is not None:
            si = seg
        else:
            while si + 1 < len(segs) and w["start"] >= segs[si + 1]["start"]:
                si += 1
            seg = si
        segs[seg]["words"].append(w)
    for s, before in zip(segs, counts):
        if len(s["words"]) != before or any(w.get("korrigiert") for w in s["words"]):
            s["text"] = " ".join(w["word"] for w in s["words"])
    _paths(job_dir)[0].write_text(json.dumps(tr, ensure_ascii=False, indent=1), encoding="utf-8")
    _save(job_dir, data)
    return data


def _covered(data: dict, clip: dict) -> bool:
    return any(a <= clip["start"] + 0.5 and b >= clip["end"] - 0.5 for a, b in data["geprueft"])


def check_clips(job_dir: Path, clips: list[dict], backend: str = "claude", model: str | None = None,
                force: bool = False, log=print) -> list[dict]:
    """KI prüft die Clips (ein Aufruf für alle noch ungeprüften). Liefert die neuen Korrekturen."""
    data = load(job_dir)
    todo = [c for c in clips if c.get("status") != "verworfen" and (force or not _covered(data, c))]
    if not todo:
        return []
    words = [w for s in original(job_dir)["segments"] for w in s["words"]]
    texte = "\n\n".join(
        f"[Clip {c['id']}] " + " ".join(w["word"] for w in words if c["start"] - 0.05 <= w["start"] <= c["end"] + 0.05)
        for c in todo)
    res = llm.ask(backend, PROMPT.format(texte=texte), SCHEMA, model=model)
    data = load(job_dir)  # neu lesen: der User kann während der KI-Prüfung von Hand korrigiert haben
    known = {(_norm(i["falsch"]), _norm(i.get("kontext", ""))) for i in data["items"]}
    new = []
    for k in res.get("korrekturen") or []:
        falsch, richtig = str(k.get("falsch") or "").strip(), str(k.get("richtig") or "").strip()
        if not falsch or not richtig or _norm(falsch) == _norm(richtig) and falsch == richtig:
            continue
        key = (_norm(falsch), _norm(k.get("kontext", "")))
        if key in known:
            continue
        known.add(key)
        hit = find_phrase(words, k.get("kontext") or falsch)
        clip = next((c for c in todo if hit and c["start"] - 1 <= hit[0] <= c["end"] + 1), None)
        bereich = [round(clip["start"], 2), round(clip["end"], 2)] if clip else (
            [round(hit[0] - 45, 2), round(hit[1] + 45, 2)] if hit else None)
        if not bereich or any(_norm(x["falsch"]) == _norm(falsch) and x["richtig"] == richtig
                              and x.get("bereich") == bereich for x in data["items"] + new):
            continue
        new.append({"id": uuid.uuid4().hex[:8], "falsch": falsch, "richtig": richtig, "bereich": bereich,
                    "kontext": str(k.get("kontext") or "").strip(), "grund": str(k.get("grund") or "").strip()[:80],
                    "quelle": "ki"})
    data["items"] += new
    data["geprueft"] += [[round(c["start"], 2), round(c["end"], 2)] for c in todo]
    _save(job_dir, data)
    rebuild(job_dir)
    log(f"Untertitel geprüft ({len(todo)} Clips): {len(new)} Korrektur(en)"
        + (": " + ", ".join(f"{i['falsch']} → {i['richtig']}" for i in new[:6]) if new else ""))
    return new


def add(job_dir: Path, falsch: str, richtig: str, bereich: tuple[float, float], kontext: str = "",
        stelle: float | None = None) -> dict:
    """Eigene Korrektur: alle Vorkommen im Bereich (dem Clip) oder mit `stelle` (Startzeit) nur dieses eine."""
    falsch, richtig = falsch.strip(), richtig.strip()
    if not falsch or (not richtig and stelle is None):
        raise ValueError("Bitte falsches und richtiges Wort angeben.")
    data = load(job_dir)
    item = {"id": uuid.uuid4().hex[:8], "falsch": falsch, "richtig": richtig, "kontext": kontext.strip(),
            "grund": "von Hand", "quelle": "hand", "bereich": [round(bereich[0], 2), round(bereich[1], 2)]}
    if stelle is not None:
        item["stelle"] = round(float(stelle), 3)
    data["items"].append(item)
    _save(job_dir, data)
    data = rebuild(job_dir)
    item = next(i for i in data["items"] if i["id"] == item["id"])
    if not item.get("ok"):
        data["items"] = [i for i in data["items"] if i["id"] != item["id"]]
        _save(job_dir, data)
        rebuild(job_dir)
        raise ValueError(f"„{falsch}“ kommt in diesem Clip nicht vor.")
    return item


def remove(job_dir: Path, item_id: str) -> None:
    data = load(job_dir)
    data["items"] = [i for i in data["items"] if i["id"] != item_id]
    _save(job_dir, data)
    rebuild(job_dir)


def for_clip(job_dir: Path, clip: dict) -> dict:
    data = load(job_dir)
    items = [i for i in data["items"] if i.get("bereich") and i["bereich"][0] <= clip["end"] and i["bereich"][1] >= clip["start"]]
    return {"geprueft": _covered(data, clip), "items": items}
