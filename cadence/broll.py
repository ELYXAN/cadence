"""B-Roll: kurze Einblendungen (z. B. Gameplay-Szenen) an passenden Stellen eines Shorts.

Pro Clip eine Liste `clip["broll"]`, jede Einblendung:
  file       – Video auf der Platte (wird nicht kopiert) oder hochgeladenes Bild (save_image); None bei einem KI-Vorschlag ohne Material
  src_start  – Startpunkt im B-Roll-Video (Sekunden), dur – Länge der Einblendung
  at         – Zeitpunkt im QUELLVIDEO, an dem sie beginnt (aus der Textstelle `anchor`). Quellzeit statt Zeit im
               fertigen Short: Jump-Cuts verschieben die Short-Zeitachse, die Textstelle bleibt.
  vorab      – nur wenn sie im vorangestellten Einstieg beginnt: Sekunde im fertigen Short (dort gibt es keine
               eigene Quellzeit), sonst None. Ohne Einstieg beginnt sie dann ganz am Anfang.
  spur       – Ebene in der Zeitleiste (0 = unten); höhere liegen im Bild darüber. None = automatisch
  box, fit   – Platz im 9:16-Bild (relativ, wie bei Masken), "cover" füllt, "contain" passt ein
  volume     – Ton der Einblendung 0..1 (0 = stumm); wird auf Sprachlautstärke normiert und dann skaliert
  status     – "vorschlag" (KI, noch prüfen) oder "aktiv" (wird gerendert)
  platzhalter – Bildplatz der KI (bildplatz.py); ohne file nur in der Vorschau zu sehen, nie im fertigen Short
  anim, seite, klang, woosh – nur Bilder: Bewegung ("", "flug", "zoom"), Seite (-1 links, 1 rechts), Klang ("whoosh", "flip") und seine Lautstärke 0..1 (bildanim.py)
  spiel, szene, suche, grund – Angaben der KI (suche = Suchbegriff für YouTube)
  quelle_url, quelle_titel, quelle_kanal, quelle_start – Herkunft, wenn das Material per YouTube-Suche
               als Abschnitt geladen wurde (downloader.start_section); quelle_start = Sekunde im Original

Bild: in der Endmontage über das fertige Hochformat (nach Zooms, unter den Untertiteln), weich ein-/ausgeblendet.
Ton: nach der Pegelung der Stimme dazugemischt.
"""
from __future__ import annotations

import uuid
from pathlib import Path

import numpy as np

from . import bildanim, llm
from .config import DATA_DIR, OUT_H, OUT_W

FADE = 0.2
MAX_DUR = 300.0   # längste Einblendung in Sekunden (5 min, für Long-Form); bei Shorts kürzt das Clip-Ende
STATES = ("vorschlag", "aktiv")
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}


def is_image(file: str | None) -> bool:
    return bool(file) and Path(file).suffix.lower() in IMAGE_EXT


def save_image(name: str, data: bytes) -> Path:
    """Hochgeladenes Bild als PNG/JPG ablegen: richtig gedreht (Handyfotos), höchstens 2160 px, Transparenz bleibt."""
    import io
    import re

    from PIL import Image, ImageOps

    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
        im.load()
    except Exception:
        raise ValueError("Das Bild lässt sich nicht lesen. Möglich sind PNG, JPG und WebP.")
    im.thumbnail((2160, 2160))
    alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
    d = DATA_DIR / "uploads" / "bilder"
    d.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"[^\w\- ]", "_", Path(name).stem).strip()[:60] or "bild"
    out = d / f"{stem}_{uuid.uuid4().hex[:6]}{'.png' if alpha else '.jpg'}"
    im.convert("RGBA" if alpha else "RGB").save(out, **({} if alpha else {"quality": 93}))
    return out


