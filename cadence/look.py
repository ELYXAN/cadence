"""Look eines Shorts: Maske, Untertitel, Caption, Schnitt/Tempo und Extras – eine Wahrheit für Renderer UND Live-Vorschau.

Pro Video festgelegt (job.json → "look"), ein Clip kann abweichen (clip["look"]). Reihenfolge, spätere gewinnen:
  Standards (Einstellungen → Shorts-Standards) ← Stil des Jobs ← Auswahl beim Anlegen (shorts_opts, alt)
  ← job.look ← clip.look
Die Maske hängt am Job ("mask", Kopie samt Bildern im Jobordner) oder am Clip (clip.look.mask, eigene Kopie).
Jobs ohne Maske bekommen beim ersten Öffnen im Clip-Studio das Startformat „Facecam oben, Spiel unten“ (bzw.
„ganzes Bild“), damit Vorschau und Render immer mit einer Maske arbeiten (decisions/2026-12-19-clip-studio-live).
"""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from . import accounts, caption, config, styles

SUB_KEYS = ("animation", "font", "size", "words", "highlight", "emphasis_color", "uppercase", "y", "scale")
OPT_KEYS = ("teaser", "jumpcuts", "progress_bar", "socials", "socials_mode", "socials_seconds", "socials_start")
SIZES = ("klein", "mittel", "gross")
PRESETS = {
    "auto": "Facecam oben, Spiel unten (automatisch erkannt)",
    "fit": "Ganzes Bild, unscharfer Hintergrund",
    "center": "Mitte, bildfüllend",
}
_HEX = re.compile(r"#[0-9a-fA-F]{6}")


# ---------------------------------------------------------------- Eingaben prüfen

def clean_patch(patch: dict | None) -> dict:
    """Teil-Look aus der Oberfläche auf das Schema bringen. Leere Werte (None) heißen „vom Video übernehmen“."""
    from .subtitles import ANIMATIONS, FONTS

    out: dict = {}
    sub = (patch or {}).get("subtitles")
    if isinstance(sub, dict):
        s = {}
        for k, v in sub.items():
            if k not in SUB_KEYS:
                continue
            if v is None:
                s[k] = None
            elif k == "animation" and v in ANIMATIONS:
                s[k] = v
            elif k == "font" and v in FONTS:
                s[k] = v
            elif k == "size" and v in SIZES:
                s[k] = v
            elif k == "words":
                s[k] = max(1, min(6, int(v)))
            elif k in ("highlight", "emphasis_color") and _HEX.fullmatch(str(v)):
                s[k] = str(v)
            elif k == "uppercase":
                s[k] = bool(v)
            elif k == "y":
                s[k] = round(min(max(float(v), 0.05), 0.95), 4)
            elif k == "scale":
                s[k] = round(min(max(float(v), 0.3), 3.0), 3)
        out["subtitles"] = s
    cut = (patch or {}).get("cut")
    if isinstance(cut, dict):
        c = {k: v for k, v in cut.items() if k in ("jumpcuts", "zoom_alle", "zoom_staerke")}
        if c:
            cleaned = styles.clean_cut({**styles.DEFAULT_CUT, **{k: v for k, v in c.items() if v is not None}})
            out["cut"] = {k: (None if c[k] is None else cleaned[k]) for k in c}
    opts = (patch or {}).get("opts")
    if isinstance(opts, dict):
        o = {}
        for k, v in opts.items():
            if k not in OPT_KEYS:
                continue
            if v is None:
                o[k] = None
            elif k == "socials_mode":
                o[k] = v if v in ("overlay", "outro") else "overlay"
            elif k == "socials_seconds":  # 0 = automatisch
                o[k] = round(max(1.0, min(600.0, float(v))), 2) if float(v) else 0
            elif k == "socials_start":  # Beginn im Short; ohne Wert: am Ende
                o[k] = round(max(0.0, min(600.0, float(v))), 2)
            else:
                o[k] = bool(v)
        out["opts"] = o
    cap = (patch or {}).get("caption")
    if isinstance(cap, dict):
        c = {}
        for k, v in cap.items():
            if k not in caption.DEFAULTS:
                continue
            if v is None:
                c[k] = None
            elif k == "on":
                c[k] = bool(v)
            elif k == "style" and v in caption.STYLES:
                c[k] = v
            elif k == "size" and v in SIZES:
                c[k] = v
            elif k == "y":
                c[k] = round(min(max(float(v), 0.0), 0.95), 4)
            elif k == "scale":
                c[k] = round(min(max(float(v), 0.3), 3.0), 3)
            elif k == "start":
                c[k] = round(max(0.0, min(600.0, float(v))), 2)
            elif k == "seconds":
                c[k] = round(max(0.0, min(600.0, float(v))), 2)  # 0 = bis zum Ende
            elif k in ("color1", "color2") and _HEX.fullmatch(str(v)):
                c[k] = str(v)
        out["caption"] = c
    return out


