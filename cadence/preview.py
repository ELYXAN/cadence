"""Daten für die Live-Vorschau im Clip-Studio (der Browser setzt das Bild selbst zusammen).

Nutzt exakt dieselben Bausteine wie der Renderer – render.edit_list (Einstieg + Jump-Cuts in echter Stille),
render.zoom_plan, broll.timeline, look.effective –, rendert aber nichts: Ergebnis ist die Zeitachse des fertigen
Shorts (welche Stelle der Quelle wann läuft), die Wörter auf dieser Zeitachse und der wirksame Look. So zeigt die
Vorschau denselben Schnitt wie das Endergebnis; nur Schriftkanten/Animationen sind im Browser nachgebaut.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from . import broll, caption, config, einblendung, feinschnitt, fuellwoerter, handschnitt, look, pausen, render, subtitles, untertitel


@lru_cache(maxsize=24)
def _audio(video: str, start: float, end: float, track) -> object:
    return render.read_audio(Path(video), start, end, track=track)


def _emphasis(words: list[dict], clip: dict) -> None:
    """Wie subtitles.write_ass: Schlüsselwörter immer, laute Wörter sparsam (max. eins alle 2,5 s, ≥ 4 Buchstaben)."""
    emph = {subtitles._norm_word(p) for e in (clip.get("emphasis") or []) for p in e.split()} - {""}
    last_loud = -10.0
    for w in words:
        n = subtitles._norm_word(w["word"])
        loud = False
        if w.get("loud") and n not in emph and w["start"] - last_loud >= 2.5 and len(n) >= 4:
            last_loud, loud = w["start"], True
        w["em"] = bool(n) and (n in emph or loud)


def build(job_dir: Path, meta: dict, clip: dict, words: list[dict]) -> dict:
    eff = look.effective(job_dir, meta, clip)
    video = Path(meta["video"])
    opts = {**render.DEFAULT_OPTS, **eff["opts"]}
    cut = eff["cut"]
    start, end = float(clip["start"]), float(clip["end"])
    words = feinschnitt.words_for(clip, fuellwoerter.words_for(clip, words))
    audio = _audio(str(video), start, end, meta.get("render_track")) \
        if opts.get("jumpcuts") and cut.get("jumpcuts") != "aus" else None
    auto = render.auto_list(clip, words, opts, audio=audio, sr=render.AUDIO_SR)
    pieces = handschnitt.apply(auto, clip)
    words = handschnitt.fit_words(words, pieces, clip)
    fps = render.clip_fps(video)
    plan = render.zoom_plan(pieces, float(cut.get("zoom_alle") or 0), fps, feinschnitt.zooms(clip))

    # Zeitachse wie im Renderer (Bildanzahl je Stück)
    out_pieces, out_words, pmap, t = [], [], [], 0.0
    for i, p in enumerate(pieces):
        frames = sum(n for n, _ in plan[i])
        dur = frames / fps
        zooms, off = [], 0
        for n, zoomed in plan[i]:
            if zoomed:
                z0 = t + (off - zoomed["ab"]) / fps  # Beginn der ganzen Bewegung, auch wenn sie im Stück davor anfing
                zooms.append([round(t + off / fps, 3), round(t + (off + n) / fps, 3), {"von": round(z0, 4), "bis": round(z0 + (zoomed["n"] - 1) / fps, 4),
                              "rein": round(zoomed["rein"] / fps, 4), "raus": round(zoomed["raus"] / fps, 4)}])
            off += n
        out_pieces.append({"src": p["src"], "start": round(p["start"], 3), "end": round(p["start"] + dur, 3),
                           "o0": round(t, 3), "o1": round(t + dur, 3), "zooms": zooms})
        if p["src"] == "main":
            pmap.append((p["start"], p["start"] + dur, t))
        for w in words:
            if w["start"] >= p["start"] - 0.02 and w["end"] <= p["start"] + dur + 0.05:
                out_words.append({"word": w["word"], "src": round(w["start"], 3), "start": round(w["start"] - p["start"] + t, 3),
                                  "end": round(w["end"] - p["start"] + t, 3), "teaser": p["src"] == "teaser",
                                  "loud": bool(w.get("loud"))})
        t += dur
    total = t
    out_words = untertitel.apply(out_words, clip, out_pieces)
    _emphasis(out_words, clip)

    soc, outro, soc_box = None, 0.0, None
    cfg = opts.get("socials_cfg")
    if cfg:
        mask = eff["mask"]
        outro, s0, s1 = subtitles.socials_times(cfg, total)
        if cfg.get("mode") == "outro":
            y_rel = 0.36
        else:
            y_rel = 0.47 if eff["layout"] == "gaming" else 0.27
            if eff["layout"] == "mask":
                sy = float(((mask or {}).get("subtitles") or {}).get("y", 0.7))
                n = sum(1 for v in cfg["handles"].values() if (v or "").strip())
                block = 0.045 + 0.052 * n
                y_rel = sy + 0.08 if sy < 0.5 else max(0.06, sy - 0.07 - block)
        soc_box = (s0, s1, y_rel, y_rel + 0.045 + 0.052 * sum(1 for v in cfg["handles"].values() if (v or "").strip()))
        soc = {"handles": {k: v for k, v in cfg["handles"].items() if (v or "").strip()}, "text": cfg.get("text", ""),
               "mode": cfg.get("mode"), "s0": round(s0, 2), "s1": round(s1, 2), "y": round(y_rel, 4),
               "meta": look.socials_meta()}

    entries = broll.timeline(clip.get("broll"), pmap, total, log=lambda m: None, leer=True)
    sub = eff["subtitles"]
    sub_y = None
    if eff["mask"]:
        sub_y = float((eff["mask"].get("subtitles") or {}).get("y", 0.7))
    mask = eff["mask"]
    fill, fein = fuellwoerter.cuts(clip), feinschnitt.cuts(clip)
    band = sub_y if sub_y is not None else subtitles._y_for(eff["layout"], sub.get("position", "mitte"), config.OUT_H) / config.OUT_H
    texts = feinschnitt.texts(clip, pmap, total, caption.build(clip, eff["caption"], total), band, soc_box, render.zoom_areas(eff["layout"], mask), entries)
    main = [p for p in pieces if p["src"] == "main"]
    res = {
        "source": {"start": start, "end": end},
        "pieces": out_pieces,
        "total": round(total, 3),
        "outro": outro,
        "words": out_words,
        "removed": [{"start": round(a["end"], 2), "end": round(b["start"], 2)}
                    for a, b in zip(main, main[1:]) if not any(x < b["start"] and y > a["end"] for x, y in fill + fein)],
        "restpausen": pausen.leftovers(audio, render.AUDIO_SR, out_pieces, start) if audio is not None else None,
        "fillers": {"count": len(fuellwoerter.active(clip)), "seconds": round(sum(b - a for a, b in fill), 1)},
        "fein": {"count": len(feinschnitt.active(clip, "schnitt")), "seconds": round(sum(b - a for a, b in fein), 1)},
        "cuts": handschnitt.listing(pieces, out_pieces, clip, total),
        "auto": [[round(a, 4), round(b, 4)] for a, b in handschnitt.gaps(auto, clip)],
        "hand": clip.get("handschnitt"),
        "fps": fps,
        "texts": [{**{k: v for k, v in x.items() if k not in ("imgs", "key")}, "srcs": einblendung.urls(*x["key"])} for x in texts],
        "caption": caption.for_preview(clip, eff["caption"], total, sub_y),
        "socials": soc,
        "progress_bar": bool(opts.get("progress_bar")),
        "broll": [{**{k: e[k] for k in ("id", "file", "src_start", "t0", "t1", "box", "fit", "volume", "spur", "szene", "spiel", "quelle_titel", "bild", "platzhalter", "anim", "seite", "klang", "woosh")}} for e in entries],
        "look": {
            "mask": {k: v for k, v in (mask or {}).items() if k != "dir"} if mask else None,
            "mask_dir": Path(mask["dir"]).name if mask else None,
            "mask_scope": eff["mask_scope"],
            "subtitles": {**sub, "y": sub_y if sub_y is not None else sub.get("y")},
            "cut": cut,
            "caption": eff["caption"],
            "opts": {k: opts.get(k) for k in look.OPT_KEYS},
            "style_id": eff["style_id"],
        },
        "scopes": look.scopes(meta, clip),
        "fonts": look.font_files(),
        "font_ratio": look.font_ratios(),
        "bunt_colors": subtitles.BUNT_COLORS,
        "zoom": {"staerke": feinschnitt.strength(clip, cut.get("zoom_staerke")), "ki": bool(feinschnitt.zooms(clip)),
                 "areas": render.zoom_areas(eff["layout"], mask, video, start), "anchor": render.CAM_ANCHOR},
        "plopp": einblendung.CURVE,
    }
    gap = feinschnitt.gaps(res)[0]
    res["luecke"] = {"start": round(gap[0], 2), "seconds": round(gap[1] - gap[0], 1)}
    return res
