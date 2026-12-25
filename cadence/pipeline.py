"""Gesamter Ablauf für ein Langform-Video: Transkript → Clip-Vorschläge → gerenderte Shorts + Texte."""
from __future__ import annotations

import json
import time
from pathlib import Path

from . import audio_features, config, highlights, render
from .render import slug
from .transcribe import all_words, transcribe

CONTENT_TYPES = {
    "face": "Podcast / Interview",
    "gaming": "Gaming / Let's Play mit Facecam",
    "center": "Talking Head",
    "fit": "Video",
}


def mark_loud_words(words: list[dict], audio_json: Path) -> list[dict]:
    """Wörter in sehr lauten Stellen/Ausrufen markieren – sie werden in den Untertiteln betont."""
    if not audio_json.exists():
        return words
    try:
        segs = json.loads(audio_json.read_text(encoding="utf-8")).get("segments", [])
    except json.JSONDecodeError:
        return words
    hot = [(s["start"], s["end"]) for s in segs if {"sehr laut", "Ausruf"} & set(s.get("tags", []))]
    out = []
    for w in words:
        loud = any(a <= w["start"] <= b for a, b in hot) and len(w["word"].strip(".,!?")) > 2
        out.append({**w, "loud": True} if loud else w)
    return out


def resolve_tracks(video: Path, analysis="auto", render="auto", log=print):
    """"auto" → automatisch erkennen (bei mehreren Tonspuren), sonst die angegebene Spur."""
    from . import audio_tracks

    if analysis != "auto" and render != "auto":
        return analysis, render
    tracks = audio_tracks.probe(video)
    if len(tracks) <= 1:
        return (None if analysis == "auto" else analysis), (None if render == "auto" else render)
    s = audio_tracks.suggest(video, tracks)
    log(f"{len(tracks)} Tonspuren gefunden. {s['reason']}")
    return (s["analysis"] if analysis == "auto" else analysis), (s["render"] if render == "auto" else render)


def job_dir_for(video: Path) -> Path:
    return config.JOBS_DIR / slug(video.stem, max_len=60)


def load_clips(job: Path) -> list[dict]:
    return json.loads((job / "clips.json").read_text(encoding="utf-8"))


def save_clips(job: Path, clips: list[dict]) -> None:
    (job / "clips.json").write_text(json.dumps(clips, ensure_ascii=False, indent=2), encoding="utf-8")


def load_reserve(job: Path) -> list[dict]:
    """Stellen, die die KI gefunden, aber unter der gewünschten Wertung eingestuft hat."""
    p = job / "reserve.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []


def save_reserve(job: Path, clips: list[dict]) -> None:
    (job / "reserve.json").write_text(json.dumps(clips, ensure_ascii=False, indent=2), encoding="utf-8")


