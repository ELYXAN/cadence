"""REST-API und Auslieferung der Weboberfläche.

Start:  .venv\\Scripts\\python -m cadence web
"""
from __future__ import annotations

import time
import json
import os
import shutil
import string
from pathlib import Path
from urllib.parse import quote, unquote

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect

from . import __version__, accounts, config, folge, lernen, livelog, meta, speicher, tiktok, youtube
from . import llm as llm_mod
from .jobs import JobError, JobManager
from .posts import PostError, PostManager
from .render import slug

VIDEO_EXT = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v", ".flv", ".ts"}
UPLOAD_DIR = config.DATA_DIR / "uploads"
WEB_DIST = config.PROJECT_ROOT / "web" / "dist"

app = FastAPI(title="Cadence", version=__version__)


def _quiet_connection_resets() -> None:
    """Unter Windows meldet asyncio jede vom Browser abgebrochene Verbindung (z. B. beim Spulen in der Live-Vorschau
    oder Wechsel der Video-Elemente) als „ConnectionResetError [WinError 10054]“ mit Traceback. Harmlos – nur diese
    Meldungen ausblenden, alle anderen Fehler weiter normal ausgeben."""
    import asyncio

    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()

    def handler(lp, ctx):
        if isinstance(ctx.get("exception"), (ConnectionResetError, ConnectionAbortedError)):
            return
        if previous:
            previous(lp, ctx)
        else:
            lp.default_exception_handler(ctx)

    loop.set_exception_handler(handler)


app.router.on_startup.append(_quiet_connection_resets)


class MediaInPieces:
    """Videos in Stücken ausliefern. Der Browser fragt „ab Byte x bis Ende“ und hält die Verbindung offen, solange sein Puffer voll ist.
    Mehr als 6 Verbindungen erlaubt er pro Adresse nicht: Die Vorschau braucht 3 und mehr, mit zwei offenen Tabs hing die ganze App."""

    PIECE = 256 * 1024  # ab etwa 4 MB hält Firefox auch fertig gesendete Stücke fest, und alles hängt wieder

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and b"download=" not in scope.get("query_string", b""):
            headers = []
            for k, v in scope["headers"]:
                if k == b"range" and v.startswith(b"bytes=") and v.endswith(b"-") and v[6:-1].isdigit():
                    v += str(int(v[6:-1]) + self.PIECE - 1).encode()
                headers.append((k, v))
            scope = {**scope, "headers": headers}
        await self.app(scope, receive, send)


app.add_middleware(MediaInPieces)
app.add_middleware(speicher.Sperre)
app.add_middleware(livelog.Requests)


@app.exception_handler(HTTPException)
async def _log_http_error(request: Request, exc: HTTPException):
    """Was die Oberfläche als Fehler anzeigt, steht auch im Live-Log. Nur der Pfad: In den Parametern können Zugangsdaten stecken."""
    if request.url.path.startswith("/api/") and (exc.status_code != 404 or request.method != "GET"):
        print(f"Fehler {exc.status_code} bei {request.method} {request.url.path}: {exc.detail}")
    return await http_exception_handler(request, exc)


@app.get("/api/log")
def get_log(nach: int = 0, details: bool = False):
    return livelog.since(nach, details)


class BrowserErrorIn(BaseModel):
    text: str = Field(max_length=5000)


@app.post("/api/log")
def add_browser_error(body: BrowserErrorIn):
    livelog.detail(f"Browser: {body.text}", "fehler")
    return {"ok": True}


manager: JobManager | None = None


def jobs() -> JobManager:
    global manager
    if manager is None:
        manager = JobManager()
    return manager


_bereit = False


@app.on_event("startup")
def _startup() -> None:
    """Datenordner öffnen. Fehlt die externe Festplatte, geschieht das erst, wenn sie wieder da ist (siehe /api/speicher/kurz)."""
    global _bereit
    if _bereit or speicher.fehlt(sofort=True):
        return
    _bereit = True
    speicher.beim_start()
    jobs()
    posts()
    projects()
    if not config.TEST_SERVER:
        from . import gpu, patch, update

        update.cleanup()
        patch.cleanup()
        gpu.cleanup()
        lernen.start_background()


def _err(exc: Exception, code: int = 400) -> HTTPException:
    return HTTPException(status_code=404 if "nicht gefunden" in str(exc) else code, detail=str(exc))


# ---------------------------------------------------------------- Einstellungen

@app.get("/api/config")
def get_config():
    from . import patch

    patch.confirm()
    app_settings = accounts.load_settings()["app"]
    return {
        "einstieg": not app_settings["einstieg_fertig"] and not any(config.JOBS_DIR.glob("*/job.json")),   # neue Installation
        "schritte": not app_settings["schritte_aus"],
        "layouts": [
            {"id": "face", "label": "Podcast / Interview", "hint": "Kamera folgt dem Gesicht"},
            {"id": "gaming", "label": "Gaming mit Facecam", "hint": "Facecam oben, Spiel unten"},
            {"id": "center", "label": "Talking Head", "hint": "Fester Ausschnitt aus der Mitte"},
            {"id": "fit", "label": "Ganzes Bild", "hint": "Komplettes Bild, unscharfer Hintergrund"},
        ],
        "ki": llm_mod.NAMES[llm_mod.provider()],
        "whisper_models": ["large-v3-turbo", "large-v3", "medium", "small"],
        "defaults": {"layout": "face", "min_score": config.DEFAULT_MIN_SCORE,
                     "whisper": config.DEFAULT_WHISPER_MODEL, "auto_render": False},
    }


# ---------------------------------------------------------------- Jobs

class JobIn(BaseModel):
    video: str
    layout: str = "gaming"                      # nur fürs Startformat; Maske wählt man im Clip-Studio
    min_score: int = Field(default=config.DEFAULT_MIN_SCORE, ge=0, le=100)   # nur Clips ab dieser KI-Wertung
    whisper: str = config.DEFAULT_WHISPER_MODEL
    llm_model: str | None = None
    facecam: list[float] | None = None
    auto_render: bool = False                   # Schritt 1 sucht nur die Stellen – gerendert wird im Clip-Studio
    analysis_track: int | str | None = "auto"   # Tonspur für Transkript/Analyse: Nummer, "auto" oder None
    render_track: int | str | None = "auto"     # Tonspur fürs Video: Nummer, "mix", "auto" oder None
    style_id: str | None = None                 # Stilprofil: ID, "standard" (Voreinstellung) oder "keiner"
    shorts_opts: dict | None = None             # teaser, jumpcuts, progress_bar (leer = Einstellungen)
    mask_id: str | None = None                  # eigene Maske (nur mit layout "mask")
    automatik: bool = False                     # Auto-Modus: Clips danach selbst schneiden und rendern
    freigabe: bool = True                       # im Auto-Modus vorher fragen, welche Stellen geschnitten werden


class RenderIn(BaseModel):
    clip_ids: list[int] | None = None


@app.get("/api/jobs")
def list_jobs():
    return jobs().list_jobs()


@app.post("/api/jobs")
def create_job(body: JobIn):
    try:
        return jobs().create_job(**body.model_dump())
    except JobError as exc:
        raise _err(exc)


class AbbruchIn(BaseModel):
    ids: list[str] | None = None   # None = alles, was läuft oder wartet


@app.post("/api/abbrechen")
def cancel_jobs(body: AbbruchIn):
    return jobs().cancel(body.ids)


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    try:
        return jobs().get_job(job_id)
    except JobError as exc:
        raise _err(exc)


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    try:
        jobs().delete(job_id)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


@app.patch("/api/jobs/{job_id}")
def update_job(job_id: str, body: dict):
    """Zurzeit nur der Stil: {"style_id": "<id>" | "standard" | "keiner"}."""
    try:
        return jobs().set_style(job_id, body.get("style_id"))
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/restart")
def restart_job(job_id: str):
    try:
        jobs().restart(job_id)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/suggest")
def resuggest(job_id: str):
    try:
        jobs().resuggest(job_id)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/reserve")
def take_reserve(job_id: str, min_score: int = Query(ge=0, le=100)):
    try:
        return jobs().take_reserve(job_id, min_score)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/render")
def render(job_id: str, body: RenderIn):
    try:
        jobs().render(job_id, body.clip_ids)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/auto")
def automate(job_id: str, body: RenderIn):
    """Auto-Modus für vorhandene Clips: schneiden, Texte und Zooms setzen, rendern. Veröffentlicht nichts."""
    try:
        jobs().automate(job_id, body.clip_ids)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


