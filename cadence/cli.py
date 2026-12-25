"""Kommandozeile von Cadence.

  python -m cadence verarbeiten VIDEO [--layout face|gaming|center|fit]
  python -m cadence rendern JOB_ORDNER [--clips 1,3,5]
  python -m cadence web [--port 8000] [--browser]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import config, pipeline


def _facecam(value: str | None):
    if not value:
        return None
    parts = [float(p) for p in value.split(",")]
    if len(parts) != 4 or not all(0 <= p <= 1 for p in parts):
        raise argparse.ArgumentTypeError("--facecam erwartet x,y,breite,höhe als Anteile 0..1, z. B. 0,0.65,0.25,0.35")
    return tuple(parts)


def _track(value: str):
    """CLI-Spurangabe → intern: Nummern ab 1 (wie OBS) → ab 0; 'standard' → None."""
    v = str(value).strip().lower()
    if v in ("auto", "mix"):
        return v
    if v in ("standard", "none", ""):
        return None
    return int(v) - 1


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Umlaute in der Windows-Konsole
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

    p = argparse.ArgumentParser(prog="cadence", description="Langform-Videos → Shorts")
    sub = p.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("verarbeiten", help="Video transkribieren, beste Stellen finden, Shorts rendern")
    v.add_argument("video", type=Path)
    v.add_argument("--layout", default="face", choices=["face", "gaming", "center", "fit"],
                   help="face = Podcast/Interview, gaming = Facecam oben + Spiel unten")
    v.add_argument("--min-wertung", type=int, default=config.DEFAULT_MIN_SCORE, help="Nur Clips ab dieser KI-Wertung (0-100) vorschlagen")
    v.add_argument("--whisper", default=config.DEFAULT_WHISPER_MODEL, help="Whisper-Modell")
    v.add_argument("--modell", default=None, help="KI-Modell, z. B. opus oder sonnet; muss zum gewählten Abo passen")
    v.add_argument("--facecam", type=_facecam, default=None, help="Facecam-Bereich x,y,b,h (0..1), sonst automatisch")
    v.add_argument("--nur-vorschlaege", action="store_true", help="Nur Clips vorschlagen, nicht rendern")
    v.add_argument("--ohne-untertitel", action="store_true")
    v.add_argument("--analyse-spur", default="auto",
                   help="Tonspur fürs Transkript (Mikrofon): Nummer ab 1 wie in OBS, 'auto' oder 'standard'")
    v.add_argument("--video-spur", default="auto",
                   help="Tonspur fürs fertige Video: Nummer ab 1, 'mix' (alle mischen), 'auto' oder 'standard'")

    r = sub.add_parser("rendern", help="Clips eines Jobs (neu) rendern, z. B. nach Bearbeiten von clips.json")
    r.add_argument("job", type=Path)
    r.add_argument("--clips", default=None, help="Nur diese IDs, z. B. 1,3,5")
    r.add_argument("--layout", default=None, choices=["face", "gaming", "center", "fit"])
    r.add_argument("--facecam", type=_facecam, default=None)
    r.add_argument("--ohne-untertitel", action="store_true")

    w = sub.add_parser("web", help="Weboberfläche starten")
    w.add_argument("--port", type=int, default=8000)
    w.add_argument("--host", default="127.0.0.1", help="127.0.0.1 = nur dieser PC")
    w.add_argument("--browser", action="store_true", help="Browser automatisch öffnen")
    w.add_argument("--test", action="store_true", help="Test-Server neben dem echten Cadence: kein Planer, keine Job-Wiederherstellung")

    a = p.parse_args(argv)
    if a.cmd == "web":
        import threading
        import webbrowser

        import uvicorn

        if a.test:
            import os
            os.environ["CADENCE_TESTSERVER"] = "1"
            config.TEST_SERVER = True
        import platform

        from . import __version__, livelog

        livelog.install()   # vor uvicorn, damit auch dessen Fehlermeldungen ankommen
        livelog.windows_guard()
        print(f"Cadence {__version__} auf {platform.system()} {platform.release()} ({platform.machine()})")
        url = f"http://{'localhost' if a.host in ('127.0.0.1', '0.0.0.0') else a.host}:{a.port}"
        print(f"Cadence läuft auf {url}{'  [TEST-SERVER: kein Planer]' if a.test else ''}  (beenden mit Strg+C)")
        if a.browser:
            threading.Timer(1.5, lambda: webbrowser.open(url)).start()
        uvicorn.run(f"{__package__}.api:app", host=a.host, port=a.port, log_level="warning")
        return 0
    try:
        return _run(a)
    except (FileNotFoundError, RuntimeError) as exc:  # LLMError ist ein RuntimeError
        print(f"\nFehler: {exc}", file=sys.stderr)
        return 1


def _run(a: argparse.Namespace) -> int:
    if a.cmd == "verarbeiten":
        job = pipeline.process(a.video, layout=a.layout, min_score=a.min_wertung,
                               whisper_model=a.whisper, facecam=a.facecam, llm_model=a.modell,
                               suggest_only=a.nur_vorschlaege, with_subs=not a.ohne_untertitel,
                               analysis_track=_track(a.analyse_spur), render_track=_track(a.video_spur))
        print(f"\nFertig. Ergebnisse in: {job}")
        return 0

    if a.cmd == "rendern":
        job = a.job.resolve()
        meta = json.loads((job / "job.json").read_text(encoding="utf-8"))
        transcript = json.loads((job / "transcript.json").read_text(encoding="utf-8"))
        clips = pipeline.load_clips(job)
        ids = {int(x) for x in a.clips.split(",")} if a.clips else None
        pipeline.render_clips(job, Path(meta["video"]), clips, transcript,
                              layout=a.layout or meta["layout"], facecam=a.facecam or meta.get("facecam"),
                              only_ids=ids, with_subs=not a.ohne_untertitel, audio_track=meta.get("render_track"))
        print(f"\nFertig. Ergebnisse in: {job / 'clips'}")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
