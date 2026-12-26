"""Bestimmt, wie ein Querformat-Video ins Hochformat 9:16 gebracht wird.

Layouts:
  face    – Kamera folgt dem Gesicht (Podcasts/Interviews). Bewegt sich nur, wenn das Gesicht
            den Bildausschnitt verlässt, und springt dann wie ein harter Kameraschnitt.
  gaming  – Facecam oben, Spiel unten. Facecam wird automatisch gesucht (oder --facecam), der
            Spielbereich ist der Teil neben der Facecam-Spalte (oder --spiel) und wird komplett gezeigt.
  center  – statischer Ausschnitt aus der Mitte.
  fit     – ganzes Bild mittig, darunter/darüber unscharfer Hintergrund.
  mask    – eigene Maske aus dem Masken-Editor (Ausschnitte, Hintergrund, Bilder; siehe masks.py).

Für die Analyse liefert ffmpeg verkleinerte Einzelbilder in einem Rutsch. Das ist bei AV1/VP9 und
großen Auflösungen um ein Vielfaches schneller als einzelnes Springen mit OpenCV.
"""
from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from . import config
from .config import OUT_H, OUT_W

SAMPLE_FPS = 2.0
ANALYSIS_W = 1280      # Analysebreite: kleine Facecam-Gesichter brauchen genug Pixel
DEADZONE = 0.10        # Anteil der Bildbreite, den das Gesicht wandern darf, bevor die Kamera folgt
CONFIRM_SAMPLES = 2    # so viele Samples in Folge außerhalb, bevor geschnitten wird
GAMING_CAM_H = 640     # Höhe der Facecam-Zone im 1080x1920-Bild
FACECAM_PROBE_SEC = 30 # so viele Sekunden werden zur Facecam-Suche analysiert

Box = tuple[int, int, int, int]  # x, y, w, h in Originalpixeln


@dataclass
class VideoInfo:
    width: int
    height: int
    fps: float


def video_info(path: str) -> VideoInfo:
    out = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-select_streams", "v:0",
                          "-show_entries", "stream=width,height,avg_frame_rate", "-of", "json", path],
                         capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60, check=True).stdout
    s = json.loads(out)["streams"][0]
    num, _, den = s.get("avg_frame_rate", "30/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 30.0
    return VideoInfo(int(s["width"]), int(s["height"]), fps or 30.0)


def read_frames(path: str, start: float, end: float, info: VideoInfo,
                fps: float = SAMPLE_FPS, width: int = ANALYSIS_W) -> tuple[list[np.ndarray], float]:
    """Verkleinerte BGR-Bilder im Abstand 1/fps. Liefert (Bilder, Skalierungsfaktor Analyse→Original)."""
    width = min(width, info.width) // 2 * 2
    height = int(round(info.height * width / info.width)) // 2 * 2
    cmd = [config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error",
           "-ss", f"{start:.3f}", "-t", f"{max(end - start, 0.5):.3f}", "-i", path, "-an",
           "-vf", f"fps={fps},scale={width}:{height}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"]
    raw = subprocess.run(cmd, capture_output=True, stdin=subprocess.DEVNULL,
                         timeout=max(120, (end - start) * 5)).stdout
    size = width * height * 3
    frames = [np.frombuffer(raw[i:i + size], np.uint8).reshape(height, width, 3)
              for i in range(0, len(raw) - size + 1, size)]
    return frames, info.width / width


_detector = None
_DEBUG = bool(__import__("os").environ.get("CF_DEBUG"))


def _debug(msg: str) -> None:
    if _DEBUG:
        print(msg)


def _faces(frame: np.ndarray) -> list[Box]:
    """Gesichter im Analysebild. Nutzt die in OpenCV enthaltene Haar-Kaskade."""
    global _detector
    if _detector is None:
        _detector = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    gray = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
    found = _detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(22, 22))
    return [tuple(int(v) for v in f) for f in found]


def _even(v: float) -> int:
    return int(v) // 2 * 2