class AuswahlIn(BaseModel):
    clip_ids: list[int]   # leer = keine davon


@app.post("/api/jobs/{job_id}/auswahl")
def choose_clips(job_id: str, body: AuswahlIn):
    """Freigabe vor dem Schneiden (Auto-Modus)."""
    try:
        jobs().choose(job_id, body.clip_ids)
        return {"ok": True}
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/broll/suggest")
def suggest_broll(job_id: str, clip_id: int, bilder: bool = False):
    try:
        return jobs().suggest_images(job_id, clip_id) if bilder else jobs().suggest_broll(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/texte/suggest")
def suggest_texts(job_id: str, clip_id: int):
    """KI: Ideen für Caption (Aufhänger im Bild) und Titel."""
    try:
        return jobs().suggest_texts(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/tags/suggest")
def suggest_tags(job_id: str, clip_id: int, neu: bool = False):
    """KI: Tag-Feld für YouTube bis zur Grenze füllen."""
    try:
        return jobs().suggest_tags(job_id, clip_id, neu)
    except JobError as exc:
        raise _err(exc)


class CorrectionIn(BaseModel):
    falsch: str
    richtig: str
    stelle: float | None = None    # Startzeit: nur dieses Vorkommen (sonst alle im Clip)


@app.get("/api/jobs/{job_id}/clips/{clip_id}/corrections")
def clip_corrections(job_id: str, clip_id: int):
    try:
        return jobs().corrections(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/fueller")
def find_clip_fillers(job_id: str, clip_id: int):
    """Clip auf Ähms und Füllwörter abhören."""
    try:
        return jobs().find_fillers(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/feinschnitt")
def suggest_clip_cut(job_id: str, clip_id: int, nur_einblendungen: bool = False):
    """KI-Feinschnitt: straffen, Einblendungen, Zooms. Mit nur_einblendungen bleiben die Schnitte."""
    try:
        return jobs().suggest_cut(job_id, clip_id, nur_einblendungen)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/kontrolle")
def check_rendered_clip(job_id: str, clip_id: int):
    """KI sieht sich den fertig gerenderten Short an."""
    try:
        return jobs().check_short(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.get("/api/woosh.wav")
def woosh_wav(seite: int = -1, raus: bool = False, klang: str = "whoosh"):
    from . import bildanim
    if klang not in bildanim.KLAENGE:
        raise HTTPException(404, "Klang nicht gefunden")
    return Response(bildanim.woosh_wav(1 if seite == 1 else -1, raus, klang), media_type="audio/wav", headers={"Cache-Control": "max-age=3600"})


@app.post("/api/broll/bild")
async def upload_broll_image(request: Request):
    """Bild für eine Einblendung hochladen (Body = Datei)."""
    from . import broll
    data = await request.body()
    if len(data) > 40 * 1024 * 1024:
        raise HTTPException(400, "Bild ist zu groß (max. 40 MB).")
    try:
        return {"path": str(broll.save_image(request.headers.get("x-filename", "bild"), data))}
    except ValueError as exc:
        raise HTTPException(400, str(exc))


class BrollImageIn(BaseModel):
    path: str


@app.post("/api/broll/bild/rand")
def trim_broll_image(body: BrollImageIn):
    """Einfarbigen Rand eines hochgeladenen Bildes abschneiden → neue Datei {path, w, h}."""
    from . import broll
    folder = (broll.DATA_DIR / "uploads" / "bilder").resolve()
    file = Path(body.path).resolve()
    if file.parent != folder or not broll.is_image(str(file)) or not file.is_file():
        raise HTTPException(404, "Bild nicht gefunden")
    out = broll.trim_image(str(file))
    if not out:
        raise HTTPException(400, "Kein einfarbiger Rand gefunden.")
    return out


@app.post("/api/jobs/{job_id}/clips/{clip_id}/corrections/check")
def check_clip_corrections(job_id: str, clip_id: int):
    try:
        return jobs().check_corrections(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/corrections")
def add_clip_correction(job_id: str, clip_id: int, body: CorrectionIn):
    try:
        return jobs().add_correction(job_id, clip_id, body.falsch, body.richtig, body.stelle)
    except JobError as exc:
        raise _err(exc)


@app.delete("/api/jobs/{job_id}/clips/{clip_id}/corrections/{item_id}")
def delete_clip_correction(job_id: str, clip_id: int, item_id: str):
    try:
        return jobs().remove_correction(job_id, clip_id, item_id)
    except JobError as exc:
        raise _err(exc)


@app.get("/api/jobs/{job_id}/clips/{clip_id}/words")
def clip_words(job_id: str, clip_id: int):
    try:
        return jobs().clip_words(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.get("/api/jobs/{job_id}/sentences")
def job_sentences(job_id: str, start: float = 0, end: float = 1e9):
    try:
        return jobs().sentences(job_id, start, end)
    except JobError as exc:
        raise _err(exc)


@app.patch("/api/jobs/{job_id}/clips/{clip_id}")
def update_clip(job_id: str, clip_id: int, patch: dict):
    try:
        return jobs().update_clip(job_id, clip_id, patch)
    except (JobError, ValueError) as exc:
        raise _err(exc)


@app.get("/api/jobs/{job_id}/files/{path:path}")
def job_file(job_id: str, path: str, download: bool = False):
    try:
        d = jobs().job_dir(job_id)
    except JobError as exc:
        raise _err(exc)
    f = (d / path).resolve()
    if d not in f.parents or not f.is_file():
        raise HTTPException(404, "Datei nicht gefunden")
    return FileResponse(f, filename=f.name if download else None)


@app.get("/api/jobs/{job_id}/clips/{clip_id}/texte")
def clip_texts(job_id: str, clip_id: int):
    """Titel und Beschreibung je Plattform, genau wie sie gepostet werden."""
    from . import texte

    d, clip = _clip_of(job_id, clip_id)
    return texte.preview(clip, folge=folge.for_job(d, search=False))


class FolgeIn(BaseModel):
    link: str | None = None
    aus: bool = False


@app.get("/api/jobs/{job_id}/folge")
def job_folge(job_id: str):
    """Ganze Folge zum Video; beim ersten Mal auf dem Kanal gesucht."""
    try:
        d = jobs().job_dir(job_id)
    except JobError as exc:
        raise _err(exc)
    return {"folge": folge.find(d), "aus": bool((accounts.read_json(d / folge.FILE) or {}).get("aus")), "verbunden": youtube.status()["connected"]}


@app.put("/api/jobs/{job_id}/folge")
def set_folge(job_id: str, body: FolgeIn):
    try:
        return folge.choose(jobs().job_dir(job_id), body.link, body.aus)
    except (JobError, ValueError) as exc:
        raise _err(exc)


@app.get("/api/youtube/folgen")
def youtube_folgen():
    try:
        return folge.episodes()
    except youtube.YouTubeError as exc:
        raise HTTPException(400, str(exc))


def _clip_of(job_id: str, clip_id: int) -> tuple[Path, dict]:
    try:
        d, clips = jobs().job_dir(job_id), jobs().get_job(job_id, log_lines=0)["clips"]
    except JobError as exc:
        raise _err(exc)
    clip = next((c for c in clips if c["id"] == clip_id), None)
    if not clip:
        raise HTTPException(404, "Clip nicht gefunden")
    return d, clip


@app.get("/api/jobs/{job_id}/clips/{clip_id}/download")
def clip_download(job_id: str, clip_id: int):
    """Fertiger Short mit seinem Titel als Dateiname."""
    from .downloader import file_title

    d, clip = _clip_of(job_id, clip_id)
    if not clip.get("datei") or not (d / clip["datei"]).is_file():
        raise HTTPException(404, "Der Short ist noch nicht gerendert.")
    return FileResponse(d / clip["datei"], filename=f"{file_title(clip.get('title') or 'Short', 100)}.mp4")


@app.get("/api/jobs/{job_id}/download")
def job_download(job_id: str):
    """Alle fertigen Shorts eines Videos (ohne verworfene) als ZIP."""
    import tempfile
    import zipfile

    from starlette.background import BackgroundTask

    from .downloader import file_title

    try:
        d, job = jobs().job_dir(job_id), jobs().get_job(job_id, log_lines=0)
    except JobError as exc:
        raise _err(exc)
    done = [c for c in job["clips"] if c.get("status") != "verworfen" and c.get("datei") and (d / c["datei"]).is_file()]
    if not done:
        raise HTTPException(404, "Noch keine fertigen Shorts.")
    with tempfile.NamedTemporaryFile(dir=config.DATA_DIR, prefix="shorts_", suffix=".zip", delete=False) as f:
        tmp = Path(f.name)
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:   # Videos sind schon komprimiert
            for n, c in enumerate(done, 1):
                z.write(d / c["datei"], f"{n:02d} {file_title(c.get('title') or 'Short', 100)}.mp4")
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return FileResponse(tmp, filename=f"Shorts - {file_title(job['name'], 100)}.zip", background=BackgroundTask(tmp.unlink, missing_ok=True))


@app.get("/api/jobs/{job_id}/thumb")
def job_thumb(job_id: str, clip: int | None = None):
    """Vorschaubild: vom Originalvideo (Job) oder von einem Clip. Wird zwischengespeichert."""
    import subprocess

    try:
        d = jobs().job_dir(job_id)
        meta = jobs().get_job(job_id, log_lines=0)
    except JobError as exc:
        raise _err(exc)
    if clip is not None:
        c = next((c for c in meta["clips"] if c["id"] == clip), None)
        if not c:
            raise HTTPException(404, "Clip nicht gefunden")
        if c.get("datei") and (d / c["datei"]).exists():
            src, at, width, mask = d / c["datei"], c.get("cover_at", 1.0), 360, None
            target = d / "clips" / f"thumb_{clip}.jpg"
        else:  # noch nicht gerendert: Bild aus dem Original
            import hashlib
            from . import look
            src, at, width = Path(meta["video"]), c["start"] + min(2.0, (c["end"] - c["start"]) / 3), 1280
            mask = look.effective(d, meta, c)["mask"]
            stamp = hashlib.md5(repr((round(c["start"]), mask and mask.get("layers"))).encode()).hexdigest()[:8]
            target = d / "clips" / f"thumb_{clip}_o{stamp}.jpg"
            if not src.exists():
                raise HTTPException(404, "Quellvideo nicht gefunden")
    else:
        src, width, target, mask = Path(meta["video"]), 640, d / "thumb.jpg", None
        if not src.exists():
            raise HTTPException(404, "Quellvideo nicht gefunden")
        try:
            dur = float(subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries", "format=duration",
                                        "-of", "csv=p=0", str(src)], capture_output=True, text=True,
                                       stdin=subprocess.DEVNULL, timeout=30).stdout.strip() or 0)
        except ValueError:
            dur = 0
        at = dur * 0.2
    if not target.exists() or target.stat().st_mtime < src.stat().st_mtime:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(f"{target.stem}_{time.time_ns()}.jpg")  # erst fertig, dann sichtbar: mehrere Anfragen kommen gleichzeitig
        subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                        "-ss", f"{at:.2f}", "-i", str(src), "-frames:v", "1", "-vf", f"scale={width}:-2",
                        "-q:v", "4", str(tmp)], stdin=subprocess.DEVNULL, timeout=60)
        if tmp.exists():
            if mask:
                from . import masks
                masks.still(tmp, mask)
            tmp.replace(target)
    if not target.exists():
        raise HTTPException(500, "Vorschaubild konnte nicht erstellt werden")
    return FileResponse(target, headers={"Cache-Control": "max-age=300"})


@app.get("/api/jobs/{job_id}/source")
def job_source(job_id: str):
    try:
        meta = jobs().get_job(job_id, log_lines=0)
    except JobError as exc:
        raise _err(exc)
    f = Path(meta["video"])
    if not f.is_file():
        raise HTTPException(404, "Quellvideo nicht gefunden")
    return FileResponse(f)


# ---------------------------------------------------------------- Clip-Studio: Live-Vorschau und Look

class LookIn(BaseModel):
    subtitles: dict | None = None
    cut: dict | None = None
    opts: dict | None = None
    caption: dict | None = None


class JobMaskIn(BaseModel):
    mask_id: str | None = None
    preset: str | None = None      # "auto" | "fit" | "center"
    reset: bool = False            # nur Clip: eigene Maske entfernen → wieder die des Videos


@app.get("/api/jobs/{job_id}/clips/{clip_id}/preview")
def clip_preview(job_id: str, clip_id: int):
    try:
        return jobs().preview(job_id, clip_id)
    except JobError as exc:
        raise _err(exc)


@app.get("/api/jobs/{job_id}/clips/{clip_id}/tonspur")
def clip_waveform(job_id: str, clip_id: int, von: float | None = None, bis: float | None = None):
    try:
        return jobs().waveform(job_id, clip_id, von, bis)
    except JobError as exc:
        raise _err(exc)


@app.patch("/api/jobs/{job_id}/look")
def job_look(job_id: str, body: LookIn):
    try:
        return jobs().set_look(job_id, body.model_dump(exclude_none=True))
    except JobError as exc:
        raise _err(exc)


@app.patch("/api/jobs/{job_id}/clips/{clip_id}/look")
def clip_look(job_id: str, clip_id: int, body: LookIn):
    try:
        return jobs().set_look(job_id, body.model_dump(exclude_none=True), clip_id=clip_id)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/mask")
def job_mask(job_id: str, body: JobMaskIn):
    try:
        return jobs().set_mask(job_id, body.mask_id, body.preset)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/mask")
def clip_mask(job_id: str, clip_id: int, body: JobMaskIn):
    try:
        return jobs().set_mask(job_id, body.mask_id, body.preset, clip_id=clip_id, reset=body.reset)
    except JobError as exc:
        raise _err(exc)


class MaskEditIn(BaseModel):
    mask: dict                      # background + layers aus dem Clip-Studio
    scope: str = "video"            # "video" = alle Clips, "clip" = nur dieser


class MaskTemplateIn(BaseModel):
    name: str | None = None
    update: bool = False            # True = bisherige Vorlage überschreiben
    t: float = 0.0                  # Stelle im Quellvideo (Standbild im Masken-Editor)
    sub_y: float | None = None


@app.put("/api/jobs/{job_id}/clips/{clip_id}/mask")
def edit_clip_mask(job_id: str, clip_id: int, body: MaskEditIn):
    try:
        return jobs().save_mask(job_id, clip_id, body.mask, body.scope)
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/mask/assets")
async def upload_clip_mask_asset(job_id: str, clip_id: int, request: Request):
    data = await request.body()
    if not data:
        raise HTTPException(400, "Leere Datei")
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(400, "Bild ist zu groß (max. 25 MB).")
    try:
        return {"file": jobs().save_mask_asset(job_id, clip_id, request.headers.get("x-filename", "bild.png"), data)}
    except JobError as exc:
        raise _err(exc)


@app.post("/api/jobs/{job_id}/clips/{clip_id}/mask/template")
def clip_mask_template(job_id: str, clip_id: int, body: MaskTemplateIn):
    """Layout aus dem Clip-Studio als Vorlage (Menü „Masken“) speichern."""
    try:
        return jobs().mask_to_template(job_id, clip_id, body.name, body.update, body.t, body.sub_y)
    except JobError as exc:
        raise _err(exc)


@app.get("/api/jobs/{job_id}/maskfile/{folder}/{name}")
def job_mask_file(job_id: str, folder: str, name: str):
    try:
        d = jobs().job_dir(job_id)
    except JobError as exc:
        raise _err(exc)
    f = (d / folder / name).resolve()
    if not (folder == "mask" or folder.startswith("mask-c")) or f.parent != (d / folder).resolve() or not f.is_file():
        raise HTTPException(404, "Bild nicht gefunden")
    return FileResponse(f, headers={"Cache-Control": "max-age=3600"})


@app.get("/api/fonts/{name:path}")
def font_file(name: str):
    from .subtitles import FONT_DIR
    f = (FONT_DIR / name).resolve()
    if FONT_DIR.resolve() not in f.parents or f.suffix.lower() not in (".ttf", ".otf") or not f.is_file():
        raise HTTPException(404, "Schrift nicht gefunden")
    return FileResponse(f, headers={"Cache-Control": "max-age=86400"})


MEDIA_EXT = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi", ".png", ".jpg", ".jpeg", ".webp"}


@app.get("/api/media")
def media_file(path: str):
    """Lokales Video oder Bild zeigen (B-Roll in der Vorschau). Nur Mediendateien; die App läuft nur auf diesem PC."""
    f = Path(path)
    if f.suffix.lower() not in MEDIA_EXT or not f.is_file():
        raise HTTPException(404, "Video nicht gefunden")
    return FileResponse(f)


# ---------------------------------------------------------------- Analyse (aus eigenen Shorts lernen)

class VorschlagIn(BaseModel):
    uebernehmen: bool
    text: str | None = None


class RegelIn(BaseModel):
    aktiv: bool | None = None
    text: str | None = None


def _lernen(fn, *args, **kw) -> dict:
    try:
        fn(*args, **kw)
        return lernen.overview()
    except lernen.LernError as exc:
        raise _err(exc)


@app.get("/api/lernen")
def lernen_get():
    return lernen.overview()


@app.get("/api/lernen/status")
def lernen_status():
    return lernen.status()


@app.get("/api/lernen/dashboard")
def lernen_dashboard():
    return lernen.dashboard()


@app.get("/api/lernen/video/{vid}")
def lernen_video(vid: str):
    try:
        return lernen.video(vid)
    except lernen.LernError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/lernen/{what}")
def lernen_run(what: str):
    if what not in ("sync", "kanal"):
        raise HTTPException(404, "Unbekannte Aktion")
    return _lernen(lernen.run, what)


@app.post("/api/lernen/vorschlaege/{sid}")
def lernen_decide(sid: str, body: VorschlagIn):
    return _lernen(lernen.decide, sid, body.uebernehmen, body.text)


@app.patch("/api/lernen/regeln/{rid}")
def lernen_rule(rid: str, body: RegelIn):
    return _lernen(lernen.set_rule, rid, body.aktiv, body.text)


@app.delete("/api/lernen/regeln/{rid}")
def lernen_rule_delete(rid: str):
    return _lernen(lernen.set_rule, rid, delete=True)


# ---------------------------------------------------------------- Masken (eigene Hochformat-Layouts)

def _mask_err(exc: Exception) -> HTTPException:
    return HTTPException(404 if "nicht gefunden" in str(exc) else 400, str(exc))


class MaskIn(BaseModel):
    name: str = "Neue Maske"
    copy_from: str | None = None


class MaskPreviewIn(BaseModel):
    mask: dict
    path: str
    t: float = 0


@app.get("/api/masks")
def list_masks():
    from . import masks
    return masks.list_masks()


@app.post("/api/masks")
def create_mask(body: MaskIn):
    from . import masks
    try:
        return masks.create(body.name, body.copy_from)
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.get("/api/masks/source-info")
def mask_source_info(path: str):
    from . import masks
    try:
        return {**masks.source_info(path), "size": Path(path).stat().st_size}
    except (masks.MaskError, Exception) as exc:
        raise _mask_err(exc)


@app.get("/api/masks/frame")
def mask_frame(path: str, t: float = 0):
    from . import masks
    try:
        return FileResponse(masks.frame(path, t), headers={"Cache-Control": "max-age=3600"})
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.get("/api/masks/facecam")
def mask_facecam(path: str, t: float = 0):
    """Facecam im Quellvideo suchen (für den Masken-Editor)."""
    from . import masks
    try:
        return {"box": masks.detect_facecam(path, t)}
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.get("/api/masks/{mask_id}")
def get_mask(mask_id: str):
    from . import masks
    try:
        return masks.get(mask_id)
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.put("/api/masks/{mask_id}")
def update_mask(mask_id: str, body: dict):
    from . import masks
    try:
        return masks.update(mask_id, body)
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.delete("/api/masks/{mask_id}")
def delete_mask(mask_id: str):
    from . import masks
    try:
        masks.delete(mask_id)
        return {"ok": True}
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.post("/api/masks/{mask_id}/assets")
async def upload_mask_asset(mask_id: str, request: Request):
    """Bild für eine Maske hochladen (Body = Datei, Name im Header X-Filename)."""
    from . import masks
    data = await request.body()
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(400, "Bild ist zu groß (max. 25 MB).")
    try:
        return {"file": masks.save_asset(mask_id, request.headers.get("x-filename", "bild.png"), data)}
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.get("/api/masks/{mask_id}/assets/{name}")
def mask_asset(mask_id: str, name: str):
    from . import masks
    try:
        return FileResponse(masks.asset_path(mask_id, name))
    except masks.MaskError as exc:
        raise _mask_err(exc)


@app.post("/api/masks/{mask_id}/preview")
def mask_preview(mask_id: str, body: MaskPreviewIn):
    """Echte Vorschau mit dem Render-Filter (ungespeicherte Änderungen werden mitgeschickt)."""
    from . import masks
    try:
        return FileResponse(masks.preview(mask_id, body.mask, body.path, body.t), headers={"Cache-Control": "no-store"})
    except (masks.MaskError, ValueError) as exc:
        raise _mask_err(exc)


# ---------------------------------------------------------------- Dateien wählen

@app.get("/api/probe")
def probe_video(path: str):
    """Tonspuren einer Videodatei (für die Spurwahl beim Anlegen eines Jobs)."""
    from . import audio_tracks

    if not Path(path).is_file():
        raise HTTPException(404, "Datei nicht gefunden")
    try:
        return {"tracks": audio_tracks.probe(path)}
    except Exception as exc:
        raise HTTPException(400, f"Datei konnte nicht gelesen werden: {exc}")


AUDIO_EXT = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".aac"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}


def _free(path: str) -> int | None:
    try:
        return shutil.disk_usage(path).free
    except OSError:   # leeres Kartenlaufwerk, gesperrte Festplatte
        return None


@app.get("/api/browse")
def browse(path: str | None = None, audio: bool = False, images: bool = False):
    """Lokale Ordner und Videos auflisten, damit große Dateien nicht hochgeladen werden müssen."""
    if not path:
        roots = [f"{d}:\\" for d in string.ascii_uppercase if Path(f"{d}:\\").exists()] if os.name == "nt" else \
            ["/", *(str(p) for base in ("/media", "/run/media") for p in sorted(Path(base).glob("*/*")) if os.path.ismount(p))]
        home = Path.home()
        quick = [p for p in (home / "Videos", home / "Music", home / "Pictures", home / "Downloads", home / "Desktop", home / "Documents") if p.exists()]
        return {"path": None, "parent": None,
                "dirs": [{"name": str(p), "path": str(p)} for p in quick] + [{"name": r, "path": r, "laufwerk": True, "frei": _free(r)} for r in roots], "files": []}
    p = Path(path)
    if not p.is_dir():
        raise HTTPException(404, "Ordner nicht gefunden")
    dirs, files = [], []
    try:
        for e in sorted(p.iterdir(), key=lambda e: e.name.lower()):
            if e.name.startswith((".", "$")):
                continue
            try:
                if e.is_dir():
                    dirs.append({"name": e.name, "path": str(e)})
                elif e.suffix.lower() in VIDEO_EXT or (audio and e.suffix.lower() in AUDIO_EXT) \
                        or (images and e.suffix.lower() in IMAGE_EXT):
                    files.append({"name": e.name, "path": str(e), "size": e.stat().st_size})
            except OSError:
                continue
    except PermissionError:
        raise HTTPException(403, "Kein Zugriff auf diesen Ordner")
    parent = str(p.parent) if p.parent != p else None
    return {"path": str(p), "parent": parent, "dirs": dirs, "files": files}


def _same_file(name: str, size: int, modified: int) -> Path | None:
    """Dasselbe Video schon einmal hochgeladen? Name, Größe und Änderungszeit müssen passen."""
    from .downloader import file_title
    title, ext = file_title(Path(name).stem), Path(name).suffix.lower()
    for i in range(100):
        p = UPLOAD_DIR / (f"{title} ({i}){ext}" if i else f"{title}{ext}")
        if not p.exists():
            return None
        st = p.stat()
        if st.st_size == size and abs(st.st_mtime - modified / 1000) < 2:
            return p
    return None


class UploadCheckIn(BaseModel):
    name: str
    size: int
    modified: int


@app.post("/api/upload/pruefen")
def check_upload(body: UploadCheckIn):
    """Vor dem Hochladen: Dateityp, freier Platz, und ob das Video schon da ist (dann ist path gesetzt)."""
    ext = Path(body.name).suffix.lower()
    if ext not in VIDEO_EXT:
        raise HTTPException(400, f"Dateityp {ext or '?'} wird nicht unterstützt")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    if done := _same_file(body.name, body.size, body.modified):
        return {"path": str(done)}
    free = shutil.disk_usage(UPLOAD_DIR).free
    if body.size + 1_000_000_000 > free:
        raise HTTPException(400, f"Zu wenig Platz auf der Festplatte: Das Video hat {body.size / 1e9:.1f} GB, frei sind {free / 1e9:.1f} GB.")
    return {"path": None}


@app.post("/api/upload")
async def upload(request: Request):
    """Rohes Hochladen (Body = Datei), Dateiname (URL-kodiert) im Header X-Filename. Wird gestreamt gespeichert."""
    name = unquote(request.headers.get("x-filename", "upload.mp4"))
    stem, ext = Path(name).stem, Path(name).suffix.lower()
    if ext not in VIDEO_EXT:
        raise HTTPException(400, f"Dateityp {ext or '?'} wird nicht unterstützt")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    from .downloader import file_title
    target = UPLOAD_DIR / f"{file_title(stem)}{ext}"  # Originalname lesbar lassen (nur verbotene Zeichen weg)
    i = 1
    while target.exists():
        target = UPLOAD_DIR / f"{file_title(stem)} ({i}){ext}"
        i += 1
    tmp = target.with_suffix(target.suffix + ".part")
    print(f"Video wird übernommen: {target.name}")
    try:
        with open(tmp, "wb") as f:
            async for chunk in request.stream():
                f.write(chunk)
        if (modified := request.headers.get("x-modified", "")).isdigit():
            os.utime(tmp, (int(modified) / 1000,) * 2)   # daran erkennt _same_file das Video wieder
        tmp.replace(target)
    except BaseException as exc:   # abgebrochen oder Platte voll: keine halben Dateien liegen lassen
        tmp.unlink(missing_ok=True)
        print(f"Übernahme abgebrochen: {target.name}")
        if isinstance(exc, ClientDisconnect):   # Seite geschlossen oder neu geladen
            return Response(status_code=499)
        if isinstance(exc, OSError):
            raise HTTPException(500, f"Das Video konnte nicht gespeichert werden: {exc.strerror or exc}")
        raise
    print(f"Video übernommen: {target.name} ({target.stat().st_size / 1e6:.0f} MB)")
    return {"path": str(target), "size": target.stat().st_size}


# ---------------------------------------------------------------- Konten

def _platform_err(exc: Exception) -> HTTPException:
    return HTTPException(400, str(exc))


@app.get("/api/accounts")
def get_accounts():
    from . import elevenlabs, texte

    settings = accounts.load_settings()
    return {"youtube": youtube.status(), "tiktok": tiktok.status(), **meta.status(),
            "elevenlabs": elevenlabs.status(),
            "settings": settings, "link_adressen": {k: texte.address(k, settings) for k in texte.SOCIALS}}


@app.put("/api/settings")
def put_settings(patch: dict):
    saved = accounts.save_settings(patch)
    if "texte" in patch or "socials" in (patch.get("shorts") or {}):
        jobs().refresh_exports()
    return saved


@app.post("/api/accounts/youtube/client-secret")
async def youtube_client_secret(request: Request):
    try:
        youtube.save_client_secret(await request.body())
        return youtube.status()
    except youtube.YouTubeError as exc:
        raise _platform_err(exc)


@app.post("/api/accounts/youtube/connect")
def youtube_connect():
    try:
        youtube.connect_async()
        return youtube.status()
    except youtube.YouTubeError as exc:
        raise _platform_err(exc)


@app.post("/api/accounts/youtube/disconnect")
def youtube_disconnect():
    youtube.disconnect()
    return youtube.status()


class TikTokAppIn(BaseModel):
    client_key: str
    client_secret: str


@app.put("/api/accounts/tiktok/app")
def tiktok_app(body: TikTokAppIn):
    try:
        tiktok.save_app(body.client_key, body.client_secret)
        return tiktok.status()
    except tiktok.TikTokError as exc:
        raise _platform_err(exc)


@app.get("/api/accounts/tiktok/login")
def tiktok_login():
    try:
        return RedirectResponse(tiktok.login_url())
    except tiktok.TikTokError as exc:
        raise _platform_err(exc)


@app.get("/api/auth/tiktok/callback/")
@app.get("/api/auth/tiktok/callback")
def tiktok_callback(request: Request):
    try:
        tiktok.handle_callback(dict(request.query_params))
        return RedirectResponse("/#/einstellungen?tiktok=ok")
    except tiktok.TikTokError as exc:
        return RedirectResponse(f"/#/einstellungen?tiktok_error={quote(str(exc))}")


@app.get("/api/accounts/tiktok/creator")
def tiktok_creator():
    try:
        return tiktok.creator_info()
    except tiktok.TikTokError as exc:
        raise _platform_err(exc)


@app.post("/api/accounts/tiktok/disconnect")
def tiktok_disconnect():
    tiktok.disconnect()
    return tiktok.status()


class MetaAppIn(BaseModel):
    app_id: str
    app_secret: str


class MetaTokenIn(BaseModel):
    token: str


class MetaPageIn(BaseModel):
    page_id: str


@app.put("/api/accounts/meta/app")
def meta_app(body: MetaAppIn):
    try:
        meta.save_app(body.app_id, body.app_secret)
        return meta.status()
    except meta.MetaError as exc:
        raise _platform_err(exc)


@app.get("/api/accounts/meta/login")
def meta_login():
    try:
        return RedirectResponse(meta.login_url())
    except meta.MetaError as exc:
        raise _platform_err(exc)


@app.get("/api/auth/meta/callback")
def meta_callback(request: Request):
    try:
        meta.handle_callback(dict(request.query_params))
        return RedirectResponse("/#/einstellungen?bereich=instagram&meta=ok")
    except meta.MetaError as exc:
        return RedirectResponse(f"/#/einstellungen?bereich=instagram&meta_error={quote(str(exc))}")


@app.post("/api/accounts/meta/token")
def meta_token(body: MetaTokenIn):
    try:
        meta.connect_token(body.token)
        return meta.status()
    except meta.MetaError as exc:
        raise _platform_err(exc)


@app.put("/api/accounts/meta/page")
def meta_page(body: MetaPageIn):
    try:
        meta.select_page(body.page_id)
        return meta.status()
    except meta.MetaError as exc:
        raise _platform_err(exc)


@app.post("/api/accounts/meta/disconnect")
def meta_disconnect():
    meta.disconnect()
    return meta.status()


# ---------------------------------------------------------------- Veröffentlichungen

class PostIn(BaseModel):
    job_id: str
    clip_id: int
    platforms: list[str]
    scheduled_at: str | None = None  # ISO; ohne Zeitzone = lokale Zeit; leer = sofort


class AutoIn(BaseModel):
    job_id: str | None = None  # leer = alle Jobs
    platforms: list[str]
    times: list[str]
    start: str | None = None   # Datum YYYY-MM-DD
    per_day: int | None = None


class RescheduleIn(BaseModel):
    scheduled_at: str


def posts() -> PostManager:
    global post_manager
    if post_manager is None:
        post_manager = PostManager(start_thread=not config.TEST_SERVER)
    return post_manager


post_manager: PostManager | None = None


@app.get("/api/posts")
def list_posts(job_id: str | None = None):
    return posts().list(job_id)


@app.post("/api/posts")
def create_post(body: PostIn):
    try:
        return posts().create(body.job_id, body.clip_id, body.platforms, body.scheduled_at)
    except (PostError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class HandIn(BaseModel):
    job_id: str
    clip_id: int
    scheduled_at: str | None = None


@app.post("/api/posts/hand")
def post_by_hand(body: HandIn):
    try:
        return posts().by_hand(body.job_id, body.clip_id, body.scheduled_at)
    except (PostError, ValueError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/posts/auto")
def auto_schedule(body: AutoIn):
    """Alle freigegebenen, noch nicht eingeplanten Clips auf freie Termine verteilen."""
    planned = {(p["job_id"], p["clip_id"], p["platform"]) for p in posts().list()
               if p["status"] not in ("abgebrochen", "fehler", "verpasst")}
    refs = []
    for job in jobs().list_jobs():
        if body.job_id and job["id"] != body.job_id:
            continue
        for c in jobs().get_job(job["id"], log_lines=0)["clips"]:
            if c.get("status") == "freigegeben" and c.get("datei") and \
                    not all((job["id"], c["id"], pf) in planned for pf in body.platforms):
                refs.append((job["id"], c["id"]))
    if not refs:
        raise HTTPException(400, "Keine freigegebenen Clips, die noch eingeplant werden müssten.")
    try:
        missing = [pf for pf in body.platforms]
        created = []
        for ref in refs:
            todo = [pf for pf in missing if (ref[0], ref[1], pf) not in planned]
            created += posts().auto_schedule([ref], todo, body.times, body.start, body.per_day)
        if not created:
            raise PostError("Die übrigen Clips passen nicht auf die gewählten Plattformen (Facebook-Reels: höchstens 90 Sekunden).")
        return created
    except (PostError, ValueError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/posts/{post_id}/cancel")
def cancel_post(post_id: str):
    try:
        return posts().cancel(post_id)
    except PostError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/posts/{post_id}/retry")
def retry_post(post_id: str, now: bool = False):
    try:
        return posts().retry(post_id, now=now)
    except PostError as exc:
        raise HTTPException(400, str(exc))


class LinkedIn(BaseModel):
    fertig: bool = True


@app.post("/api/posts/{post_id}/verknuepft")
def linked_post(post_id: str, body: LinkedIn):
    try:
        return posts().linked(post_id, body.fertig)
    except PostError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/posts/{post_id}/reschedule")
def reschedule_post(post_id: str, body: RescheduleIn):
    try:
        return posts().reschedule(post_id, body.scheduled_at)
    except (PostError, ValueError) as exc:
        raise HTTPException(400, str(exc))


# ---------------------------------------------------------------- Stil-Lernen

from . import styles as styles_mod  # noqa: E402


class ApiKeyIn(BaseModel):
    key: str


class NameIn(BaseModel):
    name: str


class ChannelIn(BaseModel):
    channel: str


class FolderIn(BaseModel):
    path: str | None = None
    max_videos: int = 12


def _style_err(exc: Exception) -> HTTPException:
    return HTTPException(404 if "nicht gefunden" in str(exc) else 400, str(exc))


@app.put("/api/accounts/youtube-api-key")
def put_youtube_api_key(body: ApiKeyIn):
    try:
        styles_mod.save_api_key(body.key)
        return {"ok": True}
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.get("/api/styles")
def list_styles():
    lite = []
    for s in styles_mod.list_styles():
        s = dict(s)
        s["channels"] = [{k: v for k, v in c.items() if k != "videos"} | {"video_count_fetched": len(c.get("videos", []))}
                         for c in s.get("channels", [])]
        s.pop("log", None)
        lite.append(s)
    return {"styles": lite, "default": styles_mod.default_style_id(), "defaults": styles_mod.defaults(),
            "has_api_key": styles_mod.has_api_key()}


class StyleIn(BaseModel):
    name: str
    format: str = "shorts"


@app.post("/api/styles")
def create_style(body: StyleIn):
    return styles_mod.create(body.name, body.format)


@app.get("/api/styles/{style_id}")
def get_style(style_id: str):
    try:
        s = dict(styles_mod.load(style_id))
    except styles_mod.StyleError as exc:
        raise _style_err(exc)
    s["running"] = style_id in styles_mod._running
    for c in s.get("channels", []):
        vids = sorted(c.pop("videos", []), key=lambda v: -v["views"])
        c["video_count_fetched"] = len(vids)
        c["top_videos"] = vids[:8]
    s["log"] = (s.get("log") or [])[-60:]
    return s


@app.put("/api/styles/{style_id}")
def update_style(style_id: str, patch: dict):
    try:
        return styles_mod.update(style_id, patch)
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.delete("/api/styles/{style_id}")
def delete_style(style_id: str):
    styles_mod.delete(style_id)
    if styles_mod.default_style_id() == style_id:
        styles_mod.set_default(None)
    return {"ok": True}


@app.post("/api/styles/{style_id}/channels")
def add_style_channel(style_id: str, body: ChannelIn):
    try:
        styles_mod.add_channel(style_id, body.channel)
        return get_style(style_id)
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.delete("/api/styles/{style_id}/channels/{channel_id}")
def remove_style_channel(style_id: str, channel_id: str):
    try:
        styles_mod.remove_channel(style_id, channel_id)
        return get_style(style_id)
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.put("/api/styles/{style_id}/folder")
def set_style_folder(style_id: str, body: FolderIn):
    try:
        styles_mod.set_folder(style_id, body.path, body.max_videos)
        return get_style(style_id)
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.post("/api/styles/{style_id}/analyze")
def analyze_style(style_id: str):
    try:
        styles_mod.analyze_async(style_id)
        return {"ok": True}
    except styles_mod.StyleError as exc:
        raise _style_err(exc)


@app.post("/api/styles/{style_id}/default")
def default_style(style_id: str, kind: str = "shorts"):
    styles_mod.set_default(None if style_id == "keiner" else style_id, kind if kind in ("shorts", "long") else "shorts")
    return {"ok": True}


# ---------------------------------------------------------------- Referenz-Board (content/references/*.md)

from . import references as refs_mod  # noqa: E402


def _ref_err(exc: Exception) -> HTTPException:
    return HTTPException(404 if "nicht gefunden" in str(exc) else 400, str(exc))


@app.get("/api/references")
def list_references():
    return {"references": refs_mod.list_refs(), "aspects": refs_mod.ASPECTS}


@app.post("/api/references")
def create_reference(body: dict):
    try:
        return refs_mod.create(body)
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.get("/api/references/images/{name}")
def reference_image(name: str):
    try:
        return FileResponse(refs_mod.image_path(name), headers={"Cache-Control": "max-age=3600"})
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.get("/api/references/{ref_id}")
def get_reference(ref_id: str):
    try:
        return refs_mod.load(ref_id)
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.patch("/api/references/{ref_id}")
def update_reference(ref_id: str, patch: dict):
    try:
        return refs_mod.update(ref_id, patch)
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.delete("/api/references/{ref_id}")
def delete_reference(ref_id: str):
    try:
        refs_mod.delete(ref_id)
        return {"ok": True}
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.post("/api/references/{ref_id}/images")
async def add_reference_image(ref_id: str, request: Request):
    """Screenshot hinzufügen: Body = Bilddatei, Dateiname im Header X-Filename."""
    try:
        return refs_mod.add_image(ref_id, await request.body(), request.headers.get("x-filename", "bild.png"))
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.post("/api/references/{ref_id}/links")
def add_reference_links(ref_id: str, body: dict):
    """Mehrere Links auf einmal (Liste oder Text mit einem Link pro Zeile)."""
    try:
        return refs_mod.add_links(ref_id, body.get("links") or [])
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.post("/api/references/{ref_id}/merge")
def merge_references(ref_id: str, body: dict):
    try:
        return refs_mod.merge(ref_id, list(body.get("sources") or []))
    except refs_mod.ReferenceError_ as exc:
        raise _ref_err(exc)


@app.post("/api/references/{ref_id}/suggest")
def suggest_reference(ref_id: str):
    """KI-Vorschlag für Aspekte/Bausteine (läuft synchron, dauert ca. 20-90 s)."""
    try:
        return refs_mod.suggest(ref_id)
    except (refs_mod.ReferenceError_, llm_mod.LLMError) as exc:
        raise HTTPException(400, str(exc))


# ---------------------------------------------------------------- Long-Form-Projekte & Stimmen

from . import voices as voices_mod  # noqa: E402
from .projects import ProjectError, ProjectManager  # noqa: E402

project_manager: ProjectManager | None = None


def projects() -> ProjectManager:
    global project_manager
    if project_manager is None:
        project_manager = ProjectManager()
    return project_manager


class ProjectIn(BaseModel):
    idea: str
    target_minutes: float = 8
    style_id: str | None = None
    title: str | None = None
    mode: str = "aufnahme"          # "aufnahme" = selbst einsprechen, "stimme" = ElevenLabs
    voice_id: str | None = None


class ShortsIn(BaseModel):
    layout: str = "face"
    min_score: int = Field(default=config.DEFAULT_MIN_SCORE, ge=0, le=100)
    mask_id: str | None = None


class VoiceIn(BaseModel):
    name: str
    source: str
    start: float = 0
    duration: float = 60
    consent: bool = False
    track: int | str | None = None


class PreviewIn(BaseModel):
    voice: str | None = None
    text: str | None = None


def _proj_err(exc: Exception) -> HTTPException:
    return HTTPException(404 if "nicht gefunden" in str(exc) else 400, str(exc))


@app.get("/api/projects")
def list_projects():
    return projects().list()


@app.post("/api/projects")
def create_project(body: ProjectIn):
    try:
        return projects().create(body.idea, body.target_minutes, body.style_id, body.title, body.mode, body.voice_id)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    try:
        p = projects().get(pid)
        p["queue_busy"] = projects().current not in (None, pid)
        return p
    except ProjectError as exc:
        raise _proj_err(exc)


@app.patch("/api/projects/{pid}")
def update_project(pid: str, patch: dict):
    try:
        return projects().update(pid, patch)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/script")
def regenerate_script(pid: str):
    try:
        projects().regenerate_script(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/scenes")
def plan_project_scenes(pid: str):
    """Szenenplan per KI (läuft in der Warteschlange)."""
    try:
        projects().plan_scenes(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.get("/api/grafik/vorschau")
def grafik_preview(d: str):
    """Live-Vorschau einer Grafik als HTML-Seite (dasselbe HTML wie beim Rendern)."""
    from . import grafik
    try:
        g = grafik.clean(json.loads(d))
    except ValueError:
        g = None
    if not grafik.complete(g):
        raise HTTPException(400, "Grafik ist unvollständig")
    return HTMLResponse(grafik.html(g, preview=True))


@app.get("/api/grafik/{name}")
def grafik_file(name: str):
    from . import grafik
    if name not in grafik.FILES:
        raise HTTPException(404, "Datei nicht gefunden")
    return FileResponse(grafik.FILES[name], headers={"Cache-Control": "no-cache"})


class AutoIn(BaseModel):
    freigabe: bool = False   # User hat bestätigt, dass Abschnitte fremder YouTube-Videos geladen werden


@app.post("/api/projects/{pid}/auto")
def auto_project(pid: str, body: AutoIn):
    """KI baut die Vorschau: Szenen, Material, Selbstkontrolle, Ton."""
    if not body.freigabe:
        raise HTTPException(400, "Fremdes Material wird nur nach deiner Freigabe geladen.")
    try:
        projects().auto(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise HTTPException(400, str(exc))


class FeedbackIn(BaseModel):
    bereich: str = "video"   # oder "skript"
    punkte: list[dict]       # [{text, szene (id), sekunde}]


@app.post("/api/projects/{pid}/feedback")
def project_feedback(pid: str, body: FeedbackIn):
    """Anmerkungen umsetzen lassen (lädt bei Bedarf neue YouTube-Abschnitte, darauf weist die Oberfläche hin)."""
    try:
        projects().give_feedback(pid, "skript" if body.bereich == "skript" else "video", body.punkte)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/feedback/undo")
def undo_project_feedback(pid: str):
    try:
        return projects().undo_feedback(pid)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/scenes/match")
def match_project_scenes(pid: str):
    """Eigene Gameplay-Videos sichten und den Szenen zuordnen (Vorschläge)."""
    try:
        projects().match_scenes(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.patch("/api/projects/{pid}/scenes/{sid}")
def update_project_scene(pid: str, sid: str, patch: dict):
    try:
        return projects().update_scene(pid, sid, patch)
    except (ProjectError, ValueError, TypeError) as exc:
        raise _proj_err(exc)


class SplitIn(BaseModel):
    word: int
    offset: float = 0


@app.post("/api/projects/{pid}/scenes/{sid}/split")
def split_project_scene(pid: str, sid: str, body: SplitIn):
    try:
        return projects().split_scene(pid, sid, body.word, body.offset)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/scenes/{sid}/merge")
def merge_project_scene(pid: str, sid: str):
    try:
        return projects().merge_scene(pid, sid)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.put("/api/projects/{pid}/scenes")
def restore_project_scenes(pid: str, scenes: list[dict]):
    try:
        return projects().restore_scenes(pid, scenes)
    except (ProjectError, ValueError, TypeError) as exc:
        raise _proj_err(exc)


@app.get("/api/projects/{pid}/studio")
def project_studio(pid: str):
    """Long-Form-Studio: Zeitachse und Einstellungen für die Live-Vorschau."""
    try:
        return projects().studio(pid)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.get("/api/projects/{pid}/studio/ton")
def project_studio_audio(pid: str):
    try:
        f = projects()._dir(pid) / "work" / "stimme.wav"
    except ProjectError as exc:
        raise _proj_err(exc)
    if not f.is_file():
        raise HTTPException(404, "Ton nicht gefunden")
    return FileResponse(f, media_type="audio/wav")


@app.get("/api/projects/{pid}/musik/{cid}")
def project_music(pid: str, cid: str):
    try:
        f = projects().music_file(pid, cid)
    except ProjectError as exc:
        raise _proj_err(exc)
    if not f:
        raise HTTPException(404, "Musik nicht gefunden")
    return FileResponse(f, media_type="audio/mp4")


@app.delete("/api/projects/{pid}/musik/{cid}")
def remove_project_music(pid: str, cid: str):
    try:
        return projects().remove_music(pid, cid)
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/cut")
def cut_project(pid: str):
    """Nur den Ton schneiden (Aufnahme transkribieren bzw. KI-Stimme sprechen)."""
    try:
        projects().cut(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.post("/api/projects/{pid}/produce")
def produce_project(pid: str):
    try:
        projects().produce(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.delete("/api/projects/{pid}")
def delete_project(pid: str):
    try:
        projects().delete(pid)
        return {"ok": True}
    except ProjectError as exc:
        raise _proj_err(exc)


@app.get("/api/projects/{pid}/files/{name}")
def project_file(pid: str, name: str, download: bool = False):
    try:
        d = projects()._dir(pid)
    except ProjectError as exc:
        raise _proj_err(exc)
    f = (d / name).resolve()
    if f.parent != d or not f.is_file():
        raise HTTPException(404, "Datei nicht gefunden")
    return FileResponse(f, filename=f.name if download else None)


@app.post("/api/projects/{pid}/shorts")
def shorts_from_project(pid: str, body: ShortsIn):
    """Aus dem fertigen Langvideo Shorts machen (normaler Job)."""
    try:
        d = projects()._dir(pid)
        p = projects().get(pid)
    except ProjectError as exc:
        raise _proj_err(exc)
    if not p.get("output"):
        raise HTTPException(400, "Das Video ist noch nicht fertig.")
    try:
        job = jobs().create_job(str(d / p["output"]["video"]), layout=body.layout, min_score=body.min_score,
                                style_id=p.get("style_id"), analysis_track=None, render_track=None,
                                mask_id=body.mask_id)
    except JobError as exc:
        raise _err(exc)
    return job


@app.get("/api/voices")
def list_voices():
    from . import elevenlabs

    el_status = elevenlabs.status()
    el_voices = []
    if el_status.get("configured") and not el_status.get("error"):
        own = {v.get("remote_id") for v in voices_mod.list_voices()}
        try:
            el_voices = [v for v in elevenlabs.account_voices() if v["voice_id"] not in own]
        except elevenlabs.ElevenLabsError as exc:
            el_status["error"] = str(exc)
    return {"voices": voices_mod.list_voices(),
            "elevenlabs": el_status, "elevenlabs_voices": el_voices}


@app.post("/api/voices")
def create_voice(body: VoiceIn):
    try:
        return voices_mod.create(body.name, body.source, body.start, body.duration, body.consent, body.track)
    except voices_mod.VoiceError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/voices/preview")
def preview_voice(body: PreviewIn):
    try:
        return FileResponse(voices_mod.preview(body.voice, body.text or ""), media_type="audio/wav")
    except voices_mod.VoiceError as exc:
        raise HTTPException(400, str(exc))


@app.put("/api/accounts/elevenlabs")
def put_elevenlabs_key(body: ApiKeyIn):
    from . import elevenlabs

    try:
        elevenlabs.save_key(body.key)
        return elevenlabs.status()
    except elevenlabs.ElevenLabsError as exc:
        raise HTTPException(400, str(exc))


@app.delete("/api/accounts/elevenlabs")
def delete_elevenlabs_key():
    from . import elevenlabs

    elevenlabs.remove_key()
    return {"ok": True}


@app.get("/api/elevenlabs/models")
def elevenlabs_models():
    from . import elevenlabs

    try:
        return elevenlabs.models()
    except elevenlabs.ElevenLabsError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/voices/{voice_id}/sample")
def voice_sample(voice_id: str):
    try:
        voices_mod.get(voice_id)
    except voices_mod.VoiceError as exc:
        raise HTTPException(404, str(exc))
    return FileResponse(voices_mod.VOICES_DIR / voice_id / "reference.wav")


@app.delete("/api/voices/{voice_id}")
def delete_voice(voice_id: str):
    try:
        voices_mod.delete(voice_id)
        return {"ok": True}
    except voices_mod.VoiceError as exc:
        raise HTTPException(404, str(exc))


# ---------------------------------------------------------------- YouTube-Download

from . import downloader  # noqa: E402

downloads = downloader.DownloadManager()


class DownloadIn(BaseModel):
    url: str
    quality: str = "1440"
    rights: bool = False   # Bestätigung: eigenes Video oder Erlaubnis des Rechteinhabers


@app.post("/api/download/info")
def download_info(body: DownloadIn):
    try:
        return downloader.info(body.url)
    except downloader.DownloadError as e:
        raise HTTPException(400, str(e))


@app.post("/api/download")
def download_start(body: DownloadIn):
    if not body.rights:
        raise HTTPException(400, "Bitte bestätigen, dass du die Rechte an diesem Video hast.")
    try:
        return downloads.start(body.url, body.quality)
    except downloader.DownloadError as e:
        raise HTTPException(400, str(e))


# Twitch-VODs: Liste und Anmeldung (cadence/twitch.py); geladen wird über /api/download

class TwitchTokenIn(BaseModel):
    token: str


@app.get("/api/twitch")
def twitch_status():
    from . import twitch

    return {"kanal": twitch.default_channel(), "konto": twitch.login_name()}


@app.get("/api/twitch/vods")
def twitch_vods(kanal: str):
    from . import twitch

    try:
        found = twitch.vods(kanal)
        name = twitch.channel_name(kanal)
    except twitch.TwitchError as e:
        raise HTTPException(400, str(e))
    if found:
        accounts.save_settings({"twitch": {"kanal": name}})
    used = {Path(j["video"]).name: j["id"] for j in jobs().list_jobs() if j.get("video")}
    return [{**v, "job": used.get(Path(v["path"]).name) if v["path"] else None} for v in found]


@app.put("/api/twitch/login")
def twitch_login(body: TwitchTokenIn):
    from . import twitch

    try:
        return {"konto": twitch.save_token(body.token)}
    except twitch.TwitchError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/twitch/login")
def twitch_logout():
    from . import twitch

    twitch.remove_token()
    return {"konto": None}


class BrollSearchIn(BaseModel):
    query: str


class BrollSectionIn(BaseModel):
    url: str
    start: float
    end: float
    freigabe: bool = False   # User hat Treffer und Stelle selbst ausgewählt (Content-ID-Risiko bekannt)


@app.post("/api/broll/search")
def broll_search(body: BrollSearchIn):
    try:
        return downloader.search(body.query)
    except downloader.DownloadError as e:
        raise HTTPException(400, str(e))


@app.post("/api/broll/download")
def broll_download(body: BrollSectionIn):
    if not body.freigabe:
        raise HTTPException(400, "Fremdes Material wird nur nach deiner Freigabe geladen.")
    try:
        return downloads.start_section(body.url, body.start, body.end)
    except downloader.DownloadError as e:
        raise HTTPException(400, str(e))


@app.get("/api/downloads")
def download_list():
    """Laufende Downloads ganzer Videos, neueste zuerst (B-Roll-Abschnitte gehören zu ihrem Clip)."""
    return downloads.running()


@app.get("/api/download/{did}")
def download_status(did: str):
    item = downloads.get(did)
    if not item:
        raise HTTPException(404, "Download nicht gefunden")
    return item


# ---------------------------------------------------------------- KI-Abo (cadence/llm.py)

@app.get("/api/ki")
def ki_status():
    return {"anbieter": llm_mod.provider(), "abos": llm_mod.status()}


@app.get("/api/ki/bereit")
def ki_ready():
    """Schnelle Prüfung für den Hinweis beim Start (ohne Anmeldestatus)."""
    return {"bereit": llm_mod.installed(llm_mod.provider())}


@app.post("/api/ki/{name}/einrichten")
def ki_setup(name: str):
    if name not in llm_mod.SETUP:
        raise HTTPException(404, "Unbekannte KI")
    return llm_mod.setup(name)


# ---------------------------------------------------------------- Speicherort (cadence/speicher.py)

class SpeicherIn(BaseModel):
    ordner: str | None = None    # leer = Standardordner


class DateiIn(BaseModel):
    datei: str


def _speicher(fn, *args):
    try:
        return fn(*args)
    except (speicher.SpeicherError, OSError) as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/speicher")
def storage_status():
    if speicher.gesperrt():
        return speicher.kurz()
    return {**speicher.status(jobs().list_jobs()), "busy": _busy()}


@app.get("/api/speicher/kurz")
def storage_short():
    from . import patch

    patch.confirm()   # /api/config ist bei fehlender Festplatte gesperrt
    if not speicher.fehlt(sofort=True):
        _startup()   # die Festplatte ist erst nach dem Start dazugekommen
    return speicher.kurz()


@app.post("/api/speicher/pruefen")
def storage_check(body: SpeicherIn):
    return _speicher(speicher.pruefen, body.ordner, [] if speicher.fehlt() else jobs().list_jobs())


@app.post("/api/speicher/umziehen")
def storage_move(body: SpeicherIn):
    return _speicher(speicher.umziehen, body.ordner, lambda: jobs().list_jobs(), _busy)


@app.post("/api/speicher/abbrechen")
def storage_cancel():
    speicher.abbrechen()
    return speicher.kurz()


@app.post("/api/speicher/aufraeumen")
def storage_cleanup():
    return _speicher(speicher.aufraeumen)


@app.post("/api/speicher/standard")
def storage_default():
    return _speicher(speicher.standard)


@app.post("/api/speicher/neustart")
def storage_restart():
    return _speicher(speicher.neu_starten)


@app.post("/api/speicher/video/loeschen")
def storage_delete_video(body: DateiIn):
    if speicher.gesperrt():
        raise HTTPException(503, "Der Speicherort ist gerade gesperrt.")
    if busy := _busy():   # ein laufender Job könnte das Video gerade lesen, ein Download es schreiben
        raise HTTPException(400, f"Cadence arbeitet noch ({', '.join(busy)}). Bitte warten, bis alles fertig ist.")
    _speicher(speicher.video_loeschen, body.datei)
    return {"ok": True}


# ---------------------------------------------------------------- Updates (cadence/update.py)

class UpdateTokenIn(BaseModel):
    token: str = ""


def _busy() -> list[str]:
    """Was gerade läuft und durch einen Neustart abbräche."""
    from . import gpu, posts as posts_mod, projects as projects_mod
    from .jobs import RUNNING

    out = []
    if any(j["status"] in RUNNING for j in jobs().list_jobs()):
        out.append("ein Short-Video ist in Arbeit")
    if any(p["status"] in projects_mod.RUNNING for p in projects().list()):
        out.append("ein Long-Form-Video ist in Arbeit")
    if jobs().nebenbei:
        out.append("die KI arbeitet an einem Clip")
    if posts().current or any(p["status"] == posts_mod.UPLOADING for p in posts().list()):
        out.append("ein Post wird hochgeladen")
    if lernen.status()["running"]:
        out.append("die Kanal-Analyse läuft")
    if any(d["status"] not in ("fertig", "fehler") for d in list(downloads.items.values())) or gpu.loading():
        out.append("ein Download läuft")
    return out


@app.get("/api/gpu")
def gpu_status():
    from . import gpu

    return gpu.status()


@app.post("/api/gpu/download")
def gpu_download():
    from . import gpu

    try:
        gpu.download()
    except gpu.GpuError as e:
        raise HTTPException(400, str(e))
    return gpu.status()


@app.get("/api/update")
def update_status(suchen: bool = False):
    from . import patch, update

    update.check(force=suchen)
    patch.check(force=suchen)
    return {**update.status(), "busy": _busy()}


@app.post("/api/update/download")
def update_download():
    from . import update

    try:
        update.download()
    except update.UpdateError as e:
        raise HTTPException(400, str(e))
    return {**update.status(), "busy": _busy()}


@app.post("/api/update/install")
def update_install():
    from . import update

    try:
        update.install(_busy())
    except update.UpdateError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.post("/api/patch/install")
def patch_install():
    """Neueste Testversion laden und damit neu starten."""
    from . import patch

    try:
        return {"nr": patch.install(_busy())}
    except patch.PatchError as e:
        raise HTTPException(400, str(e))


@app.post("/api/patch/zurueck")
def patch_back():
    """Zurück zur installierten Version."""
    from . import patch

    try:
        patch.back(_busy())
    except patch.PatchError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.put("/api/update/token")
def update_token(body: UpdateTokenIn):
    from . import update

    try:
        update.save_token(body.token)
    except update.UpdateError as e:
        raise HTTPException(400, str(e))
    return {**update.status(), "busy": _busy()}


# ---------------------------------------------------------------- Weboberfläche

if WEB_DIST.exists():
    app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path.startswith("api/"):  # unbekannte API-Pfade nicht mit der Seite beantworten (z. B. veralteter Server)
            raise HTTPException(404, "Diese Funktion kennt der laufende Server nicht – bitte Cadence neu starten.")
        f = (WEB_DIST / full_path).resolve()
        if full_path and WEB_DIST in f.parents and f.is_file():
            return FileResponse(f)
        return FileResponse(WEB_DIST / "index.html")

