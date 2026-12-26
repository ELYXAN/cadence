"""Eigene Masken: frei gebaute Hochformat-Layouts pro Quelle/Szene (z. B. „Trophy-Stream Overlay A“).

Eine Maske beschreibt, wie ein Querformat-Video ins 9:16-Bild kommt:
  background – unscharfes Bild ("blur"), Farbe ("color") oder eigenes Bild ("image")
               (Gameplay kommt nicht hierher, sondern als B-Roll-Einblendung pro Clip, siehe broll.py)
  layers     – von unten nach oben:
               crop  – Ausschnitt aus der Quelle (src) an eine Stelle im Hochformat (dst)
                       fit "cover" füllt den Zielrahmen (Rand wird abgeschnitten), "contain" zeigt alles
               image – eigenes Bild (PNG mit Transparenz, Logo, Rahmen) an dst
  subtitles  – {"y": 0..1} vertikale Mitte der Untertitel

Alle Koordinaten sind relativ (0..1): src zur Quelle, dst zum 1080×1920-Bild. So passt eine Maske zu jeder
Auflösung derselben Szene. Gespeichert unter data/masks/<id>/mask.json, Bilder im selben Ordner.

Beim Anlegen eines Jobs wird die Maske samt Bildern in den Job kopiert (`snapshot`): spätere Änderungen an der
Maske ändern alte Jobs nicht still (siehe Learning zum Stil „Standard“). Die Kopie wird im Clip-Studio (Schritt
„Layout“) bearbeitet; "angepasst" sagt, ob sie von der Vorlage abweicht. `from_job` macht daraus wieder eine Vorlage.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path

from . import config

MASK_DIR = config.DATA_DIR / "masks"
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}
ARTEN = {"gaming": "Gaming / Let's Play mit Facecam", "gespraech": "Podcast / Gespräch", "sonstiges": "Video"}


class MaskError(Exception):
    pass


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _dir(mask_id: str) -> Path:
    if not re.fullmatch(r"[a-z0-9]{6,16}", mask_id or ""):
        raise MaskError("Maske nicht gefunden")
    return MASK_DIR / mask_id


def default_mask(name: str) -> dict:
    """Startpunkt: Facecam oben rechts im Quellbild → oberes Drittel, Spiel links → darunter."""
    return {
        "name": name or "Neue Maske", "art": "gaming", "notiz": "",
        "source": {"path": None, "t": 0.0, "w": 1920, "h": 1080},
        "background": {"type": "blur", "color": "#000000", "image": None},
        "layers": [
            {"id": "l1", "type": "crop", "name": "Spiel", "src": [0.0, 0.0, 0.74, 1.0],
             "dst": [0.0, 0.3333, 1.0, 0.6667], "fit": "cover"},
            {"id": "l2", "type": "crop", "name": "Facecam", "src": [0.74, 0.0, 0.26, 0.3],
             "dst": [0.0, 0.0, 1.0, 0.3333], "fit": "cover"},
        ],
        "subtitles": {"y": 0.36},
    }


def _box(v, fallback) -> list[float]:
    try:
        x, y, w, h = (float(a) for a in v)
    except (TypeError, ValueError):
        return list(fallback)
    x, y = min(max(x, 0.0), 0.99), min(max(y, 0.0), 0.99)
    w, h = min(max(w, 0.01), 1 - x), min(max(h, 0.01), 1 - y)
    return [round(x, 4), round(y, 4), round(w, 4), round(h, 4)]


def clean(data: dict, old: dict | None = None) -> dict:
    """Eingaben aus der Oberfläche prüfen und auf das Schema bringen."""
    old = old or default_mask("Neue Maske")
    m = {**old, **{k: v for k, v in data.items() if k in ("name", "art", "notiz", "source", "background", "layers", "subtitles")}}
    m["name"] = (str(m.get("name") or "").strip() or "Neue Maske")[:80]
    m["art"] = m.get("art") if m.get("art") in ARTEN else "sonstiges"
    m["notiz"] = str(m.get("notiz") or "")[:2000]
    src = m.get("source") or {}
    m["source"] = {"path": src.get("path") or None, "t": max(0.0, float(src.get("t") or 0)),
                   "w": int(src.get("w") or 1920), "h": int(src.get("h") or 1080)}
    bg = m.get("background") or {}
    color = bg.get("color") if re.fullmatch(r"#[0-9a-fA-F]{6}", str(bg.get("color") or "")) else "#000000"
    m["background"] = {"type": bg.get("type") if bg.get("type") in ("blur", "color", "image") else "blur",
                       "color": color, "image": bg.get("image") or None}
    if m["background"]["type"] == "image" and not m["background"]["image"]:
        m["background"]["type"] = "blur"
    layers = []
    for i, l in enumerate(m.get("layers") or []):
        typ = l.get("type") if l.get("type") in ("crop", "image") else "crop"
        layer = {"id": str(l.get("id") or f"l{i + 1}")[:20], "type": typ,
                 "name": (str(l.get("name") or "").strip() or ("Ausschnitt" if typ == "crop" else "Bild"))[:40],
                 "dst": _box(l.get("dst"), [0, 0, 1, 1])}
        if typ == "crop":
            layer["src"] = _box(l.get("src"), [0, 0, 1, 1])
            layer["fit"] = l.get("fit") if l.get("fit") in ("cover", "contain") else "cover"
        else:
            if not l.get("file"):
                continue
            layer["file"] = Path(str(l["file"])).name
        layers.append(layer)
    if not any(l["type"] == "crop" for l in layers):
        raise MaskError("Eine Maske braucht mindestens einen Bildausschnitt aus dem Video.")
    m["layers"] = layers
    y = float((m.get("subtitles") or {}).get("y", 0.7))
    m["subtitles"] = {"y": round(min(max(y, 0.05), 0.95), 4)}
    return m


# ---------------------------------------------------------------- Speichern

def _read(mask_id: str) -> dict:
    f = _dir(mask_id) / "mask.json"
    if not f.exists():
        raise MaskError("Maske nicht gefunden")
    return json.loads(f.read_text(encoding="utf-8"))


def _write(mask: dict) -> dict:
    d = _dir(mask["id"])
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / "mask.json.tmp"
    tmp.write_text(json.dumps(mask, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(d / "mask.json")
    return mask


def list_masks() -> list[dict]:
    out = []
    if MASK_DIR.exists():
        for f in MASK_DIR.glob("*/mask.json"):
            try:
                out.append(json.loads(f.read_text(encoding="utf-8")))
            except (json.JSONDecodeError, OSError):
                continue
    return sorted(out, key=lambda m: m.get("updated") or m.get("created") or "", reverse=True)


def get(mask_id: str) -> dict:
    return _read(mask_id)


def create(name: str, copy_from: str | None = None) -> dict:
    mask_id = uuid.uuid4().hex[:10]
    base = default_mask(name)
    if copy_from:
        src = _read(copy_from)
        base = {k: v for k, v in src.items() if k not in ("id", "created", "updated")}
        base["name"] = name or f"{src['name']} (Kopie)"
        _dir(mask_id).mkdir(parents=True, exist_ok=True)
        for f in _dir(copy_from).iterdir():
            if f.suffix.lower() in IMAGE_EXT:
                shutil.copy2(f, _dir(mask_id) / f.name)
    mask = {"id": mask_id, **clean(base, base), "created": _now(), "updated": _now()}
    return _write(mask)


def update(mask_id: str, data: dict) -> dict:
    old = _read(mask_id)
    mask = {**clean(data, old), "id": mask_id, "created": old.get("created"), "updated": _now()}
    _write(mask)
    _cleanup_assets(mask)
    return mask


def delete(mask_id: str) -> None:
    d = _dir(mask_id)
    if not d.exists():
        raise MaskError("Maske nicht gefunden")
    shutil.rmtree(d)


def save_asset(mask_id: str, filename: str, data: bytes) -> str:
    _read(mask_id)
    return store_asset(_dir(mask_id), filename, data)


def store_asset(d: Path, filename: str, data: bytes) -> str:
    """Hochgeladenes Bild unter eindeutigem Namen ablegen (Vorlage oder Masken-Kopie im Job)."""
    ext = Path(filename).suffix.lower()
    if ext not in IMAGE_EXT:
        raise MaskError("Bitte ein Bild wählen (PNG, JPG oder WebP).")
    name = f"{re.sub(r'[^a-z0-9]+', '-', Path(filename).stem.lower()).strip('-')[:40] or 'bild'}-{uuid.uuid4().hex[:4]}{ext}"
    (d / name).write_bytes(data)
    return name


def asset_path(mask_id: str, name: str) -> Path:
    f = (_dir(mask_id) / Path(name).name).resolve()
    if not f.is_file() or f.suffix.lower() not in IMAGE_EXT:
        raise MaskError("Bild nicht gefunden")
    return f


def _used_assets(mask: dict) -> set[str]:
    used = {l["file"] for l in mask.get("layers", []) if l.get("type") == "image"}
    if mask.get("background", {}).get("image"):
        used.add(mask["background"]["image"])
    return used


def _cleanup_assets(mask: dict) -> None:
    """Nicht mehr benutzte Bilder wegräumen (nur solche, die älter als eine Stunde sind: frisch hochgeladene,
    noch nicht gespeicherte Bilder bleiben)."""
    import time

    used = _used_assets(mask)
    for f in _dir(mask["id"]).iterdir():
        if f.suffix.lower() in IMAGE_EXT and f.name not in used and time.time() - f.stat().st_mtime > 3600:
            f.unlink(missing_ok=True)


def snapshot(mask_id: str, target: Path) -> dict:
    """Maske samt Bildern in einen Job kopieren. Liefert die Maske mit "dir" relativ zum Job ("mask")."""
    mask = _read(mask_id)
    target.mkdir(parents=True, exist_ok=True)
    for name in _used_assets(mask):
        src = _dir(mask_id) / name
        if src.exists():
            shutil.copy2(src, target / name)
    (target / "mask.json").write_text(json.dumps(mask, ensure_ascii=False, indent=2), encoding="utf-8")
    return {**mask, "angepasst": False, "dir": target.name}


def copy_assets(mask: dict, src: Path, target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    for name in _used_assets(mask):
        if (src / name).is_file() and not (target / name).exists():
            shutil.copy2(src / name, target / name)


def from_job(mask: dict, src: Path, name: str | None = None, mask_id: str | None = None) -> dict:
    """Layout aus dem Clip-Studio als Vorlage speichern: neu (name) oder in eine vorhandene (mask_id)."""
    data = {k: mask[k] for k in ("source", "background", "layers", "subtitles") if k in mask}
    if mask_id:
        old = _read(mask_id)
        copy_assets(mask, src, _dir(mask_id))
        return update(mask_id, {**data, "name": old["name"]})
    new_id = uuid.uuid4().hex[:10]
    tpl = {"id": new_id, **clean({**data, "name": name, "art": mask.get("art")}), "created": _now(), "updated": _now()}
    copy_assets(mask, src, _dir(new_id))
    return _write(tpl)


# ---------------------------------------------------------------- Bilder fürs Bearbeiten

def source_info(path: str) -> dict:
    from .reframe import video_info

    if not Path(path).is_file():
        raise MaskError("Video nicht gefunden")
    info = video_info(path)
    dur = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", path], capture_output=True, text=True, stdin=subprocess.DEVNULL,
                         timeout=30).stdout.strip()
    try:
        duration = float(dur)
    except ValueError:
        duration = 0.0
    return {"w": info.width, "h": info.height, "duration": round(duration, 2)}


def _grab(path: str, t: float, vf: str, target: Path) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                           "-ss", f"{max(t, 0):.2f}", "-i", path, "-frames:v", "1", "-filter_complex",
                           f"[0:v]{vf}[v]", "-map", "[v]", "-q:v", "3", str(target)],
                          capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    if proc.returncode != 0 or not target.exists():
        raise MaskError(f"Standbild fehlgeschlagen: {proc.stderr.decode('utf-8', 'replace')[-400:]}")
    return target


def frame(path: str, t: float) -> Path:
    """Standbild aus der Quelle (1280 breit) als Arbeitsfläche für den Editor. Wird zwischengespeichert."""
    if not Path(path).is_file():
        raise MaskError("Video nicht gefunden")
    import hashlib

    key = hashlib.sha1(f"{Path(path).resolve()}|{Path(path).stat().st_mtime}|{t:.2f}".encode()).hexdigest()[:16]
    target = config.DATA_DIR / "tmp" / "mask-frames" / f"{key}.jpg"
    if target.exists():
        return target
    return _grab(path, t, "scale=1280:-2", target)


def preview(mask_id: str, data: dict, path: str, t: float) -> Path:
    """Echte Vorschau mit dem Render-Filter (inkl. Bildern), 540×960. Zeigt genau, was ffmpeg baut."""
    from . import reframe

    if not Path(path).is_file():
        raise MaskError("Video nicht gefunden")
    mask = {**clean(data, _read(mask_id)), "dir": str(_dir(mask_id))}
    info = reframe.video_info(path)
    vf = reframe.mask_filter(mask, info, images=True) + ",scale=540:960"
    target = config.DATA_DIR / "tmp" / "mask-frames" / f"preview-{mask_id}.jpg"
    return _grab(path, t, vf, target)


def still(path: Path, mask: dict) -> None:
    """Standbild aus dem Original an Ort und Stelle ins Hochformat bringen (kleine Vorschaubilder; genau zeigt es `preview`)."""
    from PIL import Image
    src = Image.open(path).convert("RGB")
    out, (w, h) = Image.new("RGB", (360, 640)), src.size
    for l in mask.get("layers") or []:
        if l.get("type") != "crop":
            continue
        x, y, cw, ch = l["src"][0] * w, l["src"][1] * h, l["src"][2] * w, l["src"][3] * h
        dx, dy, dw, dh = round(l["dst"][0] * 360), round(l["dst"][1] * 640), max(1, round(l["dst"][2] * 360)), max(1, round(l["dst"][3] * 640))
        if l.get("fit") == "contain":
            k = min(dw / cw, dh / ch)
            nw, nh = max(1, round(cw * k)), max(1, round(ch * k))
            dx, dy, dw, dh = dx + (dw - nw) // 2, dy + (dh - nh) // 2, nw, nh
        elif cw / ch > dw / dh:
            x, cw = x + (cw - ch * dw / dh) / 2, ch * dw / dh
        else:
            y, ch = y + (ch - cw * dh / dw) / 2, cw * dh / dw
        out.paste(src.resize((dw, dh), Image.LANCZOS, box=(max(0, x), max(0, y), min(w, x + cw), min(h, y + ch))), (dx, dy))
    out.save(path, quality=85)


def detect_facecam(path: str, t: float) -> list[float] | None:
    """Facecam ab Zeitpunkt t suchen (vorhandene Erkennung aus reframe). Liefert relative Box oder None."""
    from . import reframe

    if not Path(path).is_file():
        raise MaskError("Video nicht gefunden")
    info = reframe.video_info(path)
    box = reframe.detect_facecam(path, t, t + reframe.FACECAM_PROBE_SEC, info, log=lambda m: None)
    if not box:
        return None
    x, y, w, h = box
    return [round(x / info.width, 4), round(y / info.height, 4), round(w / info.width, 4), round(h / info.height, 4)]
