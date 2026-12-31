"""Job-Verwaltung für die Weboberfläche.

Jeder Job ist ein Ordner unter data/jobs/<id>/ mit job.json (Einstellungen + Status), log.txt,
transcript.json, clips.json und clips/. Ein einzelner Worker-Thread arbeitet die Aufgaben
nacheinander ab, weil sich Whisper und das Rendern dieselbe GPU teilen.
"""
from __future__ import annotations

import functools
import heapq
import itertools
import json
import queue
import shutil
import threading
import time
import traceback
from datetime import datetime
from pathlib import Path

from . import abbruch, audio_features, config, highlights, pipeline, styles
from .downloader import video_name
from .render import slug
from .transcribe import transcribe

RUNNING = {"wartet", "transkribiert", "sucht clips", "rendert"}
EDITABLE_CLIP_FIELDS = {"untertitel", "tags", "title", "description", "hashtags", "start", "end", "status", "hook", "hook_text",
                        "emphasis", "teaser", "teaser_aus", "teaser_manuell", "einstieg_ki", "broll", "fueller", "feinschnitt", "handschnitt"}
CLIP_STATES = {"vorgeschlagen", "gerendert", "freigegeben", "verworfen"}

AUSWAHL = "Wähle aus, was geschnitten wird"


class JobError(Exception):
    pass


def _nebenbei(art: str):
    """KI-Arbeit an einem Clip, die neben der Warteschlange läuft: solange für die Seitenleiste merken (list_jobs → „nebenbei“)."""
    def wrap(fn):
        @functools.wraps(fn)
        def run(self, job_id, clip_id, *args, **kw):
            if threading.current_thread().name == "cadence-worker":   # Teil eines Laufs, der zeigt sich selbst
                return fn(self, job_id, clip_id, *args, **kw)
            nr = next(self._nr)
            self.nebenbei[nr] = {"nr": nr, "job": job_id, "clip": clip_id, "art": art}
            try:
                return fn(self, job_id, clip_id, *args, **kw)
            finally:
                self.nebenbei.pop(nr, None)
        return run
    return wrap