def trim_image(file: str) -> dict | None:
    """Einfarbigen oder durchsichtigen Rand abschneiden (z. B. Fensterrest am Screenshot). Das Original bleibt liegen.

    Eine Randzeile zählt, wenn praktisch alle Pixel die Farbe der äußersten Zeile haben. None = kein Rand gefunden."""
    from PIL import Image

    with Image.open(file) as src:
        im = src.convert("RGBA" if src.mode in ("RGBA", "LA", "PA") or "transparency" in src.info else "RGB")
    a = np.asarray(im).astype(int)
    if a.shape[2] == 4:
        a = np.where(a[..., 3:] < 16, 0, a)  # Farbe unter Durchsichtigem ist egal

    def rim(lines) -> int:
        """Breite des Rands ab Zeile 0, samt zwei Pixeln weichem Übergang."""
        same = (abs(lines - np.median(lines[0], axis=0)).max(axis=2) <= 14).mean(axis=1) >= 0.98
        n = len(same) if same.all() else int(same.argmin())
        return n + 2 if n >= 3 else 0  # ein, zwei Pixel gehören meist zum Bild

    x0, y0, x1, y1 = 0, 0, a.shape[1], a.shape[0]
    for _ in range(3):  # nach dem Kürzen einer Seite kann eine andere einfarbig werden
        for side in range(4):
            part = a[y0:y1, x0:x1]
            n = rim((part.swapaxes(0, 1), part.swapaxes(0, 1)[::-1], part, part[::-1])[side])
            x0, x1, y0, y1 = x0 + n * (side == 0), x1 - n * (side == 1), y0 + n * (side == 2), y1 - n * (side == 3)
            if x1 - x0 < 16 or y1 - y0 < 16:
                return None  # (fast) einfarbiges Bild
    if (x0, y0, x1, y1) == (0, 0, a.shape[1], a.shape[0]):
        return None
    out = Path(file).with_name(f"{Path(file).stem[:60]}_{uuid.uuid4().hex[:6]}{'.png' if im.mode == 'RGBA' else '.jpg'}")
    im.crop((x0, y0, x1, y1)).save(out, **({} if im.mode == "RGBA" else {"quality": 95}))
    return {"path": str(out), "w": x1 - x0, "h": y1 - y0}


def _box(v) -> list[float]:
    try:
        x, y, w, h = (float(a) for a in v)
    except (TypeError, ValueError):
        return [0.0, 0.0, 1.0, 1.0]
    x, y = min(max(x, 0.0), 0.98), min(max(y, 0.0), 0.98)
    return [round(x, 4), round(y, 4), round(min(max(w, 0.02), 1 - x), 4), round(min(max(h, 0.02), 1 - y), 4)]


def clean_item(b: dict) -> dict:
    status = b.get("status") if b.get("status") in STATES else "aktiv"
    file = str(b.get("file") or "").strip() or None
    platz = bool(b.get("platzhalter"))
    if not file:
        status = "aktiv" if platz else "vorschlag"
    image = is_image(file) or (platz and not file)
    return {
        "bild": image,
        "platzhalter": platz,
        "anim": b.get("anim") if image and b.get("anim") in bildanim.ARTEN else "",
        "seite": 1 if b.get("seite") == 1 else -1,
        "klang": b.get("klang") if b.get("klang") in bildanim.KLAENGE else bildanim.KLAENGE[0],
        "woosh": round(min(max(float(b.get("woosh") or 0), 0.0), 1.0), 2) if image else 0.0,
        "id": str(b.get("id") or uuid.uuid4().hex[:8])[:16],
        "file": file,
        "src_start": 0.0 if image else round(max(0.0, float(b.get("src_start") or 0)), 2),
        "dur": round(min(max(float(b.get("dur") or 3), 0.5), MAX_DUR), 2),
        "at": round(max(0.0, float(b.get("at") or 0)), 2),
        "vorab": None if b.get("vorab") is None else round(max(0.0, float(b["vorab"])), 2),
        "spur": None if b.get("spur") is None else min(max(int(b["spur"]), 0), 19),
        "anchor": str(b.get("anchor") or "").strip()[:160],
        "box": _box(b.get("box") or [0, 0, 1, 1]),
        "fit": b.get("fit") if b.get("fit") in ("cover", "contain") else "cover",
        "volume": 0.0 if image else round(min(max(float(b.get("volume") if b.get("volume") is not None else 0.2), 0.0), 1.0), 2),
        "status": status,
        **{k: str(b.get(k) or "").strip()[:200] for k in ("spiel", "szene", "suche", "grund")},
        **{k: str(b.get(k) or "").strip()[:300] for k in ("quelle_url", "quelle_titel", "quelle_kanal")},
        "quelle_start": round(max(0.0, float(b.get("quelle_start") or 0)), 2),
    }


def clean(items) -> list[dict]:
    return [clean_item(b) for b in (items or []) if isinstance(b, dict)][:20]


# ---------------------------------------------------------------- Zeitachse des fertigen Shorts

def out_time(at: float, pmap: list[tuple[float, float, float]]) -> float | None:
    """Quellzeit → Zeit im fertigen Short. pmap: (Quell-Start, Quell-Ende, Short-Start) der Clip-Stücke.
    Liegt `at` in einer herausgeschnittenen Pause, beginnt die Einblendung mit dem nächsten Stück."""
    for a, b, o in pmap:
        if a - 0.05 <= at < b:
            return o + max(0.0, at - a)
        if at < a:
            return o
    return None


