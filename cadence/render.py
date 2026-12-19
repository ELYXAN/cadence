"""Rendert einen Clip: Ausschnitt, Hochformat, eingebrannte Untertitel, Lautheit für Social Media.

Ton und Bild werden getrennt verarbeitet und erst am Ende zusammengefügt. Hintergrund: ffmpeg 9.1
hängt reproduzierbar, wenn im selben Durchlauf Bildfilter und Audiofilter mit Vorlauf
(loudnorm, alimiter) laufen. Den Ton bearbeiten wir deshalb selbst in numpy.
"""
from __future__ import annotations

import shutil
import subprocess
import wave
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


DEFAULT_OPTS = {"hook_text": True, "teaser": True, "jumpcuts": True, "progress_bar": False}
FPS = 30
JUMP_GAP = 0.6    # nur Pausen ab dieser Länge (laut Wortzeiten) kommen infrage
JUMP_PAD = 0.16   # so viel Ruhe bleibt vor und nach jedem Schnitt stehen
JUMP_MIN_CUT = 0.25
# Schnitt/Tempo aus dem Stil: (Mindestpause laut Wortzeiten, Ruhe vor/nach dem Schnitt, kürzester Schnitt)
JUMP_LEVELS = {"sanft": (0.9, 0.20, 0.30), "normal": (JUMP_GAP, JUMP_PAD, JUMP_MIN_CUT), "stark": (0.35, 0.11, 0.15)}
ZOOM_MIN_CHUNK = 1.0  # kürzeste Einstellung zwischen zwei Zoom-Wechseln (s)
XFADE = 0.35      # weicher Übergang vom Cold Open in den Clip
HOOK_SECONDS = 3.2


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
    """Teaser auf ganze Wörter ziehen: kein angeschnittenes Wort am Anfang oder Ende."""
    a, b = float(t["start"]), float(t["end"])
    for w in words:
        if w["start"] < a < w["end"]:
            a = w["start"]
        if w["start"] < b < w["end"]:
            b = w["end"]
    return a - 0.1, b + 0.2


def edit_list(clip: dict, words: list[dict], opts: dict, audio=None, sr: int = 48000) -> list[dict]:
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


def zoom_plan(pieces: list[dict], every: float, fps: int = 30) -> list[list[tuple[int, bool]]]:
    """Punch-in-Zooms: pro Stück eine Liste (Frames, gezoomt?) – nur Bild, der Ton bleibt durchgehend.

    Gewechselt wird an jedem Jump-Cut (kaschiert den Schnitt) und spätestens alle `every` Sekunden.
    Der Teaser (Cold Open) und der Anfang des Clips bleiben ungezoomt.
    """
    plan, zoomed, since, first_main = [], False, 0, True
    step, min_chunk = max(1, round(every * fps)), round(ZOOM_MIN_CHUNK * fps)
    for p in pieces:
        frames = max(1, round((p["end"] - p["start"]) * fps))
        if p["src"] != "main" or every <= 0:
            plan.append([(frames, False)])
            continue
        if not first_main and since >= min_chunk:
            zoomed, since = not zoomed, 0  # Wechsel auf dem Jump-Cut
        first_main = False
        chunks, left = [], frames
        while left > 0:
            n = min(left, max(1, step - since))
            if left - n < min_chunk:  # kurzer Rest → an diese Einstellung anhängen
                n = left
            chunks.append((n, zoomed))
            left -= n
            since += n
            if left > 0:
                zoomed, since = not zoomed, 0
        plan.append(chunks)
    return plan


def _zoom_filter(strength: int, layout: str) -> str:
    z = 1 + strength / 100
    w, h = round(config.OUT_W * z / 2) * 2, round(config.OUT_H * z / 2) * 2
    y_rel = 0.5 if layout in ("gaming", "fit", "mask") else 0.38  # Gesicht sitzt eher im oberen Drittel
    return f"scale={w}:{h}:flags=lanczos,crop={config.OUT_W}:{config.OUT_H}:{(w - config.OUT_W) // 2}:{int((h - config.OUT_H) * y_rel)}"