class JobManager:
    def __init__(self, root: Path = config.JOBS_DIR):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.tasks: queue.PriorityQueue = queue.PriorityQueue()   # (Vorrang, laufende Nummer, Job, Art, Clips)
        self._nr = itertools.count()
        self.current: str | None = None
        self.signal = abbruch.Signal()   # gehört zum laufenden Auftrag
        self.nebenbei: dict[int, dict] = {}
        if not config.TEST_SERVER:
            self._recover_interrupted()
        threading.Thread(target=self._worker, name="cadence-worker", daemon=True).start()

    # ------------------------------------------------------------------ Dateien

    def job_dir(self, job_id: str) -> Path:
        d = (self.root / job_id).resolve()
        if d.parent != self.root.resolve() or not (d / "job.json").exists():
            raise JobError(f"Job '{job_id}' nicht gefunden")
        return d

    def _read_meta(self, d: Path) -> dict:
        meta = json.loads((d / "job.json").read_text(encoding="utf-8"))
        meta.setdefault("id", d.name)
        meta["name"] = video_name(meta.get("name") or Path(meta.get("video", d.name)).stem)
        if "status" not in meta:  # Job aus der Kommandozeile
            meta["status"] = "fertig" if (d / "clips.json").exists() else "unbekannt"
        meta.setdefault("progress", 1.0 if meta["status"] == "fertig" else 0.0)
        meta.setdefault("created", datetime.fromtimestamp((d / "job.json").stat().st_mtime).isoformat(timespec="seconds"))
        if meta.get("video"):
            meta["video"] = str(config.relocate(meta["video"]))  # Projektordner umbenannt? Datei in data/ finden
        return meta

    def _write_meta(self, d: Path, meta: dict) -> None:
        meta["updated"] = datetime.now().isoformat(timespec="seconds")
        tmp = d / "job.json.tmp"
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(d / "job.json")

    def _set(self, job_id: str, **fields) -> dict:
        with self.lock:
            d = self.job_dir(job_id)
            meta = self._read_meta(d)
            meta.update(fields)
            self._write_meta(d, meta)
            return meta

    def _log(self, job_id: str, msg: str) -> None:
        line = f"[{datetime.now():%H:%M:%S}] {msg}"
        print(f"[{job_id}] {msg}")
        with self.lock, open(self.job_dir(job_id) / "log.txt", "a", encoding="utf-8") as f:
            f.write(line + "\n")

    def _recover_interrupted(self) -> None:
        for d in self.root.iterdir():
            if (d / "job.json").exists():
                meta = self._read_meta(d)
                if meta["status"] in RUNNING:
                    meta.update(status="unterbrochen", stage="Server wurde neu gestartet")
                    self._write_meta(d, meta)

    # ------------------------------------------------------------------ Lesen

    def list_jobs(self) -> list[dict]:
        jobs, side = [], list(self.nebenbei.values())
        waiting = {}   # Job → (Platz, Art), beim ersten Eintrag
        for n, t in enumerate(sorted(list(self.tasks.queue), key=lambda t: t[:2]), 1):
            waiting.setdefault(t[2], (n, t[3]))
        for d in self.root.iterdir():
            if (d / "job.json").exists():
                try:
                    meta = self._read_meta(d)
                except (json.JSONDecodeError, OSError):
                    continue
                clips = self._clips(d)
                meta["clip_count"] = len(clips)
                meta["approved_count"] = sum(c.get("status") == "freigegeben" for c in clips)
                meta["open_count"] = sum(c.get("status") in ("vorgeschlagen", "gerendert") for c in clips)
                meta["queue_position"], meta["wartet_auf"] = waiting.get(d.name, (None, None))
                meta["nebenbei"] = [{**s, "titel": next((c.get("title") for c in clips if c["id"] == s["clip"]), None)} for s in side if s["job"] == d.name]
                jobs.append(meta)
        return sorted(jobs, key=lambda m: m.get("created", ""), reverse=True)

    def _clips(self, d: Path) -> list[dict]:
        p = d / "clips.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []

    def get_job(self, job_id: str, log_lines: int = 200) -> dict:
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        meta["clips"] = [{**c, "energie": audio_features.clip_mood(d / "audio.json", c["start"], c["end"])} for c in self._clips(d)]   # nur Anzeige
        meta["reserve"] = [c["score"] for c in pipeline.load_reserve(d)]   # Wertungen der Stellen unter der Grenze
        log = d / "log.txt"
        meta["log"] = log.read_text(encoding="utf-8").splitlines()[-log_lines:] if log.exists() else []
        meta["queue_position"] = self._queue_position(job_id)
        if not meta.get("duration") and (d / "transcript.json").exists():
            meta["duration"] = self._store_duration(job_id, d)
        return meta

    def _store_duration(self, job_id: str, d: Path) -> float | None:
        """Videolänge (aus dem Transkript) einmalig im Job merken – für die Zeitleiste der Clips."""
        try:
            tr = json.loads((d / "transcript.json").read_text(encoding="utf-8"))
            dur = float(tr.get("duration") or (tr["segments"][-1]["end"] if tr.get("segments") else 0))
        except (OSError, ValueError, KeyError, IndexError):
            return None
        if dur:
            self._set(job_id, duration=round(dur, 1))
        return dur or None

    def _enqueue(self, job_id: str, kind: str, arg) -> None:
        """Schneiden und Rendern kommt vor neuen Videos dran, sonst müsste ein ausgewählter Clip warten, bis der ganze Stapel durchsucht ist."""
        self.tasks.put((1 if kind == "process" else 0, next(self._nr), job_id, kind, arg))

    def _queue_position(self, job_id: str) -> int | None:
        if self.current == job_id:
            return 0
        pending = [t[2] for t in sorted(list(self.tasks.queue), key=lambda t: t[:2])]
        return pending.index(job_id) + 1 if job_id in pending else None

    # ------------------------------------------------------------------ Schreiben

    def create_job(self, video: str, layout: str = "face", backend: str = "abo",
                   min_score: int = config.DEFAULT_MIN_SCORE, whisper: str = config.DEFAULT_WHISPER_MODEL,
                   llm_model: str | None = None, facecam=None, auto_render: bool = True,
                   analysis_track="auto", render_track="auto", style_id: str | None = None,
                   shorts_opts: dict | None = None, mask_id: str | None = None, automatik: bool = False, freigabe: bool = True) -> dict:
        from . import masks

        path = Path(video).expanduser()
        if not path.is_file():
            raise JobError(f"Datei nicht gefunden: {video}")
        if layout == "mask":
            if not mask_id:
                raise JobError("Bitte eine Maske wählen.")
            try:
                masks.get(mask_id)
            except masks.MaskError as exc:
                raise JobError(str(exc))
        job_id = f"{slug(path.stem, max_len=48)}-{datetime.now():%y%m%d-%H%M%S}"
        for n in itertools.count(2):   # mehrere Videos auf einmal: gleicher Namensanfang in derselben Sekunde
            d = self.root / job_id
            try:
                d.mkdir(parents=True)
                break
            except FileExistsError:
                job_id = f"{job_id.rsplit('_', 1)[0] if n > 2 else job_id}_{n}"
        mask = masks.snapshot(mask_id, d / "mask") if layout == "mask" else None
        meta = {
            "id": job_id, "name": video_name(path.stem), "video": str(path.resolve()), "layout": layout,
            "backend": backend, "min_score": int(min_score), "whisper": whisper, "llm_model": llm_model or None,
            "facecam": list(facecam) if facecam else None, "auto_render": bool(auto_render), "automatik": bool(automatik), "freigabe": bool(freigabe),
            "analysis_track": analysis_track, "render_track": render_track,
            "style_id": styles.fix_choice(style_id, "shorts"),
            "shorts_opts": shorts_opts or None,
            "mask": mask,
            "status": "wartet", "stage": "In der Warteschlange", "progress": 0.0, "error": None,
            "created": datetime.now().isoformat(timespec="seconds"),
        }
        self._write_meta(d, meta)
        self._log(job_id, f"Job angelegt für {path.name}")
        self._enqueue(job_id, "process", None)
        return meta

    def set_style(self, job_id: str, style_id: str) -> dict:
        """Stil eines Jobs wechseln. Wirkt beim nächsten Rendern bzw. bei neuen Vorschlägen."""
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        if meta.get("status") in RUNNING and meta.get("status") != "wartet" or self.current == job_id:
            raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
        try:
            sid = styles.fix_choice(style_id, "shorts")
        except styles.StyleError as exc:
            raise JobError(str(exc))
        self._set(job_id, style_id=sid)
        self._log(job_id, f"Stil geändert: {sid}")
        return self.get_job(job_id, log_lines=0)

    @_nebenbei("KI sucht Gameplay")
    def suggest_broll(self, job_id: str, clip_id: int) -> dict:
        """KI sucht Stellen für B-Roll-Einblendungen. Bestehende aktive Einblendungen bleiben, alte Vorschläge
        werden ersetzt."""
        from . import broll
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        tr = json.loads((d / "transcript.json").read_text(encoding="utf-8"))
        clip = next((c for c in self._clips(d) if c["id"] == clip_id), None)
        if clip is None:
            raise JobError(f"Clip {clip_id} nicht gefunden")
        try:
            new = broll.suggest(clip, all_words(tr), backend=meta.get("backend") or "claude", model=meta.get("llm_model"))
        except Exception as exc:
            raise JobError(f"KI-Vorschlag fehlgeschlagen: {exc}")
        keep = [b for b in (clip.get("broll") or []) if b.get("status") == "aktiv"]
        self._log(job_id, f"B-Roll-Vorschläge für #{clip_id}: {len(new)}")
        return self.update_clip(job_id, clip_id, {"broll": keep + new})

    @_nebenbei("Sucht Ähms")
    def find_fillers(self, job_id: str, clip_id: int) -> dict:
        """Clip auf Ähms, Füllwörter und Doppler abhören. Ähms und Neuansätze werden gleich geschnitten; frühere Entscheidungen bleiben."""
        from . import fuellwoerter
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        clip = self._clip(d, clip_id)
        tr = d / "transcript.json"
        if not tr.exists():
            raise JobError("Noch kein Transkript.")
        try:
            res = fuellwoerter.find(Path(meta["video"]), all_words(json.loads(tr.read_text(encoding="utf-8"))), float(clip["start"]), float(clip["end"]),
                                    track=meta.get("render_track") if meta.get("render_track") is not None else meta.get("analysis_track"))
        except Exception as exc:
            raise JobError(f"Abhören fehlgeschlagen: {exc}")
        for i in res["items"]:
            for old in ((clip.get("fueller") or {}).get("items") or []):
                if old["art"] == i["art"] and min(old["end"], i["end"]) - max(old["start"], i["start"]) > 0.5 * (i["end"] - i["start"]):
                    i["aktiv"] = old["aktiv"]
        self._log(job_id, f"Füllwörter in #{clip_id}: {len(res['items'])} gefunden")
        return self.update_clip(job_id, clip_id, {"fueller": res})

    @_nebenbei("KI schneidet")
    def suggest_cut(self, job_id: str, clip_id: int, only_overlays: bool = False, melden=None) -> dict:
        """KI-Feinschnitt: Satzteile streichen, dann Einblendungen und Zooms im Takt (feinschnitt.py). Ersetzt frühere Vorschläge.
        only_overlays: Schnitte bleiben, wie sie sind. melden(teil): Aufruf aus _run_auto, meldet dort „kuerzen“ und „zooms“."""
        from . import bildplatz, feinschnitt, fuellwoerter, look, preview, render
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        clip = self._clip(d, clip_id)
        if self.current == job_id and not melden:  # sonst ist es der Job selbst
            raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
        if clip.get("fueller") is None and not only_overlays and not melden:   # im Auto-Modus schon erledigt
            try:
                self.find_fillers(job_id, clip_id)   # Ähms und doppelt Gesprochenes, das im Transkript meist fehlt
                clip = self._clip(d, clip_id)
            except JobError as exc:
                self._log(job_id, f"Feinschnitt #{clip_id}: {exc} Weiter ohne diesen Schritt.")
        try:
            eff = look.effective(d, meta, clip)
            words, llm_cfg = all_words(json.loads((d / "transcript.json").read_text(encoding="utf-8"))), {"backend": meta.get("backend") or "abo", "model": meta.get("llm_model")}
            old = clip.get("feinschnitt")
            if melden:
                melden("kuerzen")
            res = (old or feinschnitt.clean({"start": clip["start"], "end": clip["end"]})) if only_overlays else feinschnitt.suggest(Path(meta["video"]), clip, fuellwoerter.words_for(clip, words), **llm_cfg,
                                      track=meta.get("render_track") if meta.get("render_track") is not None else meta.get("analysis_track"),
                                      log=lambda m: self._log(job_id, m))
            if melden:
                melden("zooms")
            places = None
            if not only_overlays:   # gleichzeitig mit den Zooms, kostet so kaum Zeit
                pool = abbruch.Pool(1)
                places = pool.submit(self._image_places, job_id, d, meta, {**clip, "feinschnitt": res}, words, llm_cfg)
                pool.shutdown(wait=False)
            new = feinschnitt.overlays(Path(meta["video"]), {**clip, "feinschnitt": res}, words, lambda c: preview.build(d, meta, c, words), **llm_cfg,
                                       facecam=bool(render.zoom_areas(eff["layout"], eff["mask"])), log=lambda m: self._log(job_id, m))
        except Exception as exc:
            raise JobError(f"KI-Feinschnitt fehlgeschlagen: {exc}")
        now = self._clip(d, clip_id)
        if (now["start"], now["end"]) != (clip["start"], clip["end"]):
            raise JobError("Der Ausschnitt wurde inzwischen geändert. Bitte noch einmal starten.")
        if only_overlays and now.get("feinschnitt"):  # inzwischen geänderte Schnitte behalten
            res = now["feinschnitt"]
        own = [i for i in (now.get("feinschnitt") or {}).get("items") or [] if i["art"] != "schnitt" and i["grund"] == feinschnitt.EIGEN]  # von Hand gesetzt: bleibt
        res = feinschnitt.clean({**res, "items": [i for i in res["items"] if i["art"] == "schnitt"] + new + own})
        found = places.result() if places else None
        return self.update_clip(job_id, clip_id, {"feinschnitt": res, **({} if found is None else {"broll": bildplatz.merge(self._clip(d, clip_id).get("broll"), found)})})

    def _image_places(self, job_id: str, d: Path, meta: dict, clip: dict, words: list[dict], llm_cfg: dict) -> list[dict] | None:
        """Platzhalter für Bilder; None, wenn die KI ausfällt (dann bleibt alles, wie es ist)."""
        from . import bildplatz, preview
        try:
            return bildplatz.suggest(clip, words, preview.build(d, meta, clip, words), **llm_cfg, log=lambda m: self._log(job_id, m))
        except Exception as exc:
            self._log(job_id, f"Bildplätze übersprungen: {exc}")
            return None

    @_nebenbei("KI setzt Bildplätze")
    def suggest_images(self, job_id: str, clip_id: int) -> dict:
        """KI: Platzhalter für Bilder setzen. Leere werden ersetzt, gefüllte bleiben."""
        from . import bildplatz
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta, clip = self._read_meta(d), self._clip(d, clip_id)
        words = all_words(json.loads((d / "transcript.json").read_text(encoding="utf-8")))
        found = self._image_places(job_id, d, meta, clip, words, {"backend": meta.get("backend") or "abo", "model": meta.get("llm_model")})
        if found is None:
            raise JobError("KI-Vorschlag fehlgeschlagen, Näheres steht im Live-Log.")
        return self.update_clip(job_id, clip_id, {"broll": bildplatz.merge(self._clip(d, clip_id).get("broll"), found)})

    @_nebenbei("KI prüft den Short")
    def check_short(self, job_id: str, clip_id: int) -> dict:
        """KI sieht sich den fertig gerenderten Short an; Ergebnis steht in clip["kontrolle"]."""
        from . import feinschnitt, look
        d = self.job_dir(job_id)
        meta, clip = self._read_meta(d), self._clip(d, clip_id)
        if not clip.get("datei") or not (d / clip["datei"]).exists():
            raise JobError("Der Clip ist noch nicht gerendert.")
        mask = look.effective(d, meta, clip)["mask"]
        try:
            found = feinschnitt.check(d / clip["datei"], clip, (mask or {}).get("name") or meta.get("layout", ""))
        except Exception as exc:
            raise JobError(f"Kontrolle fehlgeschlagen: {exc}")
        with self.lock:
            clips = self._clips(d)
            new = next((c for c in clips if c["id"] == clip_id), None)
            if new is None or new.get("rendered_at") != clip.get("rendered_at"):
                raise JobError("Der Clip wurde inzwischen neu gerendert.")
            new["kontrolle"] = {"rendered_at": clip.get("rendered_at"), "punkte": found}
            pipeline.save_clips(d, clips)
        self._log(job_id, f"Endkontrolle #{clip_id}: " + ("alles in Ordnung" if not found else "; ".join(f"{p['zeit']} s {p['problem']}" for p in found)))
        return new

    def suggest_texts(self, job_id: str, clip_id: int) -> dict:
        """KI-Ideen für Caption und Titel; bleiben am Clip gespeichert, bis neue geholt werden."""
        from . import caption
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        clip = self._clip(d, clip_id)
        tr = json.loads((d / "transcript.json").read_text(encoding="utf-8"))
        try:
            ideas = caption.suggest(clip, all_words(tr), meta.get("backend") or "claude", meta.get("llm_model"),
                                    styles.resolve(meta.get("style_id")))
        except Exception as exc:
            raise JobError(f"KI-Vorschlag fehlgeschlagen: {exc}")
        with self.lock:
            clips = self._clips(d)
            for c in clips:
                if c["id"] == clip_id:
                    c["text_ideen"] = ideas
            pipeline.save_clips(d, clips)
        self._log(job_id, f"Caption-/Titel-Ideen für #{clip_id}: {len(ideas['captions'])}/{len(ideas['titel'])}")
        return ideas

    def suggest_tags(self, job_id: str, clip_id: int, new: bool = False) -> dict:
        """KI: Tag-Feld für YouTube bis zur Grenze füllen. Vorhandene Tags bleiben, new=True ersetzt sie."""
        from . import accounts, tags
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        clip = self._clip(d, clip_id)
        tr = json.loads((d / "transcript.json").read_text(encoding="utf-8"))
        text = " ".join(w["word"].strip() for w in all_words(tr) if clip["start"] - 0.05 <= w["start"] <= clip["end"] + 0.05)
        try:
            found = tags.fill(clip, meta.get("name") or "", text, accounts.load_settings(), meta.get("backend") or "claude", meta.get("llm_model"), keep=not new)
        except Exception as exc:
            raise JobError(f"KI-Vorschlag fehlgeschlagen: {exc}")
        self.update_clip(job_id, clip_id, {"tags": found})
        self._log(job_id, f"YouTube-Tags für #{clip_id}: {len(found)}")
        return {"tags": found}

    # ------------------------------------------------------------------ Untertitel-Korrekturen

    def _clip(self, d: Path, clip_id: int) -> dict:
        clip = next((c for c in self._clips(d) if c["id"] == clip_id), None)
        if clip is None:
            raise JobError(f"Clip {clip_id} nicht gefunden")
        if not (d / "transcript.json").exists():
            raise JobError("Noch kein Transkript.")
        return clip

    def _touch_clip(self, job_id: str, clip: dict) -> None:
        """Texte haben sich geändert → schon gerenderter Clip ist veraltet."""
        if clip.get("datei"):
            with self.lock:
                d = self.job_dir(job_id)
                clips = self._clips(d)
                for c in clips:
                    if c["id"] == clip["id"]:
                        c["veraendert"] = True
                pipeline.save_clips(d, clips)

    def corrections(self, job_id: str, clip_id: int) -> dict:
        from . import korrektur
        d = self.job_dir(job_id)
        return korrektur.for_clip(d, self._clip(d, clip_id))

    @_nebenbei("KI prüft Untertitel")
    def check_corrections(self, job_id: str, clip_id: int) -> dict:
        from . import korrektur
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        clip = self._clip(d, clip_id)
        if self.current == job_id:
            raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
        try:
            new = korrektur.check_clips(d, [clip], backend=meta.get("backend") or "claude", model=meta.get("llm_model"),
                                        force=True, log=lambda m: self._log(job_id, m))
        except Exception as exc:
            raise JobError(f"KI-Prüfung fehlgeschlagen: {exc}")
        if new:
            self._touch_clip(job_id, clip)
        return korrektur.for_clip(d, clip)

    def add_correction(self, job_id: str, clip_id: int, falsch: str, richtig: str,
                       stelle: float | None = None) -> dict:
        from . import korrektur
        d = self.job_dir(job_id)
        clip = self._clip(d, clip_id)
        try:
            korrektur.add(d, falsch, richtig, bereich=(clip["start"], clip["end"]), stelle=stelle)
        except ValueError as exc:
            raise JobError(str(exc))
        self._log(job_id, f"Korrektur von Hand: {falsch} → {richtig or '(entfernt)'}")
        self._touch_clip(job_id, clip)
        return korrektur.for_clip(d, clip)

    def remove_correction(self, job_id: str, clip_id: int, item_id: str) -> dict:
        from . import korrektur
        d = self.job_dir(job_id)
        clip = self._clip(d, clip_id)
        korrektur.remove(d, item_id)
        self._touch_clip(job_id, clip)
        return korrektur.for_clip(d, clip)

    def clip_words(self, job_id: str, clip_id: int) -> list[dict]:
        """Wörter eines Clips mit Zeiten (für die Wahl der Textstelle einer Einblendung)."""
        from .transcribe import all_words
        d = self.job_dir(job_id)
        clip = next((c for c in self._clips(d) if c["id"] == clip_id), None)
        if clip is None:
            raise JobError(f"Clip {clip_id} nicht gefunden")
        tr = d / "transcript.json"
        if not tr.exists():
            raise JobError("Noch kein Transkript.")
        return [{"word": w["word"].strip(), "start": round(w["start"], 2), "end": round(w["end"], 2),
                 "korrigiert": bool(w.get("korrigiert"))}
                for w in all_words(json.loads(tr.read_text(encoding="utf-8")))
                if clip["start"] - 0.05 <= w["start"] <= clip["end"] + 0.05]

    def sentences(self, job_id: str, start: float, end: float) -> list[dict]:
        """Sätze aus dem Transkript (für die eigene Hook-Auswahl)."""
        d = self.job_dir(job_id)
        tr = d / "transcript.json"
        if not tr.exists():
            raise JobError("Noch kein Transkript.")
        segs = json.loads(tr.read_text(encoding="utf-8"))["segments"]
        return [{"start": round(s["start"], 2), "end": round(s["end"], 2), "text": s["text"].strip()}
                for s in segs if s["end"] > start and s["start"] < end and s["text"].strip()]

    # ------------------------------------------------------------------ Clip-Studio: Look und Vorschau

    def _ensure_mask(self, d: Path, meta: dict, log=print) -> dict:
        """Jobs ohne Maske bekommen das Startformat (Facecam oben, Spiel unten; ohne Facecam ganzes Bild)."""
        from . import look
        kind = "auto" if meta.get("layout") in ("gaming", "mask", None) else ("center" if meta.get("layout") in ("face", "center") else "fit")
        mask = look.preset_mask(kind, Path(meta["video"]), look.first_clip_time(d))
        stored = look.store_mask(d, mask, "mask")
        log(f"Startformat: {mask['name']}")
        return self._set(d.name, mask=stored, layout="mask")

    def preview(self, job_id: str, clip_id: int) -> dict:
        from . import preview
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        if meta.get("status") in RUNNING and not (d / "clips.json").exists():
            raise JobError("Die KI sucht noch die besten Stellen – bitte kurz warten.")
        if not meta.get("mask"):
            meta = self._ensure_mask(d, meta, log=lambda m: self._log(job_id, m))
        clip = self._clip(d, clip_id)
        tr = d / "transcript.json"
        if not tr.exists():
            raise JobError("Noch kein Transkript.")
        words = pipeline.mark_loud_words(all_words(json.loads(tr.read_text(encoding="utf-8"))), d / "audio.json")
        return preview.build(d, meta, clip, words)

    def waveform(self, job_id: str, clip_id: int, von: float | None = None, bis: float | None = None) -> dict:
        """Tonspur rund um den Clip samt gesprochenen Wörtern (auch den herausgeschnittenen) für die Schnitt-Lupe."""
        from . import handschnitt
        from .transcribe import all_words
        d = self.job_dir(job_id)
        meta, clip = self._read_meta(d), self._clip(d, clip_id)
        a, b = (float(clip["start"]), float(clip["end"])) if von is None or bis is None else (von, min(bis, von + 120))
        a, b = max(0.0, a - 4), b + 4
        words = all_words(json.loads((d / "transcript.json").read_text(encoding="utf-8")))
        return {**handschnitt.wave(meta["video"], a, b, meta.get("render_track")),
                "words": [[round(w["start"], 3), round(w["end"], 3), w["word"].strip()] for w in words if w["end"] > a and w["start"] < b]}

    def set_look(self, job_id: str, patch: dict, clip_id: int | None = None) -> dict:
        """Look fürs ganze Video (clip_id=None) oder nur für einen Clip ändern. Gerenderte Clips → „geändert“."""
        from . import look
        part = look.clean_patch(patch)
        with self.lock:
            d = self.job_dir(job_id)
            meta = self._read_meta(d)
            clips = self._clips(d)
            if clip_id is None:
                self._set(job_id, look=look.merge(meta.get("look"), part))
                hit = clips
            else:
                c = next((c for c in clips if c["id"] == clip_id), None)
                if c is None:
                    raise JobError(f"Clip {clip_id} nicht gefunden")
                keep_mask = (c.get("look") or {}).get("mask")
                c["look"] = look.merge({k: v for k, v in (c.get("look") or {}).items() if k != "mask"}, part)
                if keep_mask:
                    c["look"]["mask"] = keep_mask
                if not c["look"]:
                    c.pop("look")
                hit = [c]
            for c in hit:
                if c.get("datei"):
                    c["veraendert"] = True
            pipeline.save_clips(d, clips)
        return {"ok": True}

    def set_mask(self, job_id: str, mask_id: str | None = None, preset: str | None = None,
                 clip_id: int | None = None, reset: bool = False) -> dict:
        """Maske fürs Video oder nur für einen Clip wählen (Kopie samt Bildern in den Jobordner)."""
        from . import look, masks
        with self.lock:
            d = self.job_dir(job_id)
            meta = self._read_meta(d)
            clips = self._clips(d)
            folder = "mask" if clip_id is None else f"mask-c{clip_id}"
            stored = None
            if not reset:
                shutil.rmtree(d / folder, ignore_errors=True)
                try:
                    if mask_id:
                        stored = masks.snapshot(mask_id, d / folder)
                    elif preset in look.PRESETS:
                        stored = look.store_mask(d, look.preset_mask(preset, Path(meta["video"]), look.first_clip_time(d)), folder)
                    else:
                        raise JobError("Bitte eine Maske oder ein Startformat wählen.")
                except masks.MaskError as exc:
                    raise JobError(str(exc))
            if clip_id is None:
                self._set(job_id, mask=stored, layout="mask")
                hit = [c for c in clips if not (c.get("look") or {}).get("mask")]
            else:
                c = next((c for c in clips if c["id"] == clip_id), None)
                if c is None:
                    raise JobError(f"Clip {clip_id} nicht gefunden")
                lk = dict(c.get("look") or {})
                if stored:
                    lk["mask"] = stored
                else:
                    lk.pop("mask", None)
                    shutil.rmtree(d / folder, ignore_errors=True)
                if lk:
                    c["look"] = lk
                else:
                    c.pop("look", None)
                hit = [c]
            for c in hit:
                if c.get("datei"):
                    c["veraendert"] = True
            pipeline.save_clips(d, clips)
        return {"ok": True}

    def _clip_and_mask(self, meta: dict, clips: list[dict], clip_id: int) -> tuple[dict, dict | None, dict]:
        """(Clip, seine eigene Maske oder None, die Maske, die für ihn gilt)"""
        clip = next((c for c in clips if c["id"] == clip_id), None)
        if clip is None:
            raise JobError(f"Clip {clip_id} nicht gefunden")
        own = (clip.get("look") or {}).get("mask")
        if not (own or meta.get("mask")):
            raise JobError("Dieses Video hat noch keine Maske.")
        return clip, own, own or meta["mask"]

    def save_mask(self, job_id: str, clip_id: int, data: dict, scope: str = "video") -> dict:
        """Layout aus dem Clip-Studio speichern (die Kopie im Job; die Vorlage bleibt, wie sie ist).
        scope „clip“: nur dieser Clip (bekommt dafür eine eigene Kopie), „video“: alle Clips ohne eigene Maske –
        dieser Clip verliert dann seine Abweichung."""
        from . import masks
        with self.lock:
            d = self.job_dir(job_id)
            meta = self._read_meta(d)
            clips = self._clips(d)
            clip, _, cur = self._clip_and_mask(meta, clips, clip_id)
            try:
                mask = masks.clean({k: data[k] for k in ("background", "layers") if k in data}, cur)
            except (masks.MaskError, TypeError, ValueError, AttributeError) as exc:
                raise JobError(str(exc))
            folder = f"mask-c{clip_id}" if scope == "clip" else "mask"
            masks.copy_assets(mask, d / (cur.get("dir") or "mask"), d / folder)
            mask = {**mask, "angepasst": True, "dir": folder}
            (d / folder / "mask.json").write_text(
                json.dumps({k: v for k, v in mask.items() if k != "dir"}, ensure_ascii=False, indent=2), encoding="utf-8")
            if scope == "clip":
                clip["look"] = {**(clip.get("look") or {}), "mask": mask}
                hit = [clip]
            else:
                self._set(job_id, mask=mask)
                lk = {k: v for k, v in (clip.get("look") or {}).items() if k != "mask"}
                if lk:
                    clip["look"] = lk
                else:
                    clip.pop("look", None)
                hit = [c for c in clips if not (c.get("look") or {}).get("mask")]
            for c in hit:
                if c.get("datei"):
                    c["veraendert"] = True
            pipeline.save_clips(d, clips)
        return {"ok": True}

    def save_mask_asset(self, job_id: str, clip_id: int, filename: str, data: bytes) -> str:
        """Bild/Logo fürs Layout hochladen – landet bei der Kopie, die gerade für den Clip gilt."""
        from . import masks
        with self.lock:
            d = self.job_dir(job_id)
            _, _, cur = self._clip_and_mask(self._read_meta(d), self._clips(d), clip_id)
            target = d / (cur.get("dir") or "mask")
            target.mkdir(exist_ok=True)
            try:
                return masks.store_asset(target, filename, data)
            except masks.MaskError as exc:
                raise JobError(str(exc))

    def mask_to_template(self, job_id: str, clip_id: int, name: str | None, update: bool,
                         t: float = 0.0, sub_y: float | None = None) -> dict:
        """Layout dieses Clips als Vorlage unter „Masken“ speichern (neu oder die bisherige überschreiben)."""
        from . import masks
        with self.lock:
            d = self.job_dir(job_id)
            meta = self._read_meta(d)
            clips = self._clips(d)
            clip, own, cur = self._clip_and_mask(meta, clips, clip_id)
            src = {**(cur.get("source") or {}), "path": meta["video"], "t": t}
            full = {**cur, "source": src, "subtitles": {"y": sub_y} if sub_y is not None else cur.get("subtitles")}
            try:
                tpl = masks.from_job(full, d / (cur.get("dir") or "mask"), name, cur.get("id") if update else None)
            except masks.MaskError as exc:
                raise JobError(str(exc))
            linked = {**cur, **{k: tpl[k] for k in ("id", "name", "art", "notiz", "created", "updated")}, "angepasst": False}
            if own:
                clip["look"] = {**clip["look"], "mask": linked}
                pipeline.save_clips(d, clips)
                # „Nur dieser Clip“: die anderen Clips übernehmen die neue Vorlage nicht von selbst, sondern fragen nach
                if (meta.get("mask") or {}).get("id") == tpl["id"]:
                    self._set(job_id, mask={**meta["mask"], "angepasst": True})
            else:
                self._set(job_id, mask=linked)
        return tpl

    def restart(self, job_id: str) -> None:
        with self.lock:
            meta = self._read_meta(self.job_dir(job_id))
            if meta["status"] in RUNNING:
                raise JobError("Der Job arbeitet schon.")
            kind, arg = meta.get("offen") or ("process", None)
            self._set(job_id, status="wartet", stage="In der Warteschlange", error=None, progress=0.0, offen=None)
        self._enqueue(job_id, kind, arg)

    def resuggest(self, job_id: str) -> None:
        d = self.job_dir(job_id)
        clips = self._clips(d)
        if self._read_meta(d)["status"] in RUNNING:
            raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
        if any(c.get("status") == "freigegeben" for c in clips):
            raise JobError("Es gibt freigegebene Clips. Bitte erst deren Freigabe zurücknehmen.")
        shutil.rmtree(d / "clips", ignore_errors=True)
        (d / "clips.json").unlink(missing_ok=True)
        (d / "reserve.json").unlink(missing_ok=True)
        self._set(job_id, offen=None)   # von vorn, nicht da weiter, wo abgebrochen wurde
        self.restart(job_id)

    def take_reserve(self, job_id: str, min_score: int) -> dict:
        """Wertungsgrenze nachträglich senken: schon gefundene Stellen dazunehmen, ohne die KI neu zu fragen."""
        with self.lock:
            d = self.job_dir(job_id)
            if self._read_meta(d).get("status") in RUNNING:
                raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
            clips, rest = self._clips(d), pipeline.load_reserve(d)
            new = [c for c in rest if c["score"] >= min_score]
            if not new:
                raise JobError(f"Es gibt keine weiteren Stellen ab Wertung {min_score}.")
            top = max((c["id"] for c in clips), default=0)
            pipeline.save_clips(d, clips + [{**c, "id": top + i} for i, c in enumerate(new, 1)])
            pipeline.save_reserve(d, [c for c in rest if c["score"] < min_score])
        self._set(job_id, min_score=int(min_score), stage="Vorschläge bereit – im Clip-Studio bearbeiten")
        self._log(job_id, f"Wertungsgrenze auf {min_score} gesenkt, Clips dazugenommen: {len(new)}")
        meta = self._read_meta(d)
        if meta.get("automatik") and meta.get("freigabe", True):
            self._set(job_id, auswahl=True, stage=AUSWAHL)
        elif meta.get("automatik"):   # ohne Rückfrage auch diese Clips gleich fertig machen
            self.automate(job_id, [top + i for i in range(1, len(new) + 1)])
        return self.get_job(job_id, log_lines=0)

    def render(self, job_id: str, clip_ids: list[int] | None = None) -> None:
        self.job_dir(job_id)
        self._set(job_id, status="wartet", stage="Rendern in der Warteschlange", error=None, progress=0.0)
        self._enqueue(job_id, "render", clip_ids)

    def automate(self, job_id: str, clip_ids: list[int] | None = None) -> None:
        """Vorhandene Clips ohne weiteres Zutun fertig machen (_run_auto)."""
        with self.lock:
            if self._read_meta(self.job_dir(job_id)).get("status") in RUNNING:
                raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
            self._set(job_id, status="wartet", stage="In der Warteschlange", error=None, progress=0.0)
        self._enqueue(job_id, "auto", clip_ids)

    def choose(self, job_id: str, clip_ids: list[int]) -> None:
        """Auswahl vor dem Schneiden: Die gewählten Stellen macht der Auto-Modus fertig, die übrigen gelten als verworfen (lässt sich zurücknehmen)."""
        with self.lock:
            d = self.job_dir(job_id)
            if self._read_meta(d).get("status") in RUNNING:
                raise JobError("Der Job arbeitet gerade. Bitte warten, bis er fertig ist.")
            clips = self._clips(d)
            offen = [c for c in clips if c.get("status") == "vorgeschlagen" and not c.get("datei")]
            wahl = [c["id"] for c in offen if c["id"] in clip_ids]
            if clip_ids and not wahl:
                raise JobError("Diese Stellen stehen nicht mehr zur Auswahl.")
            for c in offen:
                if c["id"] not in wahl:
                    c["status"] = "verworfen"
            pipeline.save_clips(d, clips)
            self._set(job_id, auswahl=False, stage="Auswahl erledigt")
            self._log(job_id, f"Zum Schneiden freigegeben: {len(wahl)} von {len(offen)}")
            if wahl:
                self.automate(job_id, wahl)

    def update_clip(self, job_id: str, clip_id: int, patch: dict) -> dict:
        with self.lock:
            d = self.job_dir(job_id)
            clips = self._clips(d)
            clip = next((c for c in clips if c["id"] == clip_id), None)
            if clip is None:
                raise JobError(f"Clip {clip_id} nicht gefunden")
            unknown = set(patch) - EDITABLE_CLIP_FIELDS
            if unknown:
                raise JobError(f"Nicht änderbar: {', '.join(sorted(unknown))}")
            if "status" in patch and patch["status"] not in CLIP_STATES:
                raise JobError(f"Unbekannter Status '{patch['status']}'")
            if "hashtags" in patch and isinstance(patch["hashtags"], str):
                patch["hashtags"] = [h if h.startswith("#") else f"#{h}" for h in patch["hashtags"].split() if h.strip("#")]
            for key in ("start", "end"):
                if key in patch:
                    patch[key] = round(float(patch[key]), 2)
                    if patch[key] != clip.get(key):
                        clip["veraendert"] = True
            if "tags" in patch:
                clip["tags_fertig"] = True   # von Hand oder eigens gesucht: der Auto-Modus lässt sie stehen
            if isinstance(patch.get("tags"), str):
                patch["tags"] = [t for t in (x.strip().lstrip("#") for x in patch["tags"].split(",")) if t]
            if "untertitel" in patch:
                from . import untertitel
                try:
                    patch["untertitel"] = untertitel.clean(patch["untertitel"])
                except (KeyError, TypeError, ValueError):
                    raise JobError("Ungültige Untertitelzeile")
                if patch["untertitel"] != (clip.get("untertitel") or []):
                    clip["veraendert"] = True
            if "hook_text" in patch:
                from . import caption
                patch["hook_text"] = caption.clean_text(patch["hook_text"])
            if "title" in patch and not str(patch["title"] or "").strip():
                raise JobError("Der Titel darf nicht leer sein.")
            if isinstance(patch.get("emphasis"), str):
                patch["emphasis"] = [e.strip() for e in patch["emphasis"].split(",") if e.strip()]
            if "teaser" in patch:
                from . import handschnitt
                try:
                    patch["teaser"] = handschnitt.clean_teaser(patch["teaser"])
                except (KeyError, TypeError, ValueError) as exc:
                    raise JobError(str(exc) if isinstance(exc, ValueError) else "Ungültiger Einstieg")
            for key in ("hook_text", "emphasis", "teaser", "teaser_aus"):
                if key in patch and patch[key] != clip.get(key):
                    clip["veraendert"] = True  # sichtbare Änderung → neu rendern (Titel, Status usw. nicht)
            if "broll" in patch:
                from . import broll
                patch["broll"] = broll.clean(patch["broll"])
                shown = lambda items: [b for b in items or [] if b.get("status") == "aktiv" and b.get("file")]  # noqa: E731 – Vorschläge und leere Platzhalter sieht man im Short nicht
                if shown(patch["broll"]) != shown(broll.clean(clip.get("broll") or [])):
                    clip["veraendert"] = True
            if "fueller" in patch:
                from . import fuellwoerter
                patch["fueller"] = fuellwoerter.clean(patch["fueller"])
                if fuellwoerter.cuts({**clip, **patch}) != fuellwoerter.cuts(clip):
                    clip["veraendert"] = True
            if "feinschnitt" in patch:
                from . import feinschnitt
                patch["feinschnitt"] = feinschnitt.clean(patch["feinschnitt"])
                if feinschnitt.signature({**clip, **patch}) != feinschnitt.signature(clip):
                    clip["veraendert"] = True
            if "handschnitt" not in patch and clip.get("handschnitt"):
                from . import handschnitt
                new = [i for k in ("feinschnitt", "fueller") if patch.get(k) for i in handschnitt.switched_on(clip.get(k), patch[k])]
                if new:
                    patch["handschnitt"] = handschnitt.release(clip["handschnitt"], new)
            if "handschnitt" in patch:
                from . import handschnitt
                patch["handschnitt"] = handschnitt.clean(patch["handschnitt"])
                if patch["handschnitt"] != clip.get("handschnitt"):
                    clip["veraendert"] = True
            if patch.get("start", clip["start"]) >= patch.get("end", clip["end"]):
                raise JobError("Start muss vor dem Ende liegen")
            clip.update(patch)
            pipeline.save_clips(d, clips)
            if clip.get("datei") and (d / clip["datei"]).exists():
                pipeline.export_metadata(clip, d / clip["datei"])  # Texte für den Export aktuell halten
            return clip

    def refresh_exports(self) -> None:
        """Export-Texte neben den gerenderten Clips erneuern (nach Änderung der Kanäle in der Beschreibung)."""
        with self.lock:
            for f in self.root.glob("*/clips.json"):
                try:
                    for clip in self._clips(f.parent):
                        if clip.get("datei") and (f.parent / clip["datei"]).exists():
                            pipeline.export_metadata(clip, f.parent / clip["datei"])
                except (OSError, ValueError, KeyError, JobError) as exc:
                    print(f"Export-Texte in {f.parent.name} nicht erneuert: {exc}")

    def delete(self, job_id: str) -> None:
        if self.current == job_id:
            raise JobError("Der Job läuft gerade und kann nicht gelöscht werden.")
        d = self.job_dir(job_id)
        shutil.rmtree(d)

    # ------------------------------------------------------------------ Worker

    def _worker(self) -> None:
        while True:
            _, _, job_id, kind, arg = self.tasks.get()
            self.signal = abbruch.Signal()
            abbruch.beginnen(self.signal)
            self.current = job_id
            try:
                auto = kind == "auto" or (kind == "process" and self._read_meta(self.job_dir(job_id)).get("automatik"))
                self._set(job_id, offen=None, lauf={"seit": time.time(), "schritte": (["hoeren", "finden"] if kind == "process" else []) + (["schneiden"] if auto else []) + (["rendern"] if kind != "process" or auto else [])})
                if kind == "process":
                    self._run_process(job_id)
                elif kind == "render":
                    self._run_render(job_id, arg)
                elif kind == "auto":
                    self._run_auto(job_id, arg)
            except abbruch.Abgebrochen:
                self._stopped(job_id, kind, arg)
            except JobError as exc:
                self._fail(job_id, str(exc))
            except Exception as exc:  # alles andere landet sichtbar im Job
                self._fail(job_id, f"{type(exc).__name__}: {exc}", traceback.format_exc())
            finally:
                self.current = None
                self.tasks.task_done()

    def _stopped(self, job_id: str, kind: str, arg) -> None:
        """Abbruch festhalten. „Fortsetzen“ (restart) nimmt denselben Auftrag wieder auf; nach reinem Rendern gibt es nichts fortzusetzen."""
        try:
            self._log(job_id, "Abgebrochen")
            if kind == "render":
                self._set(job_id, status="fertig", stage="Rendern abgebrochen", progress=1.0)
            else:
                self._set(job_id, status="unterbrochen", stage="Abgebrochen", error=None, offen=[kind, arg])
        except JobError:
            pass

    def cancel(self, job_ids: list[str] | None = None) -> dict:
        """Aufträge aus der Warteschlange nehmen und den laufenden stoppen. None = alles."""
        want = None if job_ids is None else set(job_ids)
        with self.tasks.mutex:
            out = [t for t in self.tasks.queue if want is None or t[2] in want]
            self.tasks.queue[:] = [t for t in self.tasks.queue if t not in out]
            heapq.heapify(self.tasks.queue)
        for _, _, job_id, kind, arg in sorted(out, key=lambda t: t[:2]):
            self._stopped(job_id, kind, arg)
        gone = {t[2] for t in out}
        if want is not None and want - gone and self.current not in want:
            time.sleep(0.1)   # gerade aus der Warteschlange geholt, aber noch nicht begonnen
        signal, now = self.signal, self.current
        stopping = now is not None and (want is None or now in want)
        if stopping:
            with self.lock:
                try:
                    if self._read_meta(self.job_dir(now))["status"] in RUNNING:
                        self._set(now, stage="Wird abgebrochen")
                except JobError:
                    pass
            signal.setzen()
        return {"entfernt": len(gone), "gestoppt": bool(stopping)}

    def _fail(self, job_id: str, msg: str, tb: str | None = None) -> None:
        try:
            self._log(job_id, f"FEHLER: {msg}")
            if tb:
                self._log(job_id, tb)
            self._set(job_id, status="fehler", stage="Fehlgeschlagen", error=msg)
        except JobError:
            pass  # Job wurde inzwischen gelöscht

    def _teil(self, job_id: str, name: str | None, gesamt: int = 1) -> None:
        """Teilschritt für die Anzeige beginnen (web: JobHero.jsx, TEILE); der vorige ist damit fertig. gesamt: so oft kommt er in diesem Lauf vor (je Clip einmal)."""
        abbruch.pruefen()
        with self.lock:
            lauf = dict(self._read_meta(self.job_dir(job_id)).get("lauf") or {})
            teile, now = {k: dict(v) for k, v in (lauf.get("teile") or {}).items()}, time.time()
            if lauf.get("teil") in teile:
                t = teile[lauf["teil"]]
                t.update(dauer=round(t["dauer"] + now - lauf["teil_seit"], 1), fertig=t["fertig"] + 1)
            if name:
                teile[name] = {**teile.get(name, {"dauer": 0, "fertig": 0}), "gesamt": gesamt}
            self._set(job_id, lauf={**lauf, "teile": teile, "teil": name, "teil_seit": now})

    def _progress(self, job_id: str, base: float, span: float):
        last = [0.0]

        def cb(frac: float) -> None:
            abbruch.pruefen()
            now = time.monotonic()
            if now - last[0] > 0.7 or frac >= 1.0:
                last[0] = now
                self._set(job_id, progress=round(base + span * frac, 3))
        return cb

    def _reuse_transcript(self, job_id: str, meta: dict) -> None:
        """Gleiches Video schon einmal transkribiert? Dann Transkript übernehmen."""
        target = self.job_dir(job_id) / "transcript.json"
        if target.exists():
            return
        for other in self.list_jobs():
            if other["id"] != job_id and other.get("video") == meta["video"] \
                    and other.get("whisper", config.DEFAULT_WHISPER_MODEL) == meta["whisper"] \
                    and other.get("analysis_track") == meta.get("analysis_track"):
                src = self.root / other["id"] / "transcript.json"
                if src.exists():
                    shutil.copy2(src, target)
                    self._log(job_id, f"Transkript aus Job {other['id']} übernommen")
                    return

    def _run_process(self, job_id: str) -> None:
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        log = lambda m: self._log(job_id, m)  # noqa: E731
        video = Path(meta["video"])
        if not video.is_file():
            raise JobError(f"Quellvideo nicht gefunden: {video}")

        if "auto" in (meta.get("analysis_track"), meta.get("render_track")):
            self._set(job_id, status="transkribiert", stage="Tonspuren werden geprüft", progress=0.0)
            self._teil(job_id, "tonspuren")
            a, r = pipeline.resolve_tracks(video, meta.get("analysis_track", "auto"), meta.get("render_track", "auto"), log=log)
            meta = self._set(job_id, analysis_track=a, render_track=r)
        atrack = meta.get("analysis_track")
        self._reuse_transcript(job_id, meta)
        self._set(job_id, status="transkribiert", stage="Sprache wird in Text umgewandelt", progress=0.0)
        self._teil(job_id, "transkript")
        transcript = transcribe(video, d / "transcript.json", model_name=meta["whisper"], log=log,
                                progress=self._progress(job_id, 0.0, 0.5), track=atrack)

        if (d / "clips.json").exists():
            clips = pipeline.load_clips(d)
            log(f"Clip-Vorschläge vorhanden ({len(clips)})")
        else:
            from . import llm
            ki = llm.NAMES.get(llm.resolve(meta["backend"]), "KI")

            def step(done: int, total: int) -> None:   # letzte Abfrage: Vergleich aller Kandidaten
                text = f"{ki} vergleicht alle Kandidaten" if done >= total - 1 else f"{ki} liest das Transkript, {done} von {total - 1} Abschnitten fertig"
                if done == total - 1:
                    self._teil(job_id, "vergleichen")
                self._set(job_id, stage=text, progress=round(0.65 + 0.3 * done / total, 3))
            self._set(job_id, status="sucht clips", stage="Lacher und laute Stellen werden gesucht", progress=0.5)
            self._teil(job_id, "ton")
            audio = audio_features.load_or_analyze(video, transcript, d / "audio.json", log=log, track=atrack,
                                                       progress=self._progress(job_id, 0.5, 0.15))
            self._set(job_id, stage=f"{ki} sucht die besten Stellen", progress=0.65)
            self._teil(job_id, "lesen")
            clips, rest = highlights.find_highlights(
                transcript, backend=meta["backend"], min_score=meta.get("min_score", config.DEFAULT_MIN_SCORE),
                content_type=self._content(meta)[0],
                model=meta.get("llm_model"), log=log, audio=audio, gaming=self._content(meta)[1],
                style=styles.resolve(meta.get("style_id")), step=step)
            pipeline.save_reserve(d, rest)
            self._set(job_id, auswahl=bool(clips and meta.get("automatik") and meta.get("freigabe", True)))
            pipeline.save_clips(d, clips)

        # Schritt 1 sucht nur die besten Stellen. Alles Weitere (Maske, Untertitel inkl. KI-Prüfung, Schnitt, Extras)
        # passiert im Clip-Studio mit Live-Vorschau; gerendert wird erst dort (decisions/2026-12-19-clip-studio-live).
        if clips:
            self._set(job_id, stage="Layout wird eingerichtet")
            self._teil(job_id, "layout")
            meta = self._start_format(job_id, clips)
        if clips and self._read_meta(d).get("auswahl"):
            self._set(job_id, status="fertig", progress=1.0, stage=AUSWAHL)
            return
        if clips and meta.get("automatik"):
            return self._run_auto(job_id)
        self._set(job_id, status="fertig", progress=1.0,
                  stage="Vorschläge bereit – im Clip-Studio bearbeiten" if clips else "Keine Stelle erreicht die gewünschte Wertung")

    @staticmethod
    def _mask(d: Path, meta: dict) -> dict | None:
        """Masken-Kopie des Jobs mit absolutem Bildordner (gespeichert ist er relativ zum Job)."""
        m = meta.get("mask")
        return {**m, "dir": str(d / (m.get("dir") or "mask"))} if m else None

    @staticmethod
    def _content(meta: dict) -> tuple[str, bool]:
        """(Inhaltstyp für die KI, Gaming ja/nein) – bei Masken aus ihrer Art."""
        from . import masks
        if meta["layout"] == "mask":
            art = (meta.get("mask") or {}).get("art", "sonstiges")
            return masks.ARTEN.get(art, "Video"), art == "gaming"
        return pipeline.CONTENT_TYPES.get(meta["layout"], "Video"), meta["layout"] == "gaming"

    @staticmethod
    def _sub_style(meta: dict) -> dict | None:
        style = styles.resolve(meta.get("style_id"))
        return style.get("subtitles") if style else None

    @staticmethod
    def _cut_style(meta: dict) -> dict:
        """Schnitt/Tempo aus dem Stil des Jobs (Jump-Cut-Stärke, Punch-in-Zooms)."""
        return styles.cut_params(styles.resolve(meta.get("style_id")))

    def _fit_cam(self, job_id: str, at: float) -> dict:
        """Zeigt die Vorlage in diesem Video neben das Gesicht, den Kamera-Ausschnitt der Kopie zurechtrücken. Von Hand eingestellte Layouts bleiben."""
        from . import look
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        if not meta.get("mask") or meta["mask"].get("angepasst"):
            return meta
        self._set(job_id, stage="Layout wird geprüft")
        try:
            fixed = look.fix_cam(meta["mask"], Path(meta["video"]), at)
        except Exception as exc:  # Extra – ohne geht es mit der Vorlage weiter
            self._log(job_id, f"Layout-Prüfung übersprungen: {exc}")
            return meta
        if not fixed:
            return meta
        self._log(job_id, "Das Gesicht lag außerhalb des Kamera-Ausschnitts der Vorlage. Der Ausschnitt ist für dieses Video verschoben.")
        return self._set(job_id, mask={**look.store_mask(d, fixed, meta["mask"].get("dir") or "mask"), "angepasst": True})

    def _start_format(self, job_id: str, clips: list[dict]) -> dict:
        """Layout und Start-Look, falls noch keiner da ist."""
        from . import look
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        if not meta.get("mask"):
            self._set(job_id, stage="Facecam wird gesucht")
            meta = self._ensure_mask(d, meta, log=lambda m: self._log(job_id, m))
        if not meta.get("look"):
            self._fit_cam(job_id, float(clips[0]["start"]))
            meta = self._read_meta(d)
            meta = self._set(job_id, look=look.start_look(d, meta, clips))
        return meta

    def _run_auto(self, job_id: str, clip_ids: list[int] | None = None) -> None:
        """Auto-Modus: Ähms raus, Hook prüfen, KI-Feinschnitt mit Texten und Zooms, rendern, Endkontrolle. Was schon erledigt oder von Hand gemacht ist, bleibt.
        Fällt ein KI-Schritt aus, geht es ohne ihn weiter. Freigeben und hochladen bleibt immer beim User."""
        d = self.job_dir(job_id)
        todo = [c for c in pipeline.load_clips(d) if (not clip_ids or c["id"] in clip_ids) and c.get("status") not in ("verworfen", "freigegeben")
                and (not c.get("datei") or c.get("veraendert") or not (d / c["datei"]).exists())]
        if not todo:
            self._set(job_id, status="fertig", stage="Alle Clips sind schon fertig", progress=1.0)
            return
        self._set(job_id, status="rendert", stage="Layout wird geprüft", progress=0.0)
        self._teil(job_id, "kamera")
        meta = self._start_format(job_id, todo)
        self._fit_cam(job_id, float(todo[0]["start"]))
        if "seconds" not in (meta["look"].get("caption") or {}):   # Look von Hand begonnen, Dauer nie gewählt
            self._set(job_id, look={**meta["look"], "caption": {**(meta["look"].get("caption") or {}), "seconds": 5}})
        for n, c in enumerate(todo):
            def melden(teil: str) -> None:
                label, at = {"aehms": ("Ähms werden herausgeschnitten", 0), "einstieg": ("KI prüft, ob eine Hook davor passt", 0.1), "kuerzen": ("KI kürzt zähe Stellen", 0.15), "zooms": ("KI setzt Zooms und Bildplätze", 0.55)}[teil]
                self._set(job_id, status="rendert", stage=(f"Clip {n + 1} von {len(todo)}: " if len(todo) > 1 else "") + label, progress=round(0.6 * (n + at) / len(todo), 3))
                self._teil(job_id, teil, len(todo))
            tags = None
            if not c.get("tags_fertig"):   # nebenbei, eigene Tags bleiben
                pool = abbruch.Pool(1)
                tags = pool.submit(self._run_tags, job_id, c["id"])
                pool.shutdown(wait=False)
            hook = None
            if not (c.get("feinschnitt") or {}).get("fazit") and "einstieg_ki" not in c and c.get("teaser_aus") is None and not c.get("teaser_manuell"):
                pool = abbruch.Pool(1)   # gleichzeitig mit den Ähms
                hook = pool.submit(self._find_hook, d, meta, c)
                pool.shutdown(wait=False)
            try:
                melden("aehms")
                if c.get("fueller") is None:
                    self.find_fillers(job_id, c["id"])
            except JobError as exc:
                self._log(job_id, f"Auto-Modus #{c['id']}: {exc} Weiter ohne diesen Schritt.")
            melden("einstieg")
            if tags:
                tags.result()
            if hook:   # vor dem Feinschnitt, der streicht dann nichts aus der Hook
                try:
                    res = hook.result()
                    self.update_clip(job_id, c["id"], {"einstieg_ki": {"hook": bool(res["teaser"]), "grund": res["grund"]},
                                                       **({"teaser": res["teaser"], "teaser_aus": False, "teaser_manuell": True} if res["teaser"] else {})})
                    self._log(job_id, f"Hook für #{c['id']}: {'ja' if res['teaser'] else 'nein'}. {res['grund']}")
                except Exception as exc:
                    self._log(job_id, f"Auto-Modus #{c['id']}: Hook-Prüfung fehlgeschlagen: {exc} Weiter ohne diesen Schritt.")
            if (c.get("feinschnitt") or {}).get("fazit"):
                melden("kuerzen")
                melden("zooms")
                continue
            try:
                self.suggest_cut(job_id, c["id"], melden=melden)
            except JobError as exc:
                self._log(job_id, f"Auto-Modus #{c['id']}: {exc} Weiter ohne diesen Schritt.")
        self._run_render(job_id, [c["id"] for c in todo], base=0.6)

    def _run_tags(self, job_id: str, clip_id: int) -> None:
        try:
            self.suggest_tags(job_id, clip_id, new=True)
        except Exception as exc:
            self._log(job_id, f"Auto-Modus #{clip_id}: YouTube-Tags: {exc} Es bleiben die aus der Suche.")

    def _find_hook(self, d: Path, meta: dict, clip: dict) -> dict:
        from . import einstieg
        from .transcribe import all_words
        try:
            audio = json.loads((d / "audio.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            audio = None
        return einstieg.suggest(clip, all_words(json.loads((d / "transcript.json").read_text(encoding="utf-8"))), audio,
                                backend=meta.get("backend") or "abo", model=meta.get("llm_model"))

    def _run_render(self, job_id: str, clip_ids: list[int] | None, base: float = 0.0) -> None:
        from . import look
        d = self.job_dir(job_id)
        meta = self._read_meta(d)
        if not meta.get("mask"):
            meta = self._ensure_mask(d, meta, log=lambda m: self._log(job_id, m))
        with self.lock:
            clips = pipeline.load_clips(d)
        todo = [c for c in clips if (not clip_ids or c["id"] in clip_ids) and c.get("status") != "verworfen"]
        n = len(todo)
        # Untertitel spätestens jetzt von der KI prüfen lassen (nur Clips, die noch nicht geprüft sind)
        if todo:
            from . import korrektur
            data = korrektur.load(d)
            if not all(korrektur._covered(data, c) for c in todo):
                self._set(job_id, status="rendert", stage="KI prüft die Untertitel", progress=base)
                self._teil(job_id, "untertitel")
                try:
                    korrektur.check_clips(d, todo, backend=meta["backend"], model=meta.get("llm_model"),
                                          log=lambda m: self._log(job_id, m))
                except Exception as exc:  # Extra – Rendern läuft auch ohne
                    self._log(job_id, f"Untertitel-Prüfung übersprungen: {exc}")
        transcript = json.loads((d / "transcript.json").read_text(encoding="utf-8"))
        self._set(job_id, status="rendert", stage="Clip wird gerendert" if n == 1 else f"{n} Clips werden gerendert", progress=base)
        self._teil(job_id, "video")
        pipeline.render_clips(d, Path(meta["video"]), clips, transcript, layout=meta["layout"],
                              facecam=meta.get("facecam"), only_ids=set(clip_ids) if clip_ids else None,
                              log=lambda m: self._log(job_id, m), progress=self._progress(job_id, base, 1.0 - base),
                              audio_track=meta.get("render_track"), sub_style=self._sub_style(meta), cut_style=self._cut_style(meta),
                              opts=meta.get("shorts_opts"), mask=self._mask(d, meta),
                              look_for=lambda c: look.effective(d, meta, c))
        # Shorts mit KI-Feinschnitt sieht sich die KI danach an; fällt das aus, ist der Clip trotzdem fertig
        from . import feinschnitt
        ids = {c["id"] for c in todo}
        final = [c for c in pipeline.load_clips(d) if c["id"] in ids and any(feinschnitt.active(c, a) for a in feinschnitt.ARTEN)]
        for c in final:
            self._set(job_id, stage="KI prüft den fertigen Short")
            self._teil(job_id, "kontrolle", len(final))
            try:
                self.check_short(job_id, c["id"])
            except JobError as exc:
                self._log(job_id, f"#{c['id']}: {exc}")
        self._set(job_id, status="fertig", stage="Fertig – Clips prüfen und freigeben", progress=1.0)