def merge(base: dict | None, patch: dict) -> dict:
    """Teil-Look in einen gespeicherten Look einarbeiten; None entfernt die Abweichung."""
    res = copy.deepcopy(base or {})
    for part in ("subtitles", "cut", "opts", "caption"):
        for k, v in (patch.get(part) or {}).items():
            sec = res.setdefault(part, {})
            if v is None:
                sec.pop(k, None)
            else:
                sec[k] = v
        if part in res and not res[part]:
            res.pop(part)
    return res


# ---------------------------------------------------------------- Wirksamer Look

def _shorts() -> dict:
    return accounts.load_settings()["shorts"]


def effective(job_dir: Path, meta: dict, clip: dict | None = None) -> dict:
    """Alles, was Renderer und Vorschau für diesen Clip brauchen."""
    shorts = _shorts()
    style = styles.resolve(meta.get("style_id"))
    jl, cl = meta.get("look") or {}, (clip or {}).get("look") or {}
    legacy = meta.get("shorts_opts") or {}

    sub = {"animation": shorts["animation"], "font": shorts["font"], "emphasis_color": shorts["emphasis_color"],
           **((style or {}).get("subtitles") or {})}
    if legacy.get("animation"):
        sub["animation"] = legacy["animation"]
    sub.update(jl.get("subtitles") or {})
    sub.update(cl.get("subtitles") or {})

    cut = styles.clean_cut({**styles.cut_params(style), **(jl.get("cut") or {}), **(cl.get("cut") or {})})

    opts = {k: shorts[k] for k in ("teaser", "jumpcuts", "progress_bar")}
    opts["socials"] = shorts["socials_on"]
    opts["socials_mode"] = shorts["socials_mode"]
    opts.update({k: v for k, v in legacy.items() if k in OPT_KEYS})
    opts.update(jl.get("opts") or {})
    opts.update(cl.get("opts") or {})

    cap = {**caption.DEFAULTS, **(jl.get("caption") or {}), **(cl.get("caption") or {})}

    mask = cl.get("mask") or meta.get("mask")
    if mask:
        mask = {**mask, "dir": str(job_dir / (mask.get("dir") or "mask"))}
        if sub.get("y") is not None:  # eigene Position der Untertitel (Studio) hat Vorrang vor der Maske
            mask = {**mask, "subtitles": {"y": sub["y"]}}
    socials_cfg = None
    if opts.get("socials") and any((v or "").strip() for v in shorts["socials"].values()):
        socials_cfg = {"handles": shorts["socials"], "mode": opts.get("socials_mode") or "overlay",
                       "text": shorts["socials_text"], "seconds": opts.get("socials_seconds") or 0, "start": opts.get("socials_start")}
    return {
        "layout": "mask" if mask else meta.get("layout", "face"),
        "mask": mask,
        "mask_scope": "clip" if cl.get("mask") else "video",
        "subtitles": sub,
        "cut": cut,
        "opts": {**opts, "cut": cut, "socials_cfg": socials_cfg, "caption_cfg": cap},
        "caption": cap,
        "style_id": meta.get("style_id"),
    }