def export_metadata(clip: dict, mp4: Path) -> Path:
    """Texte je Plattform neben das Video legen (für Export und späteren Upload)."""
    from . import accounts, meta as meta_api

    clip = accounts.with_description(clip)
    tags = " ".join(clip.get("hashtags", []))
    meta = {
        "datei": mp4.name,
        "start": clip["start"], "ende": clip["end"], "score": clip.get("score"),
        "begruendung": clip.get("reason"),
        "youtube": {
            "titel": f"{clip['title'][:90]} #shorts",
            "beschreibung": f"{clip.get('description', '')}\n\n{tags}".strip(),
        },
        "instagram": {"text": meta_api.build_text(clip)},
        "facebook": {"text": meta_api.build_text(clip)},
        "tiktok": {"text": f"{clip['title']} {tags}".strip()[:2200]},
    }
    path = mp4.with_suffix(".json")
    path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def process(video: Path, layout: str = "face", backend: str = "abo", min_score: int = config.DEFAULT_MIN_SCORE,
            whisper_model: str = config.DEFAULT_WHISPER_MODEL, facecam=None, llm_model: str | None = None,
            suggest_only: bool = False, with_subs: bool = True, log=print,
            analysis_track="auto", render_track="auto") -> Path:
    video = video.resolve()
    if not video.is_file():
        raise FileNotFoundError(video)
    job = job_dir_for(video)
    job.mkdir(parents=True, exist_ok=True)
    (job / "job.json").write_text(json.dumps({
        "video": str(video), "layout": layout, "backend": backend, "facecam": facecam,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"Job-Ordner: {job}")

    analysis_track, render_track = resolve_tracks(video, analysis_track, render_track, log=log)
    meta_path = job / "job.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta.update(analysis_track=analysis_track, render_track=render_track)
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    transcript = transcribe(video, job / "transcript.json", model_name=whisper_model, log=log, track=analysis_track)

    if (job / "clips.json").exists():
        clips = load_clips(job)
        log(f"Clip-Vorschläge vorhanden ({len(clips)}), nutze clips.json.")
    else:
        audio = audio_features.load_or_analyze(video, transcript, job / "audio.json", log=log, track=analysis_track)
        clips, rest = highlights.find_highlights(transcript, backend=backend, min_score=min_score,
                                                 content_type=CONTENT_TYPES.get(layout, "Video"),
                                                 model=llm_model, log=log, audio=audio, gaming=layout == "gaming")
        save_reserve(job, rest)
        save_clips(job, clips)

    for c in clips:
        log(f"  #{c['id']:>2}  {c['start']:7.1f}–{c['end']:7.1f}s  [{c.get('score', '?'):>3}]  {c['title']}")

    if not suggest_only:
        render_clips(job, video, clips, transcript, layout=layout, facecam=facecam, with_subs=with_subs, log=log,
                     audio_track=render_track)
    return job


def render_clips(job: Path, video: Path, clips: list[dict], transcript: dict, layout: str = "face",
                 facecam=None, only_ids: set[int] | None = None, with_subs: bool = True, log=print,
                 progress=None, audio_track=None, sub_style: dict | None = None, opts: dict | None = None,
                 cut_style: dict | None = None, mask: dict | None = None, look_for=None) -> None:
    """look_for(clip) → wirksamer Look (look.effective) pro Clip; ohne: gemeinsame Werte von oben (Kommandozeile)."""
    from . import accounts

    words = mark_loud_words(all_words(transcript), job / "audio.json")
    shorts = accounts.load_settings()["shorts"]
    if opts is None:
        opts = {k: shorts[k] for k in ("teaser", "jumpcuts", "progress_bar")}
    opts = dict(opts)
    if cut_style:
        opts["cut"] = cut_style  # Schnitt/Tempo aus dem Stil
    if opts.get("socials", shorts["socials_on"]):
        opts["socials_cfg"] = {"handles": shorts["socials"], "mode": opts.get("socials_mode") or shorts["socials_mode"],
                               "text": shorts["socials_text"], "seconds": opts.get("socials_seconds") or 0,
                               "start": opts.get("socials_start")}
    # Ohne Stilprofil: Standard-Animation/Schrift/Betonungsfarbe aus den Einstellungen
    sub_style = {"animation": shorts["animation"], "font": shorts["font"], "emphasis_color": shorts["emphasis_color"],
                 **(sub_style or {})}
    if opts.get("animation"):
        sub_style["animation"] = opts["animation"]  # Auswahl beim Anlegen des Jobs hat Vorrang
    out_dir = job / "clips"
    todo = [c for c in clips if (not only_ids or c["id"] in only_ids) and c.get("status") != "verworfen"]
    for i, c in enumerate(todo):
        if progress:
            progress(i / max(len(todo), 1))
        log(f"Rendere #{c['id']}: {c['title']} …")
        if look_for:
            eff = look_for(c)
            mp4 = render.render_clip(video, c, words, out_dir, layout=eff["layout"], facecam=facecam,
                                     with_subs=with_subs, log=log, audio_track=audio_track,
                                     sub_style=eff["subtitles"], opts=eff["opts"], mask=eff["mask"])
        else:
            mp4 = render.render_clip(video, c, words, out_dir, layout=layout, facecam=facecam,
                                     with_subs=with_subs, log=log, audio_track=audio_track, sub_style=sub_style,
                                     opts=opts, mask=mask)
        old = c.get("datei")
        if old and (job / old) != mp4:  # Titel geändert → alte Dateien aufräumen
            for suffix in (".mp4", ".json", ".ass"):
                (job / old).with_suffix(suffix).unlink(missing_ok=True)
        if c.get("status") != "freigegeben":
            c["status"] = "gerendert"
        c["datei"] = str(mp4.relative_to(job)).replace("\\", "/")
        c.pop("veraendert", None)
        # Frisch von der Platte lesen, damit Änderungen aus der Weboberfläche während des
        # Renderns erhalten bleiben; nur Render-Ergebnis übernehmen.
        fresh = load_clips(job) if (job / "clips.json").exists() else clips
        for f in fresh:
            if f["id"] == c["id"]:
                f.update(datei=c["datei"], rendered_at=int(time.time()),
                         rendered_duration=c.get("rendered_duration"), cuts=c.get("cuts"), kontrollzeiten=c.get("kontrollzeiten") or [])
                f.pop("kontrolle", None)  # galt dem alten Video
                if f.get("status") != "freigegeben":
                    f["status"] = "gerendert"
                if all(f.get(k) == c.get(k) for k in ("start", "end", "hook_text", "broll", "fueller", "feinschnitt", "handschnitt", "emphasis")):
                    f.pop("veraendert", None)
                export_metadata(f, mp4)
        save_clips(job, fresh)
        log(f"  → {mp4.name}")
    if progress:
        progress(1.0)
