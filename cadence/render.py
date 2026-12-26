"""Rendert einen Clip: Ausschnitt, Hochformat, eingebrannte Untertitel, Lautheit für Social Media.

Ton und Bild werden getrennt verarbeitet und erst am Ende zusammengefügt. Hintergrund: ffmpeg 9.1
hängt reproduzierbar, wenn im selben Durchlauf Bildfilter und Audiofilter mit Vorlauf
(loudnorm, alimiter) laufen. Den Ton bearbeiten wir deshalb selbst in numpy.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import wave
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import config, reframe, subtitles

AUDIO_SR = 48000
TARGET_SPEECH_DB = -16.0  # mittlerer Pegel aktiver Sprache, entspricht grob -14 LUFS
PEAK_LIMIT = 0.89         # ca. -1 dBFS


def _ffmpeg(args: list[str], cwd: Path | None = None, timeout: float = 300, stdout=subprocess.PIPE) -> subprocess.CompletedProcess:
    cmd = [config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y", *args]
    try:
        proc = subprocess.run(cmd, cwd=cwd, stdout=stdout, stderr=subprocess.PIPE,
                              stdin=subprocess.DEVNULL, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"ffmpeg reagiert nicht (Timeout nach {timeout:.0f}s): {' '.join(args[:12])} …")
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg fehlgeschlagen:\n{proc.stderr.decode('utf-8', 'replace')[-2000:]}")
    return proc


def read_audio(video: Path, start: float, end: float, sr: int = AUDIO_SR, track=None) -> np.ndarray:
    """Roher Stereo-Ton des Ausschnitts als float32-Array (samples, 2). track: Spur, "mix" oder None."""
    from .audio_tracks import input_audio_args

    raw = _ffmpeg(["-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i", str(video),
                   *input_audio_args(video, track), "-vn", "-ac", "2", "-ar", str(sr), "-f", "s16le", "-"], timeout=120).stdout
    return (np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0).reshape(-1, 2)


def speech_gain_db(audio: np.ndarray, sr: int = AUDIO_SR) -> float:
    """Nötige Verstärkung, damit aktive Sprache bei TARGET_SPEECH_DB liegt (Stille wird ignoriert)."""
    mono = audio.mean(axis=1)
    frame = sr // 20  # 50 ms
    n = len(mono) // frame
    if n == 0:
        return 0.0
    rms_db = 10 * np.log10(np.mean(mono[: n * frame].reshape(n, frame) ** 2, axis=1) + 1e-12)
    active = rms_db[rms_db > max(rms_db.max() - 35, -60)]
    if active.size == 0:
        return 0.0
    level = 10 * np.log10(np.mean(10 ** (active / 10)))
    return float(np.clip(TARGET_SPEECH_DB - level, -12.0, 20.0))


def level_audio(audio: np.ndarray, sr: int = AUDIO_SR) -> np.ndarray:
    """Verstärkung plus weicher Limiter, kurze Ein- und Ausblendung gegen Knackser."""
    out = audio * (10 ** (speech_gain_db(audio, sr) / 20))
    knee = 0.75 * PEAK_LIMIT
    mag = np.abs(out)
    over = mag > knee
    out[over] = np.sign(out[over]) * (knee + (PEAK_LIMIT - knee) * np.tanh((mag[over] - knee) / (PEAK_LIMIT - knee)))
    fade = min(len(out) // 2, int(0.01 * sr))
    if fade:
        ramp = np.linspace(0, 1, fade, dtype=np.float32)[:, None]
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]
    return out


def write_wav(path: Path, audio: np.ndarray, sr: int = AUDIO_SR) -> Path:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(audio.shape[1])
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
    return path


DEFAULT_OPTS = {"teaser": True, "jumpcuts": True, "progress_bar": False}
JUMP_GAP = 0.6    # nur Pausen ab dieser Länge (laut Wortzeiten) kommen infrage
JUMP_PAD = 0.16   # so viel Ruhe bleibt vor und nach jedem Schnitt stehen
JUMP_MIN_CUT = 0.25
# Schnitt/Tempo aus dem Stil: (Mindestpause laut Wortzeiten, Ruhe vor/nach dem Schnitt, kürzester Schnitt)
JUMP_LEVELS = {"sanft": (0.9, 0.20, 0.30), "normal": (JUMP_GAP, JUMP_PAD, JUMP_MIN_CUT), "stark": (0.35, 0.11, 0.15)}
ZOOM_MIN_CHUNK = 1.0  # kürzeste Einstellung zwischen zwei Zoom-Wechseln (s)
XFADE = 0.35      # weicher Bildübergang vom Cold Open in den Clip (nur Bild: der Ton beider Seiten bleibt vollständig)


def _silence_runs(audio, sr: int, rel_db: float = -18.0, win: float = 0.02) -> list[tuple[float, float]]:
    """Wirklich leise Abschnitte (relativ zur Sprachlautstärke des Clips) in Sekunden ab Clipbeginn."""
    import numpy as np
    mono = audio.mean(axis=1) if audio.ndim == 2 else audio
    n = int(sr * win)
    if len(mono) < n * 5:
        return []
    frames = mono[: len(mono) // n * n].reshape(-1, n)
    db = 20 * np.log10(np.sqrt((frames ** 2).mean(axis=1)) + 1e-9)
    thresh = np.percentile(db, 90) + rel_db
    quiet = db < thresh
    runs, start = [], None
    for i, q in enumerate(list(quiet) + [False]):
        if q and start is None:
            start = i
        elif not q and start is not None:
            runs.append((start * win, i * win))
            start = None
    return runs


def _snap_teaser(t: dict, words: list[dict]) -> tuple[float, float]:
    """Teaser auf ganze Wörter ziehen: kein angeschnittenes Wort am Anfang oder Ende. Von Hand gestellt ("genau") gilt er unverändert."""
    a, b = float(t["start"]), float(t["end"])
    if t.get("genau"):
        return a, b
    for w in words:
        if w["start"] < a < w["end"]:
            a = w["start"]
        if w["start"] < b < w["end"]:
            b = w["end"]
    # etwas Luft, aber nicht bis ins Nachbarwort hinein
    before = max((w["end"] for w in words if w["end"] <= a + 0.01), default=0.0)
    after = min((w["start"] for w in words if w["start"] >= b - 0.01), default=b + 1)
    return max(0.0, min(a - 0.02, max(a - 0.1, before))), max(b + 0.04, min(b + 0.2, after))


def edit_list(clip: dict, words: list[dict], opts: dict, audio=None, sr: int = 48000) -> list[dict]:
    """Schnittliste des Shorts: Teaser und Jump-Cuts, davon Füllwörter und gestrichene Satzteile abgezogen (feinschnitt.py), dann Handkorrekturen."""
    from . import handschnitt

    return handschnitt.apply(auto_list(clip, words, opts, audio, sr), clip)


def auto_list(clip: dict, words: list[dict], opts: dict, audio=None, sr: int = 48000) -> list[dict]:
    """Wie edit_list, aber ohne die Korrekturen von Hand (handschnitt.py)."""
    from . import feinschnitt

    return feinschnitt.subtract(_pause_list(clip, words, opts, audio, sr), clip, words)


def _pause_list(clip: dict, words: list[dict], opts: dict, audio, sr: int) -> list[dict]:
    """Schnittliste des Shorts: optional Teaser (Cold Open), dann der Clip mit Jump-Cuts.

    Jump-Cuts schneiden nur dort, wo der Ton tatsächlich leise ist – Wortzeiten allein sind zu
    ungenau und haben Wortanfänge/-enden abgeschnitten.
    Jedes Stück: {"src": "teaser"|"main", "start", "end"} in Sekunden des Originals.
    """
    start, end = float(clip["start"]), float(clip["end"])
    pieces = []
    t = clip.get("teaser")
    if t and not clip.get("teaser_aus") and (opts.get("teaser") or clip.get("teaser_manuell")):
        a, b = _snap_teaser(t, words)
        pieces.append({"src": "teaser", "start": a, "end": b})
    level = (opts.get("cut") or {}).get("jumpcuts", "normal")
    if not opts.get("jumpcuts") or level == "aus" or audio is None:
        pieces.append({"src": "main", "start": start, "end": end})
        return pieces
    gap, pad, min_cut = JUMP_LEVELS.get(level, JUMP_LEVELS["normal"])
    inside = [w for w in words if w["start"] >= start - 0.05 and w["end"] <= end + 0.05]
    silent = [(start + a, start + b) for a, b in _silence_runs(audio, sr)]
    cur = start
    for w1, w2 in zip(inside, inside[1:]):
        if w2["start"] - w1["end"] < gap:
            continue
        # längste echte Stille innerhalb der Lücke suchen
        best = None
        for a, b in silent:
            a, b = max(a, w1["end"]), min(b, w2["start"])
            if b - a > (best[1] - best[0] if best else 0):
                best = (a, b)
        if not best:
            continue
        cut_a, cut_b = best[0] + pad, best[1] - pad
        if cut_b - cut_a < min_cut:
            continue
        pieces.append({"src": "main", "start": cur, "end": cut_a})
        cur = cut_b
    pieces.append({"src": "main", "start": cur, "end": end})
    return [p for p in pieces if p["end"] - p["start"] > 0.1]


def clip_fps(video: str | Path) -> int:
    """Bildrate des Shorts: 60, wenn die Quelle so flüssig ist (Spiel und Untertitel bewegen sich dann weicher), sonst 30."""
    return 60 if reframe.video_info(str(video)).fps >= 49 else 30


def zoom_plan(pieces: list[dict], every: float, fps: int = 30, spans: list | None = None) -> list[list[tuple[int, dict | None]]]:
    """Zooms: pro Stück eine Liste (Frames, Zoom oder None) – nur Bild, der Ton bleibt durchgehend.
    Zoom = {"ab": Bild, bei dem dieser Abschnitt im Zoom einsetzt, "n": Bilder des ganzen Zooms, "rein", "raus": Bilder der Blenden}. Läuft ein
    Zoom über einen Schnitt, geht die Bewegung dort einfach weiter.

    Gewechselt wird an jedem Jump-Cut (kaschiert den Schnitt) und spätestens alle `every` Sekunden.
    Der Teaser (Cold Open) und der Anfang des Clips bleiben ungezoomt.
    spans: Zoomstellen aus dem KI-Feinschnitt (Quellzeiten); sie ersetzen den festen Takt.
    """
    if spans:
        from .feinschnitt import zoom_chunks
        return _zoom_moves([zoom_chunks(p, max(1, round((p["end"] - p["start"]) * fps)), fps, spans) for p in pieces], fps)
    plan, zoomed, since, first_main, nr = [], False, 0, True, 0
    step, min_chunk = max(1, round(every * fps)), round(ZOOM_MIN_CHUNK * fps)
    for p in pieces:
        frames = max(1, round((p["end"] - p["start"]) * fps))
        if p["src"] != "main" or every <= 0:
            plan.append([(frames, None)])
            continue
        if not first_main and since >= min_chunk:
            zoomed, since, nr = not zoomed, 0, nr + 1  # Wechsel auf dem Jump-Cut
        first_main = False
        chunks, left = [], frames
        while left > 0:
            n = min(left, max(1, step - since))
            if left - n < min_chunk:  # kurzer Rest → an diese Einstellung anhängen
                n = left
            chunks.append((n, (nr, "langsam" if nr % 4 == 3 else "schnell") if zoomed else None))  # jeder zweite Zoom fährt langsam heran
            left -= n
            since += n
            if left > 0:
                zoomed, since, nr = not zoomed, 0, nr + 1
        plan.append(chunks)
    return _zoom_moves(plan, fps)


ZOOM_REIN, ZOOM_RAUS = 0.4, 0.3  # Sekunden für weiches Heran- und Zurückfahren


def _zoom_moves(plan: list[list[tuple[int, tuple | None]]], fps: int) -> list[list[tuple[int, dict | None]]]:
    """(Nummer, Verlauf) je Abschnitt → Bewegung mit Blenden; derselbe Zoom über mehrere Abschnitte ist eine Bewegung."""
    total: dict = {}
    for chunks in plan:
        for n, z in chunks:
            if z:
                total[z] = total.get(z, 0) + n
    out, done = [], {}
    for chunks in plan:
        row = []
        for n, z in chunks:
            if not z:
                row.append((n, None))
                continue
            full = total[z]
            back = max(1, min(round(ZOOM_RAUS * fps), round(full * 0.35)))
            rise = max(1, full - back if z[1] == "langsam" else min(round(ZOOM_REIN * fps), round(full * 0.4)))
            row.append((n, {"ab": done.get(z, 0), "n": full, "rein": rise, "raus": back}))
            done[z] = done.get(z, 0) + n
        out.append(row)
    return out


def _zoom_times(plan: list[list[tuple[int, dict | None]]], fps: int) -> list[float]:
    """Zeitpunkte im Short, an denen die Zooms ganz nah sind (für die Endkontrolle)."""
    out, t = [], 0
    for chunks in plan:
        for n, z in chunks:
            peak = z and z["n"] - z["raus"] - 1
            if z and z["ab"] <= peak < z["ab"] + n:
                out.append(round((t + peak - z["ab"]) / fps, 2))
            t += n
    return out[:4]


CAM_NAME = re.compile(r"cam(?!p)|kamera|gesicht", re.I)
CAM_ANCHOR = (0.5, 0.4)  # auf diesen Punkt der Facecam wird gezoomt: Gesichter sitzen etwas über der Mitte


@lru_cache(maxsize=64)
def _still_strip(video: str, src: tuple, dst: tuple, minute: int) -> int:
    """Höhe (px im Short) einer feststehenden Leiste unten im Facecam-Feld, z. B. der Name im Stream-Overlay. 0 = keine.
    Erkannt daran, dass sich dort über 80 Sekunden nichts bewegt, darüber aber schon."""
    info = reframe.video_info(video)
    sx, sy, sw, sh = reframe._px(src, info.width, info.height)
    _, _, w, h = reframe._px(dst, config.OUT_W, config.OUT_H)
    gw, gh = w // 4, h // 4
    vf = f"crop={sw}:{sh}:{sx}:{sy},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},scale={gw}:{gh}:flags=area,format=gray"

    def grab(t: float):
        raw = _ffmpeg(["-ss", f"{t:.2f}", "-i", video, "-frames:v", "1", "-vf", vf, "-f", "rawvideo", "-"], timeout=60).stdout
        return np.frombuffer(raw, np.uint8).reshape(gh, gw).astype(np.int16) if len(raw) == gw * gh else None

    try:
        with ThreadPoolExecutor(4) as ex:
            frames = [f for f in ex.map(grab, [minute * 60 + k * 10 + 1 for k in range(9)]) if f is not None]
    except RuntimeError:
        return 0
    if len(frames) < 5:
        return 0
    moved = np.percentile(np.ptp(np.stack(frames), axis=0), 98, axis=1)  # je Zeile: wie stark ändern sich die lebhaftesten Stellen?
    if moved[-3:].min() > 8:  # ganz unten bewegt sich etwas: keine Leiste (Videorauschen liegt bei 3 bis 5)
        return 0
    n, limit = 0, 0.48 * float(np.median(moved))  # halbdurchsichtige Leisten lassen etwas Bewegung durchscheinen
    while n < gh and moved[gh - 1 - n] < limit:
        n += 1
    return n * 4 if 0.03 * gh <= n <= 0.25 * gh else 0  # mehr als ein Viertel ruhig: keine Leiste, sondern ein ruhiges Bild


def zoom_areas(layout: str, mask: dict | None, video: str | Path | None = None, start: float = 0.0) -> list[list[int]]:
    """Was beim Zoom näher kommt: die Facecam-Felder [x, y, b, h] im 1080×1920-Bild. Leer = das ganze Bild (keine eigene Facecam im Layout).
    Mit `video` bleibt eine feststehende Namensleiste unten außen vor."""
    if layout == "gaming":
        return [[0, 0, config.OUT_W, reframe.GAMING_CAM_H]]
    if layout != "mask" or not mask:
        return []
    cams = [l for l in mask.get("layers", []) if l.get("type") == "crop" and CAM_NAME.search(l.get("name") or "")]
    areas = []
    for l in cams:
        x, y, w, h = reframe._px(l["dst"], config.OUT_W, config.OUT_H)
        strip = _still_strip(str(video), tuple(l["src"]), tuple(l["dst"]), int(start // 60)) if video and l.get("fit") != "contain" else 0
        areas.append([x, y, w, h - strip])
    return [a for a in areas if a[2] * a[3] < 0.9 * config.OUT_W * config.OUT_H]


def _zoom_filter(strength: int, layout: str, areas: list[list[int]], z: dict) -> str:
    """Bewegter Zoom für einen Abschnitt (z aus zoom_plan). `perspective` rechnet auf Bruchteile von Pixeln genau; mit scale/crop würde das Bild beim
    langsamen Heranfahren zittern. Dieselbe Kurve zeichnet die Vorschau (web: LivePreview.jsx, zoomAt)."""
    f = f"(on-1+{z['ab']})"  # on zählt ab 1
    a, b = f"clip({f}/{z['rein']},0,1)", f"clip(({z['n']}-1-{f})/{z['raus']},0,1)"
    k = f"({a}*{a}*(3-2*{a})*{b}*{b}*(3-2*{b}))"
    cut = f"(1-1/(1+{strength / 100:.4f}*{k}))"  # Anteil, der an den Rändern wegfällt

    def move(px: float, py: float) -> str:
        left, right, top, bottom = f"W*{cut}*{px}", f"W-W*{cut}*{1 - px:.3f}", f"H*{cut}*{py}", f"H-H*{cut}*{1 - py:.3f}"
        pts = {"x0": left, "y0": top, "x1": right, "y1": top, "x2": left, "y2": bottom, "x3": right, "y3": bottom}
        return "perspective=" + ":".join(f"{n}='{e}'" for n, e in pts.items()) + ":interpolation=cubic:sense=source:eval=frame"

    if areas:  # nur die Facecam: Feld ausschneiden, vergrößern, an dieselbe Stelle zurücklegen
        return ",".join(f"split[za{n}][zb{n}];[zb{n}]crop={w}:{h}:{x}:{y},{move(*CAM_ANCHOR)}[zc{n}];[za{n}][zc{n}]overlay={x}:{y}"
                        for n, (x, y, w, h) in enumerate(areas))
    return move(0.5, 0.5 if layout in ("gaming", "fit", "mask") else 0.38)  # Gesicht sitzt eher im oberen Drittel


def render_clip(video: Path, clip: dict, words: list[dict], out_dir: Path, layout: str = "face",
                facecam=None, with_subs: bool = True, log=print, audio_track=None, sub_style: dict | None = None,
                opts: dict | None = None, mask: dict | None = None) -> Path:
    import numpy as np

    from . import feinschnitt, fuellwoerter, handschnitt, untertitel

    opts = {**DEFAULT_OPTS, **(opts or {})}
    words = feinschnitt.words_for(clip, fuellwoerter.words_for(clip, words))
    out_dir.mkdir(parents=True, exist_ok=True)
    video = video.resolve()
    stem = f"{clip['id']:02d}_{slug(clip.get('title', 'clip'))}"
    out_mp4 = out_dir / f"{stem}.mp4"
    work = out_dir / f"_{stem}"
    work.mkdir(exist_ok=True)
    start, end = float(clip["start"]), float(clip["end"])
    FPS = clip_fps(video)
    enc_hq = [x if x != "21" else "18" for x in config.video_encoder()]  # Zwischenstufe in höherer Qualität

    # 1) Bild für Clip (und Teaser) im Hochformat rendern
    bases = {}
    used_layout = layout
    cut = opts.get("cut") or {}
    clip_audio = read_audio(video, start, end, track=audio_track) if opts.get("jumpcuts") and cut.get("jumpcuts") != "aus" else None
    pieces = edit_list(clip, words, opts, audio=clip_audio, sr=AUDIO_SR)
    words = handschnitt.fit_words(words, pieces, clip)
    teaser_piece = next((p for p in pieces if p["src"] == "teaser"), None)
    for src, (a, b) in {"main": (start, end),
                        **({"teaser": (teaser_piece["start"], teaser_piece["end"])} if teaser_piece else {})}.items():
        vf, used_layout_src = reframe.build_video_filter(layout, str(video), a, b, facecam=facecam, log=log, mask=mask)
        if src == "main":
            used_layout = used_layout_src
        f = work / f"{src}.mp4"
        # Einstieg: etwas mehr Bild für die Überblendung (am Videoende steht das letzte Bild)
        more, hold = (XFADE + 0.1, f",tpad=stop_mode=clone:stop_duration={XFADE + 0.1}") if src == "teaser" else (0.0, "")
        _ffmpeg(["-ss", f"{a:.3f}", "-t", f"{b - a + more:.3f}", "-i", str(video), "-an", "-filter_complex", f"[0:v]{vf},fps={FPS}{hold}[v]",
                 "-map", "[v]", *enc_hq, "-pix_fmt", "yuv420p", f.name], cwd=work, timeout=max(120, (b - a) * 10))
        bases[src] = (f, a)

    # 2) Stücke schneiden (bildgenau) + Ton zusammensetzen + Wortzeiten auf die neue Zeitachse legen
    seg_files, audio, out_words, t = [], np.zeros((0, 2), np.float32), [], 0.0
    timeline = []
    fade = int(AUDIO_SR * 0.012)
    ramp = np.linspace(0, 1, max(fade, 1), dtype=np.float32)[:, None]
    xfade_at = None
    pmap = []  # (Quell-Start, Quell-Ende, Short-Start) der Clip-Stücke – für B-Roll an Textstellen
    plan = zoom_plan(pieces, float(cut.get("zoom_alle") or 0), FPS, feinschnitt.zooms(clip))
    zoom_args = (feinschnitt.strength(clip, cut.get("zoom_staerke")), used_layout, zoom_areas(used_layout, mask, video, start))
    blend = 0  # Bilder der Überblendung Einstieg → Clip; ist die erste Einstellung zu kurz dafür, gibt es einen harten Schnitt
    if len(pieces) > 1 and pieces[0]["src"] == "teaser" and min(plan[0][0][0], plan[1][0][0]) > XFADE * 2 * FPS:
        blend = round(XFADE * FPS)
    for i, p in enumerate(pieces):
        base, base_start = bases[p["src"]]
        frames = sum(n for n, _ in plan[i])
        dur = frames / FPS
        off = 0
        for j, (n, zoomed) in enumerate(plan[i]):
            seg = work / f"s{i:03d}_{j:02d}.mp4"
            _ffmpeg(["-ss", f"{p['start'] - base_start + off / FPS:.3f}", "-i", base.name, "-frames:v", str(n + (blend if i == 0 else 0)), "-an",
                     *(["-vf", _zoom_filter(*zoom_args, zoomed)] if zoomed else []), *enc_hq, "-pix_fmt", "yuv420p", seg.name], cwd=work, timeout=120)
            seg_files.append(seg)
            off += n
        a = read_audio(video, p["start"], p["start"] + dur, track=audio_track)
        need = int(round(dur * AUDIO_SR))
        a = a[:need] if len(a) >= need else np.concatenate([a, np.zeros((need - len(a), 2), np.float32)])
        if i == 1 and blend:
            xfade_at = t
        if len(a) > 2 * fade:
            a[:fade] *= ramp
        if len(a) > 2 * fade:
            a[-fade:] *= ramp[::-1]
        audio = np.concatenate([audio, a])
        if p["src"] == "main":
            pmap.append((p["start"], p["start"] + dur, t))
        timeline.append({"src": p["src"], "start": p["start"], "end": p["start"] + dur, "o0": t})
        for w in words:
            if w["start"] >= p["start"] - 0.02 and w["end"] <= p["start"] + dur + 0.05:
                out_words.append({**w, "src": w["start"], "start": w["start"] - p["start"] + t, "end": w["end"] - p["start"] + t,
                                  "teaser": p["src"] == "teaser"})
        t += dur
    total = t
    out_words = untertitel.apply(out_words, clip, timeline)
    if xfade_at is not None:
        # die ersten beiden Stücke per xfade verbinden, Rest normal anhängen
        _ffmpeg(["-i", seg_files[0].name, "-i", seg_files[1].name, "-filter_complex",
                 f"[0:v][1:v]xfade=transition=fade:duration={blend / FPS:.4f}:offset={xfade_at:.4f},fps={FPS}[v]",
                 "-map", "[v]", *enc_hq, "-pix_fmt", "yuv420p", "x01.mp4"], cwd=work, timeout=120)
        seg_files = [work / "x01.mp4", *seg_files[2:]]
    (work / "liste.txt").write_text("".join(f"file '{f.name}'\n" for f in seg_files), encoding="utf-8")
    _ffmpeg(["-f", "concat", "-safe", "0", "-i", "liste.txt", "-c", "copy", "bild.mp4"], cwd=work, timeout=300)
    # B-Roll-Einblendungen auf der fertigen Zeitachse (Ton nach der Pegelung der Stimme dazumischen)
    from . import bildanim, broll
    broll_entries = broll.timeline(clip.get("broll"), pmap, total, log=log)
    final_audio = broll.mix_audio(level_audio(audio), broll_entries, AUDIO_SR, log=log) if audio.size else audio
    if audio.size:
        final_audio = bildanim.mix(final_audio, broll_entries, AUDIO_SR)
        write_wav(work / "ton.wav", final_audio)

    # 3) Endmontage: Untertitel, Fortschrittsbalken, Caption
    filters, events, extra_styles = [], [], ""
    soc = opts.get("socials_cfg")
    outro, soc_box = 0.0, None
    if soc and any((v or "").strip() for v in soc["handles"].values()):
        font = (sub_style or {}).get("font") or subtitles.FONT
        outro, s0, s1 = subtitles.socials_times(soc, total)
        if soc.get("mode") == "outro":
            y_rel = 0.36
            events.append(subtitles.dim_event(s0, s1))
        else:
            y_rel = 0.47 if used_layout == "gaming" else 0.27
            if used_layout == "mask":  # nicht auf die Untertitel legen: darunter bzw. darüber
                sy = float(((mask or {}).get("subtitles") or {}).get("y", 0.7))
                n = sum(1 for v in soc["handles"].values() if (v or "").strip())
                block = 0.045 + 0.052 * n  # Überschrift + Zeilen, relativ zur Bildhöhe
                y_rel = sy + 0.08 if sy < 0.5 else max(0.06, sy - 0.07 - block)
        soc_box = (s0, s1, y_rel, y_rel + 0.045 + 0.052 * sum(1 for v in soc["handles"].values() if (v or "").strip()))
        extra_styles, soc_events = subtitles.socials_events(soc["handles"], s0, s1, y_rel=y_rel,
                                                            headline=soc.get("text", ""), font=font)
        events += soc_events
    if with_subs or events:
        ass = subtitles.write_ass(out_words if with_subs else [], 0, total + outro + 1, work / "untertitel.ass",
                                  layout=used_layout, style=sub_style, extra_events=events,
                                  sub_y=(mask or {}).get("subtitles", {}).get("y") if used_layout == "mask" else None,
                                  emphasis=clip.get("emphasis"), extra_styles=extra_styles)
        if outro:
            filters.append(f"tpad=stop_mode=clone:stop_duration={outro}")
        filters.append(f"ass={ass.name}{subtitles.fontsdir_option()}")
    if outro and audio.size:
        write_wav(work / "ton.wav", np.concatenate([final_audio, np.zeros((int(outro * AUDIO_SR), 2), np.float32)]))
    total_out = total + outro
    chain = "[0:v]" + (",".join(filters) if filters else "null")
    if opts.get("progress_bar"):
        # Farbiger Streifen, der Bild für Bild von links hereinschiebt (overlay wertet t pro Frame aus)
        color = (sub_style or {}).get("highlight", "#FFE500").lstrip("#") or "FFE500"
        chain += (f"[base];color=c=0x{color}:s={config.OUT_W}x14:r={FPS}[bar];"
                  f"[base][bar]overlay=x=-w+w*min(t/{total:.3f}\\,1):y=H-14:eval=frame:shortest=1")
    # Caption (Aufhänger-Text) ganz oben, ab dem ersten Bild – dasselbe PNG wie in der Live-Vorschau
    from . import caption, einblendung
    cap = caption.build(clip, opts.get("caption_cfg"), total)
    sub_y = float(((mask or {}).get("subtitles") or {}).get("y", 0.7)) if used_layout == "mask" \
        else subtitles._y_for(used_layout, (sub_style or {}).get("position", "mitte"), config.OUT_H) / config.OUT_H
    texts = feinschnitt.texts(clip, pmap, total, cap, sub_y, soc_box, zoom_areas(used_layout, mask), broll_entries)
    for k, x in enumerate(texts):
        imgs, pts = einblendung.frames(list(x["imgs"]), FPS, x["t1"] - x["t0"])
        for n, im in enumerate(imgs):
            im.save(work / f"text{k}_{n:03d}.png", compress_level=1)
        cx, cy = x["x"] + x["w"] / 2 - imgs[0].width / 2, x["y"] + x["h"] / 2 - imgs[0].height / 2
        chain += (f"[vt{k}];movie=text{k}_%03d.png,format=rgba,settb=1/{FPS},setpts={round(x['t0'] * FPS)}+{pts}[tx{k}];"
                  f"[vt{k}][tx{k}]overlay=x={round(cx)}:y={round(cy)}:enable='gte(t,{x['t0']:.3f})*lt(t,{x['t1']:.3f})'")
    if cap:
        cap["img"].save(work / "caption.png")
        chain += (f"[ohnecap];movie=caption.png,format=rgba[cap];"
                  f"[ohnecap][cap]overlay=x={cap['x']}:y={cap['y']}:enable='gte(t,{cap['from']:.3f})*lt(t,{cap['until']:.3f})'")
    # Bild-Ebenen der Maske (Logos, Rahmen) erst hier: stehen bei Zooms ruhig, Untertitel liegen darüber
    src, pre = "0:v", reframe.mask_image_chain(mask if used_layout == "mask" else None, "0:v", "mimg")
    if pre:
        src = "mimg"
    # B-Roll darüber (unter Untertiteln/Balken), eigene Eingänge nach Bild und Ton
    broll_pre, broll_inputs = broll.video_chain(broll_entries, src, "brl", 2 if audio.size else 1, FPS, work)
    if broll_pre:
        pre += broll_pre
        src = "brl"
    if pre:
        chain = pre + chain.replace("[0:v]", f"[{src}]", 1)
    chain += "[v]"
    inputs = ["-i", "bild.mp4"] + (["-i", "ton.wav"] if audio.size else []) + broll_inputs
    maps = ["-map", "[v]"] + (["-map", "1:a", "-c:a", "aac", "-b:a", "192k"] if audio.size else [])
    _ffmpeg([*inputs, "-filter_complex", chain, *maps, *config.video_encoder(), "-pix_fmt", "yuv420p", "-shortest",
             "-movflags", "+faststart", str(out_mp4.resolve())], cwd=work, timeout=max(120, total_out * 10))
    for f in (work / "untertitel.ass",):
        if f.exists():
            f.replace(out_dir / f"{stem}.ass")
    shutil.rmtree(work, ignore_errors=True)
    clip["rendered_duration"] = round(total_out, 2)
    # Vorschaubild (Übersicht, Plattformen): ein Bild, auf dem die Caption steht
    clip["cover_at"] = round(cap["from"] + min(1.0, (cap["until"] - cap["from"]) / 2), 2) if cap else round(min(2.0, total / 3), 2)
    clip["cuts"] = sum(1 for p in pieces if p["src"] == "main") - 1
    clip["zooms"] = sum(1 for chunks in plan for _, z in chunks if z and not z["ab"])
    clip["broll_count"] = len(broll_entries)
    # Stellen, die sich die KI nach dem Rendern ansieht (feinschnitt.check): Einblendungen und Zooms
    clip["kontrollzeiten"] = [round((x["t0"] + x["t1"]) / 2, 2) for x in texts] + _zoom_times(plan, FPS)
    return out_mp4


def slug(text: str, max_len: int = 40) -> str:
    import unicodedata

    repl = {"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue"}
    text = "".join(repl.get(ch, ch) for ch in text)
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()  # é → e, Emojis weg
    keep = "".join(ch if ch.isalnum() else "-" for ch in text).strip("-").lower()
    while "--" in keep:
        keep = keep.replace("--", "-")
    return keep[:max_len].strip("-") or "clip"