def render_clip(video: Path, clip: dict, words: list[dict], out_dir: Path, layout: str = "face",
                facecam=None, with_subs: bool = True, log=print, audio_track=None, sub_style: dict | None = None,
                opts: dict | None = None, mask: dict | None = None) -> Path:
    import numpy as np

    opts = {**DEFAULT_OPTS, **(opts or {})}
    out_dir.mkdir(parents=True, exist_ok=True)
    video = video.resolve()
    stem = f"{clip['id']:02d}_{slug(clip.get('title', 'clip'))}"
    out_mp4 = out_dir / f"{stem}.mp4"
    work = out_dir / f"_{stem}"
    work.mkdir(exist_ok=True)
    start, end = float(clip["start"]), float(clip["end"])
    enc_hq = [x if x != "21" else "18" for x in config.video_encoder()]  # Zwischenstufe in höherer Qualität

    # 1) Bild für Clip (und Teaser) im Hochformat rendern
    bases = {}
    used_layout = layout
    cut = opts.get("cut") or {}
    clip_audio = read_audio(video, start, end, track=audio_track) if opts.get("jumpcuts") and cut.get("jumpcuts") != "aus" else None
    pieces = edit_list(clip, words, opts, audio=clip_audio, sr=AUDIO_SR)
    teaser_piece = next((p for p in pieces if p["src"] == "teaser"), None)
    for src, (a, b) in {"main": (start, end),
                        **({"teaser": (teaser_piece["start"], teaser_piece["end"])} if teaser_piece else {})}.items():
        vf, used_layout_src = reframe.build_video_filter(layout, str(video), a, b, facecam=facecam, log=log, mask=mask)
        if src == "main":
            used_layout = used_layout_src
        f = work / f"{src}.mp4"
        _ffmpeg(["-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", str(video), "-an", "-filter_complex", f"[0:v]{vf},fps={FPS}[v]",
                 "-map", "[v]", *enc_hq, "-pix_fmt", "yuv420p", f.name], cwd=work, timeout=max(120, (b - a) * 10))
        bases[src] = (f, a)

    # 2) Stücke schneiden (bildgenau) + Ton zusammensetzen + Wortzeiten auf die neue Zeitachse legen
    seg_files, audio, out_words, t = [], np.zeros((0, 2), np.float32), [], 0.0
    fade = int(AUDIO_SR * 0.012)
    ramp = np.linspace(0, 1, max(fade, 1), dtype=np.float32)[:, None]
    xfade_at = None
    pmap = []  # (Quell-Start, Quell-Ende, Short-Start) der Clip-Stücke – für B-Roll an Textstellen
    plan = zoom_plan(pieces, float(cut.get("zoom_alle") or 0), FPS)
    zoom_vf = _zoom_filter(int(cut.get("zoom_staerke") or 8), used_layout)
    for i, p in enumerate(pieces):
        base, base_start = bases[p["src"]]
        frames = sum(n for n, _ in plan[i])
        dur = frames / FPS
        off = 0
        for j, (n, zoomed) in enumerate(plan[i]):
            seg = work / f"s{i:03d}_{j:02d}.mp4"
            _ffmpeg(["-ss", f"{p['start'] - base_start + off / FPS:.3f}", "-i", base.name, "-frames:v", str(n), "-an",
                     *(["-vf", zoom_vf] if zoomed else []), *enc_hq, "-pix_fmt", "yuv420p", seg.name], cwd=work, timeout=120)
            seg_files.append(seg)
            off += n
        a = read_audio(video, p["start"], p["start"] + dur, track=audio_track)
        need = int(round(dur * AUDIO_SR))
        a = a[:need] if len(a) >= need else np.concatenate([a, np.zeros((need - len(a), 2), np.float32)])
        overlap = 0.0
        if i == 1 and pieces[0]["src"] == "teaser" and dur > XFADE * 2 and t > XFADE * 2:
            # Cold Open → Clip: Überblendung statt hartem Schnitt
            overlap = XFADE
            xfade_at = t - XFADE
            k = int(round(XFADE * AUDIO_SR))
            curve = np.linspace(0, 1, k, dtype=np.float32)[:, None]
            audio[-k:] = audio[-k:] * (1 - curve) + a[:k] * curve
            a = a[k:]
        elif len(a) > 2 * fade:
            a[:fade] *= ramp
        if len(a) > 2 * fade:
            a[-fade:] *= ramp[::-1]
        audio = np.concatenate([audio, a])
        t -= overlap
        if p["src"] == "main":
            pmap.append((p["start"], p["start"] + dur, t))
        for w in words:
            if w["start"] >= p["start"] - 0.02 and w["end"] <= p["start"] + dur + 0.05:
                out_words.append({**w, "start": w["start"] - p["start"] + t, "end": w["end"] - p["start"] + t,
                                  "teaser": p["src"] == "teaser"})
        t += dur
    total = t
    if xfade_at is not None:
        # Untertitel des Bait-Hooks enden mit der Überblendung, damit sich keine Zeilen mischen
        out_words = [dict(w, end=min(w["end"], xfade_at + 0.1)) if w["teaser"] else w
                     for w in out_words if not (w["teaser"] and w["start"] >= xfade_at)]
        # die ersten beiden Stücke per xfade verbinden, Rest normal anhängen
        _ffmpeg(["-i", seg_files[0].name, "-i", seg_files[1].name, "-filter_complex",
                 f"[0:v][1:v]xfade=transition=fade:duration={XFADE}:offset={xfade_at:.3f},fps={FPS}[v]",
                 "-map", "[v]", *enc_hq, "-pix_fmt", "yuv420p", "x01.mp4"], cwd=work, timeout=120)
        seg_files = [work / "x01.mp4", *seg_files[2:]]
    (work / "liste.txt").write_text("".join(f"file '{f.name}'\n" for f in seg_files), encoding="utf-8")
    _ffmpeg(["-f", "concat", "-safe", "0", "-i", "liste.txt", "-c", "copy", "bild.mp4"], cwd=work, timeout=300)
    # B-Roll-Einblendungen auf der fertigen Zeitachse (Ton nach der Pegelung der Stimme dazumischen)
    from . import broll
    broll_entries = broll.timeline(clip.get("broll"), pmap, total, log=log)
    final_audio = broll.mix_audio(level_audio(audio), broll_entries, AUDIO_SR, log=log) if audio.size else audio
    if audio.size:
        write_wav(work / "ton.wav", final_audio)

    # 3) Endmontage: Untertitel, Hook-Banner, Fortschrittsbalken
    filters, events, extra_styles = [], [], ""
    if clip.get("hook_text") and (opts.get("hook_text") or clip.get("hook_text_manuell")):
        # Hook-Text bleibt über den Bait-Hook und den Übergang hinweg stehen
        hook_len = max(HOOK_SECONDS, (teaser_piece["end"] - teaser_piece["start"] + 0.8) if teaser_piece else 0)
        events += subtitles.hook_events(clip["hook_text"], min(hook_len, total * 0.45))
    soc = opts.get("socials_cfg")
    outro = 0.0
    if soc and any((v or "").strip() for v in soc["handles"].values()):
        font = (sub_style or {}).get("font") or subtitles.FONT
        if soc.get("mode") == "outro":
            outro = 2.5
            s0, s1, y_rel = total, total + outro, 0.36
            events.append(subtitles.dim_event(s0, s1))
        else:
            s0, s1 = max(total * 0.75, total - 3.0), total + 0.1
            y_rel = 0.47 if used_layout == "gaming" else 0.27
            if used_layout == "mask":  # nicht auf die Untertitel legen: darunter bzw. darüber
                sy = float(((mask or {}).get("subtitles") or {}).get("y", 0.7))
                n = sum(1 for v in soc["handles"].values() if (v or "").strip())
                block = 0.045 + 0.052 * n  # Überschrift + Zeilen, relativ zur Bildhöhe
                y_rel = sy + 0.08 if sy < 0.5 else max(0.06, sy - 0.07 - block)
        extra_styles, soc_events = subtitles.socials_events(soc["handles"], s0, s1, y_rel=y_rel,
                                                            headline=soc.get("text", ""), font=font)
        events += soc_events
    # Motion Graphics (Kernaussage mit Blur, Zähler-Karte, Wort umkreisen/durchstreichen)
    mg = {"blur": [], "hide": []}
    if opts.get("motion", False) and clip.get("motion"):
        from . import motion
        mg_font = (sub_style or {}).get("font") if (sub_style or {}).get("font") in subtitles.CLEAN_FONTS else subtitles.CLEAN_FONTS[0]
        emph = {motion._norm(p) for e in (clip.get("emphasis") or []) for p in e.split()} - {""}
        mg = motion.build(clip["motion"], out_words, total, used_layout, mg_font, emph)
        events += mg["events"]
        extra_styles += mg["styles"]
    if with_subs or events:
        ass = subtitles.write_ass(out_words if with_subs else [], 0, total + outro + 1, work / "untertitel.ass",
                                  layout=used_layout, style=sub_style, extra_events=events,
                                  sub_y=(mask or {}).get("subtitles", {}).get("y") if used_layout == "mask" else None,
                                  emphasis=clip.get("emphasis"), extra_styles=extra_styles, hide=mg["hide"])
        if outro:
            filters.append(f"tpad=stop_mode=clone:stop_duration={outro}")
        filters.append(f"ass={ass.name}{subtitles.fontsdir_option()}")
    if outro and audio.size:
        write_wav(work / "ton.wav", np.concatenate([final_audio, np.zeros((int(outro * AUDIO_SR), 2), np.float32)]))
    total_out = total + outro
    chain = "[0:v]" + (",".join(filters) if filters else "null")
    if mg["blur"]:
        # Kernaussage: unscharfe, abgedunkelte Kopie weich über das Bild blenden (eine Stelle pro Clip)
        b0, b1 = mg["blur"][0]
        fd = min(0.18, (b1 - b0) / 3)
        chain = (f"[0:v]split[vm][vb];[vb]boxblur=22:2,eq=brightness=-0.22:saturation=0.75,format=yuva420p,"
                 f"fade=t=in:st={b0:.3f}:d={fd:.3f}:alpha=1,fade=t=out:st={b1 - fd:.3f}:d={fd:.3f}:alpha=1[vbl];"
                 f"[vm][vbl]overlay=format=auto:enable='between(t,{b0 - 0.05:.3f},{b1 + 0.05:.3f})',format=yuv420p"
                 + ("," + ",".join(filters) if filters else ""))
    if opts.get("progress_bar"):
        # Farbiger Streifen, der Bild für Bild von links hereinschiebt (overlay wertet t pro Frame aus)
        color = (sub_style or {}).get("highlight", "#FFE500").lstrip("#") or "FFE500"
        chain += (f"[base];color=c=0x{color}:s={config.OUT_W}x14:r={FPS}[bar];"
                  f"[base][bar]overlay=x=-w+w*min(t/{total:.3f}\\,1):y=H-14:eval=frame:shortest=1")
    # Bild-Ebenen der Maske (Logos, Rahmen) erst hier: stehen bei Zooms ruhig, Untertitel liegen darüber
    src, pre = "0:v", reframe.mask_image_chain(mask if used_layout == "mask" else None, "0:v", "mimg")
    if pre:
        src = "mimg"
    # B-Roll darüber (unter Untertiteln/Balken), eigene Eingänge nach Bild und Ton
    broll_pre, broll_inputs = broll.video_chain(broll_entries, src, "brl", 2 if audio.size else 1, FPS)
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
    clip["cuts"] = sum(1 for p in pieces if p["src"] == "main") - 1
    clip["zooms"] = sum(1 for chunks in plan for _, z in chunks if z)
    clip["broll_count"] = len(broll_entries)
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