def fix_cam(mask: dict, video: Path, at: float) -> dict | None:
    """Liegt das Gesicht nicht im Kamera-Ausschnitt der Maske (Vorlage aus einer anderen Szene), den Ausschnitt dorthin schieben; Größe bleibt.
    None = passt schon oder kein Gesicht gefunden."""
    from . import reframe, render

    cams = [l for l in mask.get("layers") or [] if l.get("type") == "crop" and render.CAM_NAME.search(l.get("name") or "")]
    if len(cams) != 1:
        return None
    info = reframe.video_info(str(video))
    face = reframe.find_face(str(video), at, at + reframe.FACECAM_PROBE_SEC, info)
    if not face:
        return None
    fx, fy, fw, fh = face[0] / info.width, face[1] / info.height, face[2] / info.width, face[2] / info.height
    x, y, w, h = cams[0]["src"]
    inside = lambda c, half, a, size: c - half * 0.7 >= a and c + half * 0.7 <= a + size  # noqa: E731
    if inside(fx, fw / 2, x, w) and inside(fy, fh / 2, y, h):
        return None
    left, top, right, bottom = (v / (info.width, info.height)[n % 2] for n, v in enumerate(reframe.cam_window(str(video), at, face, info)))

    def place(want: float, size: float, a: float, b: float) -> float:
        if b - a >= size:
            pos = min(max(want, a), b - size)  # ganz im Kamerafenster
        else:
            pos = (a + b - size) / 2 if b - a > 0.7 * size else want  # Fenster etwas kleiner als der Ausschnitt: mittig
        return round(min(max(pos, 0), 1 - size), 4)

    src = [place(fx - w / 2, w, left, right), place(fy - h * 0.47, h, top, bottom), w, h]
    return {**mask, "angepasst": True, "layers": [{**l, "src": src} if l is cams[0] else l for l in mask["layers"]]}


def start_look(job_dir: Path, meta: dict, clips: list[dict]) -> dict:
    """Start-Look neuer Videos: Caption als weißer Kasten (TikTok), fünf Sekunden, an einer Stelle, an der sie weder Gesicht noch Untertitel verdeckt."""
    from . import render

    longest = max((len(caption.plain(c.get("hook_text") or "")) for c in clips), default=0)
    own = {"style": "kasten", "seconds": 5, "scale": 1.4 if longest <= 60 else 1.15}  # lange Captions sonst über vier Zeilen
    cap = {**caption.DEFAULTS, **own, "y": 0.08}
    mask = meta.get("mask") or {}
    cams = render.zoom_areas("mask", mask) + [[0, l["dst"][1] * config.OUT_H, 0, l["dst"][3] * config.OUT_H]  # auch Banner und Logos bleiben frei
                                              for l in mask.get("layers") or [] if l.get("type") == "image"]
    drawn = [d for d in (caption.draw(c["hook_text"], cap) for c in clips if c.get("hook_text")) if d]
    high = max((d[0].height for d in drawn), default=200) / config.OUT_H
    sub_y = float((mask.get("subtitles") or {}).get("y", 0.7))
    band = (sub_y - 0.045, sub_y + 0.045)
    free = lambda y: (y + high <= band[0] or y >= band[1]) and all(  # noqa: E731
        y + high <= a[1] / config.OUT_H or y >= (a[1] + a[3]) / config.OUT_H for a in cams)
    # unterhalb von 82 % liegen bei TikTok und Shorts Text und Knöpfe; ist nirgends Platz, lieber über das Spiel als über Gesicht oder Banner
    y = next((y for y in (0.08, *(k / 100 for k in range(20, 80))) if free(y) and y + high <= 0.82), min(0.82 - high, sub_y + 0.045))
    return {"caption": {**own, "y": round(y + 0.01, 4)}}


def scopes(meta: dict, clip: dict) -> dict:
    """Welche Werte weicht dieser Clip vom Video ab? (für „nur dieser Clip“ in der Oberfläche)"""
    cl = clip.get("look") or {}
    return {part: sorted((cl.get(part) or {}).keys()) for part in ("subtitles", "cut", "opts", "caption")} | {"mask": bool(cl.get("mask"))}


# ---------------------------------------------------------------- Masken: Startformat und Auswahl