def lanes(entries: list[dict]) -> list[dict]:
    """Ebenen festlegen: gewählte `spur` gilt, übrige kommen über alles, was sie zeitlich überlappen (Reihenfolge der
    Liste bleibt). Danach lückenlos nummeriert und von unten nach oben sortiert."""
    done = [e for e in entries if e["spur"] is not None]
    for e in entries:
        if e["spur"] is None:
            e["spur"] = max((d["spur"] + 1 for d in done if d["t0"] < e["t1"] and e["t0"] < d["t1"]), default=0)
            done.append(e)
    rank = {s: i for i, s in enumerate(sorted({e["spur"] for e in entries}))}
    for e in entries:
        e["spur"] = rank[e["spur"]]
    return sorted(entries, key=lambda e: e["spur"])


def timeline(items, pmap, total: float, log=print, leer: bool = False) -> list[dict]:
    """Aktive Einblendungen mit vorhandener Datei (leer=True: auch leere Platzhalter) → [{…item, t0, t1}] auf der Short-Zeitachse, unterste Ebene zuerst."""
    out = []
    for b in clean(items):
        if b["status"] != "aktiv":
            continue
        if not b["file"]:
            if not leer:
                continue
        elif not Path(b["file"]).is_file():
            log(f"  B-Roll fehlt: {b['file']} – wird übersprungen")
            continue
        t0 = out_time(b["at"], pmap) if b["vorab"] is None else min(b["vorab"], pmap[0][2] if pmap else 0.0)
        if t0 is None or t0 >= total - 0.3:
            log(f"  B-Roll „{b['anchor'] or b['file']}“ liegt außerhalb des Clips – übersprungen")
            continue
        t1 = min(t0 + b["dur"], total)
        out.append({**b, "t0": round(t0, 3), "t1": round(t1, 3)})
    return lanes(out)


def _contain(file: str, bw: int, bh: int) -> str:
    """Einpassen. Passt das Material bis auf Rundungsreste ins Feld, füllt es das Feld ganz (kein Spalt am Bildrand)."""
    from .reframe import _even
    try:
        if is_image(file):
            from PIL import Image
            with Image.open(file) as im:
                w, h = im.size
        else:
            from . import masks
            info = masks.source_info(file)
            w, h = info["w"], info["h"]
        k = min(bw / w, bh / h)
        tw, th = (full if abs(size * k - full) <= 6 else max(2, _even(size * k + 1)) for size, full in ((w, bw), (h, bh)))
        return f"scale={tw}:{th}"
    except Exception:  # Größe nicht lesbar: ffmpeg passt selbst ein
        return f"scale={bw}:{bh}:force_original_aspect_ratio=decrease:force_divisible_by=2"


def video_chain(entries: list[dict], src: str, out: str, first_input: int, fps: int, work: Path) -> tuple[str, list[str]]:
    """Filter + Eingänge für die Endmontage: "[src]…[out];" und ["-ss", …, "-i", datei, …]."""
    if not entries:
        return "", []
    from .reframe import _even

    inputs, parts, cur = [], [], src
    for k, e in enumerate(entries):
        d = e["t1"] - e["t0"]
        if e["anim"]:   # fertige Bewegung samt Blenden
            film, top = bildanim.render(e, fps, work / f"bildanim{k}.mov")
            inputs += ["-i", str(film.resolve())]
            nxt = out if k == len(entries) - 1 else f"bq{k}"
            parts.append(f"[{first_input + k}:v]setsar=1,fps={fps},format=yuva420p,setpts=PTS-STARTPTS+{e['t0']:.3f}/TB[br{k}]")
            parts.append(f"[{cur}][br{k}]overlay=x=0:y={top}:eof_action=pass:enable='between(t,{e['t0']:.3f},{e['t1']:.3f})'[{nxt}]")
            cur = nxt
            continue
        inputs += (["-loop", "1", "-framerate", str(fps), "-t", f"{d + 0.1:.3f}", "-i", e["file"]] if is_image(e["file"])
                   else ["-ss", f"{e['src_start']:.3f}", "-t", f"{d + 0.1:.3f}", "-i", e["file"]])
        # Kanten statt Breite/Höhe runden: Was am Bildrand liegt, bleibt genau am Rand
        x, y, w, h = e["box"]
        bx, by = _even(x * OUT_W + 1), _even(y * OUT_H + 1)
        bw, bh = max(2, _even((x + w) * OUT_W + 1) - bx), max(2, _even((y + h) * OUT_H + 1) - by)
        fit = (f"scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh}" if e["fit"] == "cover"
               else _contain(e["file"], bw, bh))
        fd = min(FADE, d / 3)
        parts.append(f"[{first_input + k}:v]{fit},setsar=1,fps={fps},format=yuva420p,"
                     f"fade=t=in:st=0:d={fd:.2f}:alpha=1,fade=t=out:st={d - fd:.3f}:d={fd:.2f}:alpha=1,"
                     f"setpts=PTS-STARTPTS+{e['t0']:.3f}/TB[br{k}]")
        nxt = out if k == len(entries) - 1 else f"bq{k}"
        parts.append(f"[{cur}][br{k}]overlay=x={bx}+({bw}-w)/2:y={by}+({bh}-h)/2:eof_action=pass:"
                     f"enable='between(t,{e['t0']:.3f},{e['t1']:.3f})'[{nxt}]")
        cur = nxt
    return ";".join(parts) + ";", inputs