def _piecewise_expr(points: list[tuple[float, int]]) -> str:
    """[(t0, x0), (t1, x1), …] → ffmpeg-Ausdruck if(lt(t,t1),x0,if(lt(t,t2),x1,…))."""
    expr = str(points[-1][1])
    for i in range(len(points) - 2, -1, -1):
        expr = f"if(lt(t\\,{points[i + 1][0]:.2f})\\,{points[i][1]}\\,{expr})"
    return expr


# ---------------------------------------------------------------- face

def face_track_filter(path: str, start: float, end: float, info: VideoInfo) -> str:
    crop_w = _even(min(info.width, info.height * 9 / 16))
    max_x = info.width - crop_w
    frames, scale = read_frames(path, start, end, info)

    centers: list[tuple[float, float | None]] = []
    for i, fr in enumerate(frames):
        faces = _faces(fr)
        t = i / SAMPLE_FPS
        if faces:
            x, y, w, h = max(faces, key=lambda f: f[2] * f[3])  # größtes Gesicht = Hauptsprecher-Näherung
            centers.append((t, (x + w / 2) * scale))
        else:
            centers.append((t, None))

    known = [c for _, c in centers if c is not None]
    current = known[0] if known else info.width / 2
    points = [(0.0, current)]
    outside = 0
    for t, c in centers:
        if c is None:
            outside = 0
            continue
        if abs(c - current) > DEADZONE * info.width:
            outside += 1
            if outside >= CONFIRM_SAMPLES:
                current = c
                points.append((t, current))
                outside = 0
        else:
            outside = 0

    pts = [(t, _even(min(max(cx - crop_w / 2, 0), max_x))) for t, cx in points]
    return f"crop={crop_w}:{info.height}:{_piecewise_expr(pts)}:0,scale={OUT_W}:{OUT_H},setsar=1"


def center_filter(info: VideoInfo) -> str:
    crop_w = _even(min(info.width, info.height * 9 / 16))
    return f"crop={crop_w}:{info.height}:{_even((info.width - crop_w) / 2)}:0,scale={OUT_W}:{OUT_H},setsar=1"


def _fit_chain(src: str, w: int, h: int, out: str, tag: str) -> str:
    """Ganzes Bild in w×h einpassen, Rest mit unscharfer Vergrößerung füllen."""
    return (f"{src}split[{tag}a][{tag}b];"
            f"[{tag}a]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},boxblur=30:5[{tag}bg];"
            f"[{tag}b]scale={w}:{h}:force_original_aspect_ratio=decrease[{tag}fg];"
            f"[{tag}bg][{tag}fg]overlay=(W-w)/2:(H-h)/2{out}")


def fit_filter() -> str:
    return _fit_chain("", OUT_W, OUT_H, ",setsar=1", "f")


# ---------------------------------------------------------------- gaming

def _skin_ratio(bgr: np.ndarray) -> float:
    """Anteil hautfarbener Pixel (YCrCb-Bereich, funktioniert für helle bis dunkle Hauttöne)."""
    if bgr.size == 0:
        return 0.0
    ycc = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    mask = cv2.inRange(ycc, (40, 133, 77), (255, 173, 127))
    return float(mask.mean() / 255)


