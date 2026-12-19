"""Storyboard: Schnittplan eines Shorts als Vorschau – bevor teuer gerendert wird.

Nutzt exakt dieselben Funktionen wie der Renderer (render.edit_list, render.zoom_plan, reframe), rendert aber
kein Video: Pro Einstellung wird nur ein Standbild im fertigen Hochformat gezogen. Texte (Hook, Untertitel)
legt die Oberfläche darüber, damit Änderungen sofort sichtbar sind.

Kosten: keine KI-Aufrufe; einige Sekunden für Gesichtsverfolgung und Standbilder. Ergebnis wird je Schnitt-
Stand zwischengespeichert (job/storyboard/<clip>/<hash>/).
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

from . import config, reframe, render

MAX_FRAMES = 24
CARD_SECONDS = 4.0  # lange Einstellungen bekommen alle ~4 s ein weiteres Bild


def _key(clip: dict, opts: dict, cut: dict, layout: str, facecam, mask=None) -> str:
    raw = json.dumps([clip.get("start"), clip.get("end"), clip.get("teaser"), clip.get("teaser_aus"),
                      clip.get("teaser_manuell"), opts.get("teaser"), opts.get("jumpcuts"), cut, layout, facecam, mask],
                     sort_keys=True, default=str)
    return hashlib.sha1(raw.encode()).hexdigest()[:12]


def build(job_dir: Path, video: Path, clip: dict, words: list[dict], layout: str, opts: dict, cut: dict,
          facecam=None, audio_track=None, log=print, mask: dict | None = None) -> dict:
    opts = {**render.DEFAULT_OPTS, **(opts or {}), "cut": cut}
    key = _key(clip, opts, cut, layout, facecam, mask)
    base = job_dir / "storyboard" / str(clip["id"])
    out = base / key
    cached = out / "storyboard.json"
    if cached.exists():
        return json.loads(cached.read_text(encoding="utf-8"))
    shutil.rmtree(base, ignore_errors=True)  # alte Stände dieses Clips wegräumen
    out.mkdir(parents=True, exist_ok=True)

    start, end = float(clip["start"]), float(clip["end"])
    audio = render.read_audio(video, start, end, track=audio_track) \
        if opts.get("jumpcuts") and cut.get("jumpcuts") != "aus" else None
    pieces = render.edit_list(clip, words, opts, audio=audio, sr=render.AUDIO_SR)
    plan = render.zoom_plan(pieces, float(cut.get("zoom_alle") or 0), render.FPS)

    # Einstellungen auf der fertigen Zeitachse
    shots, t, fps = [], 0.0, render.FPS
    for i, p in enumerate(pieces):
        off = 0
        if i == 1 and pieces[0]["src"] == "teaser":
            t -= render.XFADE  # Überblendung vom Cold Open in den Clip
        for n, zoomed in plan[i]:
            a = p["start"] + off / fps
            b = a + n / fps
            text = " ".join(w["word"].strip() for w in words if w["start"] >= a - 0.02 and w["end"] <= b + 0.05)
            shots.append({"src": p["src"], "start": round(a, 2), "end": round(b, 2), "out_start": round(t, 2),
                          "out_end": round(t + n / fps, 2), "zoomed": zoomed, "text": text, "cut_before": False})
            t += n / fps
            off += n
    for prev, s in zip(shots, shots[1:]):
        s["cut_before"] = s["src"] == "main" and prev["src"] == "main" and abs(prev["end"] - s["start"]) > 0.05
    total = t
    removed = [{"start": round(a["end"], 2), "end": round(b["start"], 2)}
               for a, b in zip([p for p in pieces if p["src"] == "main"], [p for p in pieces if p["src"] == "main"][1:])]

    teaser = next((p for p in pieces if p["src"] == "teaser"), None)
    hook_len = 0.0
    if clip.get("hook_text") and (opts.get("hook_text") or clip.get("hook_text_manuell")):
        hook_len = min(max(render.HOOK_SECONDS, (teaser["end"] - teaser["start"] + 0.8) if teaser else 0), total * 0.45)

    # Karten fürs Storyboard: pro Einstellung mindestens eine, lange Einstellungen alle ~4 s
    import math
    cards = []
    for si, sh in enumerate(shots):
        n = max(1, math.ceil((sh["end"] - sh["start"]) / CARD_SECONDS - 0.25))
        step = (sh["end"] - sh["start"]) / n
        for k in range(n):
            a = sh["start"] + k * step
            b = a + step
            text = " ".join(w["word"].strip() for w in words if w["start"] >= a - 0.02 and w["end"] <= b + 0.05)
            cards.append({"shot": si, "src": sh["src"], "start": round(a, 2), "end": round(b, 2),
                          "out_start": round(sh["out_start"] + k * step, 2), "zoomed": sh["zoomed"],
                          "cut_before": sh["cut_before"] and k == 0, "continued": k > 0, "text": text})
    if len(cards) > MAX_FRAMES:  # sehr lange Clips: gleichmäßig ausdünnen, Schnitt-Karten behalten
        keep = {i for i, c in enumerate(cards) if not c["continued"]}
        rest = [i for i in range(len(cards)) if i not in keep]
        room = max(0, MAX_FRAMES - len(keep))
        keep |= {rest[round(j * (len(rest) - 1) / max(room - 1, 1))] for j in range(room)} if room and rest else set()
        cards = [c for i, c in enumerate(cards) if i in keep]

    # Standbilder: einzeln anspringen (schnell) – mit dem echten Hochformat-Filter. setpts verschiebt die Zeit so,
    # dass zeitabhängige Filter (Gesichtsverfolgung) dieselbe Position wie beim Rendern berechnen.
    pick = cards
    ranges = {"main": (start, end)}
    if teaser:
        ranges["teaser"] = (teaser["start"], teaser["end"])
    filters = {}
    for src, (a, b) in ranges.items():  # wie beim Rendern je Abschnitt neu (Facecam kann im Teaser fehlen)
        filters[src] = reframe.build_video_filter(layout, str(video), a, b, facecam=facecam, log=log,
                                                  mask=mask, images=True)[0]

    def grab(k_s):
        k, sh = k_s
        a = ranges[sh["src"]][0]
        at = (sh["start"] + sh["end"]) / 2
        name = f"shot_{k:02d}.jpg"
        render._ffmpeg(["-ss", f"{at:.3f}", "-i", str(video), "-an", "-frames:v", "1", "-filter_complex",
                        f"[0:v]setpts=PTS-STARTPTS+{at - a:.3f}/TB,{filters[sh['src']]},scale=270:480[v]",
                        "-map", "[v]", "-q:v", "4", name], cwd=out, timeout=60)
        if (out / name).exists():
            sh["frame"] = str((out / name).relative_to(job_dir)).replace("\\", "/")

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(grab, enumerate(pick)))
    # Karten ohne eigenes Bild (ffmpeg-Fehler): nächstes Bild derselben Quelle
    for s in cards:
        if "frame" not in s:
            same = [x for x in cards if x["src"] == s["src"] and x.get("frame")]
            if same:
                s["frame"] = min(same, key=lambda x: abs(x["start"] - s["start"]))["frame"]

    data = {
        "key": key, "duration": round(total, 1), "shots": shots, "cards": cards, "removed": removed,
        "cuts": len(removed), "zooms": sum(1 for s in shots if s["zoomed"]),
        "hook": {"text": clip.get("hook_text") or "", "until": round(hook_len, 2)},
        "teaser": bool(teaser), "cut": cut, "layout": layout,
        "hook_on": bool(opts.get("hook_text")), "teaser_on": bool(opts.get("teaser")),
    }
    cached.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data