def mix_audio(audio: np.ndarray, entries: list[dict], sr: int, log=print) -> np.ndarray:
    """Ton der Einblendungen dazumischen (auf Sprachlautstärke normiert × volume, weich ein/aus)."""
    from .render import read_audio, speech_gain_db

    out = audio.copy()
    for e in entries:
        if e["volume"] <= 0:
            continue
        d = e["t1"] - e["t0"]
        try:
            a = read_audio(Path(e["file"]), e["src_start"], e["src_start"] + d, sr=sr)
        except Exception as exc:  # B-Roll ohne Tonspur
            log(f"  B-Roll-Ton nicht lesbar ({Path(e['file']).name}): {str(exc)[:80]}")
            continue
        if not len(a):
            continue
        a = a * (10 ** (speech_gain_db(a, sr) / 20)) * e["volume"]
        f = min(int(FADE * sr), len(a) // 3)
        if f > 1:
            ramp = np.linspace(0, 1, f, dtype=np.float32)[:, None]
            a[:f] *= ramp
            a[-f:] *= ramp[::-1]
        i = int(e["t0"] * sr)
        n = min(len(a), len(out) - i)
        if n > 0:
            out[i:i + n] += a[:n]
    peak = float(np.abs(out).max()) if out.size else 0.0
    return out / peak * 0.98 if peak > 0.98 else out


# ---------------------------------------------------------------- KI: passende Stellen finden

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["stellen"],
    "properties": {
        "stellen": {
            "type": "array", "maxItems": 4,
            "description": "Stellen, an denen eine kurze Gameplay-Einblendung das Gesagte zeigt; leer, wenn keine passt",
            "items": {
                "type": "object", "additionalProperties": False,
                "required": ["anchor", "spiel", "szene", "suche", "dauer", "grund"],
                "properties": {
                    "anchor": {"type": "string", "description": "3-8 Wörter WÖRTLICH aus dem Transkript, ab denen eingeblendet wird"},
                    "spiel": {"type": "string", "description": "Name des Spiels, z. B. Elden Ring"},
                    "szene": {"type": "string", "description": "Was zu sehen sein soll, z. B. Bosskampf gegen Malenia, Platin-Trophäe ploppt auf"},
                    "suche": {"type": "string", "description": "YouTube-Suchbegriff für reines Gameplay ohne Facecam/Kommentar, englisch, z. B. 'Elden Ring Malenia boss fight no commentary 4K'"},
                    "dauer": {"type": "number", "description": "Sekunden, 2-6"},
                    "grund": {"type": "string", "description": "Kurz, warum die Einblendung hier hilft"},
                },
            },
        },
    },
}


def suggest(clip: dict, words: list[dict], backend: str = "claude", model: str | None = None) -> list[dict]:
    """KI schlägt B-Roll-Stellen vor (Status "vorschlag", noch ohne Datei)."""
    from .textmatch import find_phrase

    cw = [w for w in words if clip["start"] - 0.05 <= w["start"] <= clip["end"] + 0.05]
    text = " ".join(w["word"].strip() for w in cw)
    prompt = (
        "Du bist Short-Form-Editor für einen deutschen Gaming-/Trophäen-Kanal (Trophy Hunting, PlayStation). "
        "Finde in diesem Short die Stellen, an denen eine kurze Gameplay-Einblendung (B-Roll) das Gesagte zeigt: "
        "ein konkretes Spiel, ein Boss, ein Level, eine Trophäe, ein Bug, eine bestimmte Szene. Nur wo ein Zuschauer "
        "ohne Bild nicht sieht, worum es geht – keine Einblendung bei allgemeinem Gerede. Höchstens 3, lieber weniger. "
        "Nicht direkt am Anfang (die ersten 2 Sekunden gehören dem Sprecher). "
        "Der Ankertext muss WÖRTLICH im Transkript stehen.\n"
        f"\nTitel: {clip.get('title', '')}\nTranskript des Clips:\n{text}\n\nAntworte ausschließlich im JSON-Format.")
    res = llm.ask(backend, prompt, SCHEMA, model=model)
    out = []
    for s in res.get("stellen") or []:
        hit = find_phrase(cw, s.get("anchor", ""))
        if not hit:
            continue
        out.append(clean_item({"anchor": s["anchor"], "at": hit[0], "dur": s.get("dauer") or 3, "status": "vorschlag",
                               "spiel": s.get("spiel"), "szene": s.get("szene"), "suche": s.get("suche"),
                               "grund": s.get("grund"), "volume": 0.2}))
    return out