def find_face(path: str, start: float, end: float, info: VideoInfo) -> tuple[float, float, float] | None:
    """Sucht das Gesicht in der Facecam, liefert Mitte x, y und Breite in Pixeln der Quelle: Gesichtstreffer an einer festen Stelle, an der sich das Bild bewegt.

    Statische Overlay-Grafiken, die der Detektor fälschlich für Gesichter hält, fallen über das
    Bewegungskriterium heraus.
    """
    frames, scale = read_frames(path, start, min(end, start + FACECAM_PROBE_SEC), info)
    if len(frames) < 4:
        return None
    clusters: list[dict] = []
    for fr in frames:
        for (x, y, w, h) in _faces(fr):
            cx, cy = x + w / 2, y + h / 2
            for c in clusters:
                if abs(cx - c["cx"]) < c["w"] * 0.6 and abs(cy - c["cy"]) < c["w"] * 0.6:
                    c["boxes"].append((x, y, w, h))
                    n = len(c["boxes"])
                    c["cx"] += (cx - c["cx"]) / n
                    c["cy"] += (cy - c["cy"]) / n
                    break
            else:
                clusters.append({"cx": cx, "cy": cy, "w": w, "boxes": [(x, y, w, h)]})

    gray = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.int16) for f in frames]
    best, best_score = None, 0.0
    for c in clusters:
        hits = len(c["boxes"])
        if hits < max(2, len(frames) * 0.1):
            continue
        arr = np.array(c["boxes"], dtype=float)
        x, y = int(np.median(arr[:, 0])), int(np.median(arr[:, 1]))
        w = int(np.median(arr[:, 2]))
        face = [g[y:y + w, x:x + w] for g in gray]
        motion = float(np.mean([np.abs(a - b).mean() for a, b in zip(face, face[1:])]))
        skin = float(np.mean([_skin_ratio(f[y:y + w, x:x + w]) for f in frames[:: max(1, len(frames) // 8)]]))
        score = hits * skin * (1.0 if motion > 0.8 else 0.2)
        _debug(f"    Kandidat ({x * scale:.0f},{y * scale:.0f}) Treffer={hits} Haut={skin:.2f} Bewegung={motion:.1f}")
        if skin > 0.2 and score > best_score:
            best, best_score = (x, y, w, w), score
    if not best:
        return None

    x, y, w, _ = (v * scale for v in best)
    return x + w / 2, y + w / 2, w


def cam_window(path: str, at: float, face: tuple[float, float, float], info: VideoInfo) -> tuple[float, float, float, float]:
    """Kamerafenster rund um das Gesicht (links, oben, rechts, unten in Pixeln): gerade Kanten, die auf ganzer Länge durchgehen, wie sie ein Overlay-Rahmen
    hat. Wo keine zu finden ist, gilt der Bildrand."""
    frames = [read_frames(path, at + k * 6, at + k * 6 + 1, info) for k in range(5)]
    scale = frames[0][1] if frames else 1.0
    still = np.median(np.stack([f[0] for f, _ in frames if f]), axis=0)  # Bewegtes verschwindet, der Rahmen bleibt
    cx, cy, w = (v / scale for v in face)
    H, W = still.shape[:2]

    def edge(img, mid: float, across: float, step: int) -> float:
        """Nächste durchgehende Kante ab dem Gesicht in Richtung step (img: Zeilen quer zur Suchrichtung)."""
        n = img.shape[1]
        band = img[max(0, int(across - w * 0.7)):int(across + w * 0.7)].astype(np.float32)
        diff = np.abs(band[:, 2:] - band[:, :-2]).max(axis=2)
        score = np.percentile(diff, 25, axis=0)  # an drei Vierteln der Höhe muss die Kante zu sehen sein
        k = int(mid + step * w * 0.55)
        while 1 <= k < n - 1:
            if score[k - 1] > 22:
                return float(k + (-2 if step > 0 else 2))
            k += step
        return float(n if step > 0 else 0)

    turned = still.swapaxes(0, 1)
    return (edge(still, cx, cy, -1) * scale, edge(turned, cy, cx, -1) * scale, min(edge(still, cx, cy, 1), W) * scale, min(edge(turned, cy, cx, 1), H) * scale)


def detect_facecam(path: str, start: float, end: float, info: VideoInfo, log=print) -> Box | None:
    """Facecam-Ausschnitt rund um das gefundene Gesicht."""
    face = find_face(path, start, end, info)
    if not face:
        return None
    cx, cy, w = face
    box_h = min(w * 2.8, info.height)
    box_w = min(box_h * OUT_W / GAMING_CAM_H, info.width)
    bx = min(max(cx - box_w / 2, 0), info.width - box_w)
    by = min(max(cy - box_h / 2, 0), info.height - box_h)
    x0, y0, x1, y1 = cam_window(path, start, face, info)  # nicht über das Kamerafenster hinaus ins Overlay
    x0, y0, x1, y1 = max(bx, x0), max(by, y0), min(bx + box_w, x1), min(by + box_h, y1)
    if x1 - x0 > 1.3 * w and y1 - y0 > 1.1 * w:
        bx, by, box_w, box_h = x0, y0, x1 - x0, y1 - y0
    return _even(bx), _even(by), _even(box_w), _even(box_h)


def guess_game_area(cam: Box, info: VideoInfo) -> Box:
    """Spielbereich = alles neben der Facecam-Spalte (typisches Overlay: Cam + Chat seitlich)."""
    x, y, w, h = cam
    cx = x + w / 2
    if cx > info.width * 0.6:
        return 0, 0, _even(x), info.height
    if cx < info.width * 0.4:
        return _even(x + w), 0, _even(info.width - x - w), info.height
    return 0, 0, info.width, info.height


def _rel_box(rel, info: VideoInfo) -> Box:
    fx, fy, fw, fh = rel
    return _even(fx * info.width), _even(fy * info.height), _even(fw * info.width), _even(fh * info.height)


def gaming_filter(path: str, start: float, end: float, info: VideoInfo,
                  facecam=None, game=None, log=print) -> str | None:
    cam = _rel_box(facecam, info) if facecam else detect_facecam(path, start, end, info, log=log)
    if not cam:
        return None
    gx, gy, gw, gh = _rel_box(game, info) if game else guess_game_area(cam, info)
    x, y, w, h = cam
    game_h = OUT_H - GAMING_CAM_H
    log(f"  Facecam {w}x{h} bei ({x},{y}), Spielbereich {gw}x{gh} bei ({gx},{gy})")
    return (f"split[cam][game];"
            f"[cam]crop={w}:{h}:{x}:{y},scale={OUT_W}:{GAMING_CAM_H}:force_original_aspect_ratio=increase,"
            f"crop={OUT_W}:{GAMING_CAM_H}[c];"
            + _fit_chain(f"[game]crop={gw}:{gh}:{gx}:{gy},", OUT_W, game_h, "[g]", "g") + ";"
            f"[c][g]vstack,setsar=1")


# ---------------------------------------------------------------- eigene Masken (siehe masks.py)

def _filter_path(path) -> str:
    """Pfad für den movie-Filter: Schrägstriche, Doppelpunkt maskiert, in Hochkommas (Leerzeichen erlaubt)."""
    return "'" + str(path).replace("\\", "/").replace(":", "\\:") + "'"


def _mask_file(mask: dict, name: str | None):
    if not name:
        return None
    f = (Path(mask.get("dir") or ".") / Path(name).name).resolve()  # absolut: ffmpeg läuft in einem Arbeitsordner
    return f if f.is_file() else None


def _px(box, w: int, h: int) -> tuple[int, int, int, int]:
    x, y, bw, bh = box
    pw, ph = max(2, _even(bw * w)), max(2, _even(bh * h))
    px, py = min(_even(x * w), w - pw), min(_even(y * h), h - ph)
    return max(px, 0), max(py, 0), pw, ph


def _image_overlays(mask: dict, cur: str, out: str | None) -> tuple[list[str], str]:
    """Bild-Ebenen (PNG/Logos) über cur legen. Sie liegen immer über den Ausschnitten und werden ins Zielfeld
    eingepasst (Seitenverhältnis bleibt). Fehlende Dateien werden übersprungen."""
    from . import broll

    parts = []
    imgs = [(l, _mask_file(mask, l.get("file"))) for l in mask.get("layers", []) if l.get("type") == "image"]
    imgs = [(l, f) for l, f in imgs if f]
    for j, (l, f) in enumerate(imgs):
        dx, dy, dw, dh = _px(l["dst"], OUT_W, OUT_H)
        nxt = out if (out and j == len(imgs) - 1) else f"mq{j}"
        parts.append(f"movie={_filter_path(f)},{broll._contain(str(f), dw, dh)},format=rgba[mi{j}]")
        parts.append(f"[{cur}][mi{j}]overlay=x={dx}+({dw}-w)/2:y={dy}+({dh}-h)/2[{nxt}]")
        cur = nxt
    return parts, cur


def mask_filter(mask: dict, info: VideoInfo, images: bool = False) -> str:
    """Maske → ffmpeg-Filter (nach "[0:v]" einzusetzen, endet unbeschriftet).

    images=False: Bild-Ebenen weglassen – der Renderer legt sie erst in der Endmontage darüber, damit Logos bei
    Punch-in-Zooms ruhig stehen bleiben (mask_image_chain). Für Vorschau/Storyboard images=True.
    """
    crops = [l for l in mask.get("layers", []) if l.get("type") == "crop"]
    if not crops:
        raise ValueError("Maske ohne Bildausschnitt")
    n = len(crops)
    parts = [f"split={n + 1}[mb]" + "".join(f"[m{i}]" for i in range(n))]
    bg = mask.get("background") or {}
    bg_img = _mask_file(mask, bg.get("image")) if bg.get("type") == "image" else None
    if bg.get("type") == "color":
        c = (bg.get("color") or "#000000").lstrip("#")
        parts.append(f"[mb]scale={OUT_W}:{OUT_H},setsar=1,drawbox=x=0:y=0:w=iw:h=ih:color=0x{c}:t=fill[bg]")
    elif bg_img:
        parts.append(f"[mb]scale={OUT_W}:{OUT_H},setsar=1[bgr]")
        parts.append(f"movie={_filter_path(bg_img)},scale={OUT_W}:{OUT_H}:force_original_aspect_ratio=increase,"
                     f"crop={OUT_W}:{OUT_H},setsar=1[bgi]")
        parts.append("[bgr][bgi]overlay=0:0[bg]")
    else:
        parts.append(f"[mb]scale={OUT_W}:{OUT_H}:force_original_aspect_ratio=increase,crop={OUT_W}:{OUT_H},"
                     f"boxblur=30:5,setsar=1[bg]")
    cur = "bg"
    for i, l in enumerate(crops):
        sx, sy, sw, sh = _px(l["src"], info.width, info.height)
        dx, dy, dw, dh = _px(l["dst"], OUT_W, OUT_H)
        if l.get("fit") == "contain":
            parts.append(f"[m{i}]crop={sw}:{sh}:{sx}:{sy},scale={dw}:{dh}:force_original_aspect_ratio=decrease:"
                         f"force_divisible_by=2,setsar=1[c{i}]")
            parts.append(f"[{cur}][c{i}]overlay=x={dx}+({dw}-w)/2:y={dy}+({dh}-h)/2[o{i}]")
        else:
            parts.append(f"[m{i}]crop={sw}:{sh}:{sx}:{sy},scale={dw}:{dh}:force_original_aspect_ratio=increase,"
                         f"crop={dw}:{dh},setsar=1[c{i}]")
            parts.append(f"[{cur}][c{i}]overlay={dx}:{dy}[o{i}]")
        cur = f"o{i}"
    if images:
        img_parts, cur = _image_overlays(mask, cur, None)
        parts += img_parts
    parts.append(f"[{cur}]setsar=1")
    return ";".join(parts)


def mask_image_chain(mask: dict | None, src: str, out: str) -> str:
    """Bild-Ebenen für die Endmontage: "[src]…[out];" oder "" ohne Bilder."""
    if not mask:
        return ""
    parts, cur = _image_overlays(mask, src, out)
    return (";".join(parts) + ";") if parts else ""


def build_video_filter(layout: str, path: str, start: float, end: float,
                       facecam=None, game=None, log=print, mask: dict | None = None,
                       images: bool = False) -> tuple[str, str]:
    """Liefert (ffmpeg-Filter, tatsächlich genutztes Layout)."""
    info = video_info(path)
    if layout == "mask":
        if not mask:
            log("  Maske fehlt im Job – nutze 'fit'.")
            return fit_filter(), "fit"
        return mask_filter(mask, info, images=images), "mask"
    if layout == "face":
        return face_track_filter(path, start, end, info), "face"
    if layout == "gaming":
        vf = gaming_filter(path, start, end, info, facecam, game, log=log)
        if vf:
            return vf, "gaming"
        log("  Keine Facecam gefunden – nutze 'fit'.")
        return fit_filter(), "fit"
    if layout == "center":
        return center_filter(info), "center"
    if layout == "fit":
        return fit_filter(), "fit"
    raise ValueError(f"Unbekanntes Layout '{layout}'")