def preset_mask(kind: str, video: Path, at: float = 0.0) -> dict:
    """Startformate als Maske. „auto“: Facecam suchen → oben, Spiel darunter; ohne Facecam ganzes Bild."""
    from . import masks

    base = masks.default_mask(PRESETS.get(kind, "Startformat"))
    base["art"] = "gaming"
    if kind == "auto":
        cam = None
        try:
            cam = masks.detect_facecam(str(video), at)
        except Exception:
            cam = None
        if cam:
            from . import reframe
            info = reframe.video_info(str(video))
            px = reframe._rel_box(cam, info)
            game = reframe.guess_game_area(px, info)
            g = [round(game[0] / info.width, 4), round(game[1] / info.height, 4),
                 round(game[2] / info.width, 4), round(game[3] / info.height, 4)]
            base["layers"] = [
                {"id": "l1", "type": "crop", "name": "Spiel", "src": g, "dst": [0.0, 0.3333, 1.0, 0.6667], "fit": "cover"},
                {"id": "l2", "type": "crop", "name": "Facecam", "src": [round(float(v), 4) for v in cam],
                 "dst": [0.0, 0.0, 1.0, 0.3333], "fit": "cover"},
            ]
            base["subtitles"] = {"y": 0.36}
            base["name"] = PRESETS["auto"]
            return base
        kind = "fit"
    if kind == "center":
        base["layers"] = [{"id": "l1", "type": "crop", "name": "Bild", "src": [0.3418, 0.0, 0.3164, 1.0],
                           "dst": [0.0, 0.0, 1.0, 1.0], "fit": "cover"}]
        base["subtitles"] = {"y": 0.7}
        base["art"] = "sonstiges"
    else:  # fit
        base["layers"] = [{"id": "l1", "type": "crop", "name": "Bild", "src": [0.0, 0.0, 1.0, 1.0],
                           "dst": [0.0, 0.3, 1.0, 0.4], "fit": "contain"}]
        base["subtitles"] = {"y": 0.78}
        base["art"] = "sonstiges"
        base["name"] = PRESETS["fit"]
    base["name"] = PRESETS.get(kind, base["name"])
    return base


def store_mask(job_dir: Path, mask: dict, folder: str) -> dict:
    """Maske (ohne Bilder, z. B. Startformat) als Kopie im Jobordner ablegen."""
    d = job_dir / folder
    d.mkdir(parents=True, exist_ok=True)
    (d / "mask.json").write_text(json.dumps(mask, ensure_ascii=False, indent=2), encoding="utf-8")
    return {**mask, "angepasst": False, "dir": folder}


def first_clip_time(job_dir: Path) -> float:
    try:
        clips = json.loads((job_dir / "clips.json").read_text(encoding="utf-8"))
        clips = clips if isinstance(clips, list) else clips.get("clips", [])
        return float(clips[0]["start"]) + 2 if clips else 60.0
    except (OSError, ValueError, KeyError, IndexError):
        return 60.0


def font_files() -> dict[str, str]:
    """Schriften, die der Browser für die Vorschau nachladen kann (eigene Schriften aus cadence/fonts)."""
    from .subtitles import FONT_FILES, FONT_DIR
    return {name: p.name for name, p in FONT_FILES.items() if p.parent == FONT_DIR and p.exists()}



_RATIOS: dict[str, float] = {}


def font_ratios() -> dict[str, float]:
    """Em-Größe ÷ ASS-Größe je Schrift. libass bezieht die Schriftgröße auf usWinAscent + usWinDescent, der Browser
    aufs Em-Quadrat – ohne diesen Faktor wären die Untertitel in der Vorschau ~1,3–1,6× zu groß."""
    if not _RATIOS:
        from .subtitles import FONT_FILES
        for name, path in FONT_FILES.items():
            try:
                from fontTools.ttLib import TTFont
                f = TTFont(path, lazy=True)
                cell = f["OS/2"].usWinAscent + f["OS/2"].usWinDescent
                _RATIOS[name] = round(f["head"].unitsPerEm / cell, 4) if cell else 1.0
            except Exception:
                _RATIOS[name] = 1.0
    return dict(_RATIOS)


def socials_meta() -> dict:
    """Name und Markenfarbe je Plattform für die Vorschau (aus subtitles.SOCIALS)."""
    from .subtitles import SOCIALS
    return {k: {"name": v[0], "color": v[1],
                "parts": [["#FFFFFF" if c == "W" else (v[1] if c == "c" else c), c == "c", path] for c, path in v[2]]}
            for k, v in SOCIALS.items()}

