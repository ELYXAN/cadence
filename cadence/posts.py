"""Veröffentlichungen (Posts) und Planer.

Ein Post = ein freigegebener Clip auf einer Plattform zu einem Zeitpunkt. Gespeichert in
data/posts.json. Ein Hintergrund-Thread arbeitet fällige Posts nacheinander ab:

- YouTube: wird sofort nach dem Einplanen hochgeladen, privat mit publishAt. YouTube veröffentlicht
  selbst zum Termin, der PC muss dann nicht laufen.
- TikTok, Instagram, Facebook: Der Post wird zum Termin hochgeladen (TikTok und Instagram kennen keine Planung
  über die API), der PC und Cadence müssen dann laufen. Verpasste Termine werden bis zu `late_limit_hours` nachgeholt,
  danach als „verpasst“ markiert.
"""
from __future__ import annotations

import json
import threading
import time
import traceback
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from . import accounts, config, folge, meta, speicher, texte, tiktok, youtube

POSTS_FILE = config.DATA_DIR / "posts.json"
PLATFORMS = ("youtube", "tiktok", "instagram", "facebook")
META = ("instagram", "facebook")
NAMES = {"youtube": "YouTube", "tiktok": "TikTok", "instagram": "Instagram", "facebook": "Facebook"}

# Status-Werte
PLANNED = "geplant"            # wartet auf Upload
UPLOADING = "lädt hoch"
SCHEDULED_REMOTE = "bei youtube geplant"
SCHEDULED_HAND = "bei tiktok geplant"   # vom Nutzer selbst in TikTok Studio geplant
PROCESSING = "wird verarbeitet"
INBOX = "im tiktok-postfach"
PUBLISHED = "veröffentlicht"
FAILED = "fehler"
MISSED = "verpasst"
CANCELLED = "abgebrochen"
OPEN_STATES = {PLANNED, UPLOADING, FAILED, MISSED}


class PostError(Exception):
    pass


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def parse_when(value: str | None) -> datetime:
    """ISO-Zeit; ohne Zeitzone gilt die lokale Zeit dieses PCs. Leer = jetzt."""
    if not value:
        return now_utc()
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.astimezone()  # lokale Zeitzone
    return dt.astimezone(timezone.utc)


def _future(value: str | None) -> datetime:
    """Gewählter Termin. Vergangene lehnt Cadence ab, sonst ginge der Post unbemerkt sofort raus. Leer = jetzt."""
    when = parse_when(value)
    if value and when < now_utc() - timedelta(minutes=2):
        raise PostError(f"{when.astimezone():%d.%m., %H:%M} Uhr ist schon vorbei. Bitte einen späteren Termin wählen.")
    return when


def _connected(platform: str) -> bool:
    if platform in META:
        return bool(meta.status()[platform]["connected"])
    return bool((youtube if platform == "youtube" else tiktok).status()["connected"])


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


class PostManager:
    def __init__(self, jobs_root: Path = config.JOBS_DIR, start_thread: bool = True):
        self.jobs_root = jobs_root
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.current: str | None = None
        if start_thread:   # ohne Planer (Test-Server) auch keine Uploads „wiederherstellen“
            self._recover()
        if start_thread:
            threading.Thread(target=self._loop, name="cadence-planer", daemon=True).start()

    # ------------------------------------------------------------------ Speicher

    def _load(self) -> list[dict]:
        return accounts.read_json(POSTS_FILE, []) or []

    def _save(self, posts: list[dict]) -> None:
        accounts.write_json(POSTS_FILE, posts)

    def _update(self, post_id: str, **fields) -> dict:
        with self.lock:
            posts = self._load()
            for p in posts:
                if p["id"] == post_id:
                    if fields.get("status") not in (None, p.get("status")):
                        print(f"{NAMES.get(p['platform'], p['platform'])}-Post „{fields.get('title') or p.get('title') or p['clip_id']}“: {fields['status']}"
                              + (f": {fields['error']}" if fields.get("error") else ""))
                    p.update(fields)
                    p["updated"] = iso(now_utc())
                    self._save(posts)
                    return p
        raise PostError(f"Post {post_id} nicht gefunden")

    def _details(self, post_id: str, **fields) -> dict:
        """Einzelne Angaben in details ändern, ohne zwischenzeitliche Änderungen zu überschreiben."""
        with self.lock:
            return self._update(post_id, details={**(self._get(post_id).get("details") or {}), **fields})

    def linked(self, post_id: str, done: bool) -> dict:
        """Ganze Folge in YouTube Studio verknüpft (oder doch noch nicht)."""
        episode = (self._get(post_id).get("details") or {}).get("folge")
        if not episode:
            raise PostError("Zu diesem Post gehört keine ganze Folge.")
        return self._details(post_id, folge={**episode, "offen": not done})

    def _recover(self) -> None:
        with self.lock:
            posts = self._load()
            for p in posts:
                if p["status"] == UPLOADING:  # Server wurde während des Uploads beendet
                    p.update(status=FAILED, error="Upload wurde unterbrochen (Server neu gestartet). Bitte erneut versuchen.")
            self._save(posts)

    # ------------------------------------------------------------------ Lesen

    def list(self, job_id: str | None = None) -> list[dict]:
        posts = self._load()
        if job_id:
            posts = [p for p in posts if p["job_id"] == job_id]
        posts = [{k: v for k, v in p.items() if k != "bau"} for p in posts]  # Bauplan nur für lernen.py
        return sorted(posts, key=lambda p: p["scheduled_at"])

    def _clip(self, job_id: str, clip_id: int) -> tuple[dict, Path]:
        job = (self.jobs_root / job_id).resolve()
        if job.parent != self.jobs_root.resolve() or not (job / "clips.json").exists():
            raise PostError(f"Job '{job_id}' nicht gefunden")
        clips = json.loads((job / "clips.json").read_text(encoding="utf-8"))
        clip = next((c for c in clips if c["id"] == clip_id), None)
        if clip is None:
            raise PostError(f"Clip {clip_id} nicht gefunden")
        return clip, job

    # ------------------------------------------------------------------ Anlegen & Ändern

    def create(self, job_id: str, clip_id: int, platforms: list[str], scheduled_at: str | None = None) -> list[dict]:
        clip, job = self._clip(job_id, clip_id)
        if clip.get("status") != "freigegeben":
            raise PostError("Nur freigegebene Clips können veröffentlicht werden.")
        if not clip.get("datei") or not (job / clip["datei"]).exists():
            raise PostError("Der Clip ist noch nicht gerendert.")
        platforms = [p for p in platforms if p in PLATFORMS]
        if not platforms:
            raise PostError("Bitte mindestens eine Plattform wählen.")
        if missing := [NAMES[p] for p in platforms if not _connected(p)]:
            raise PostError(f"Noch nicht verbunden: {', '.join(missing)}. Verbinden kannst du unter Einstellungen.")
        for platform in platforms:
            reason = meta.problem(platform, str(job / clip["datei"])) if platform in META else None
            if reason:
                raise PostError(reason)
        when = _future(scheduled_at)
        created = []
        with self.lock:
            posts = self._load()
            for platform in platforms:
                same = [p for p in posts if p["job_id"] == job_id and p["clip_id"] == clip_id and p["platform"] == platform]
                if any(p["status"] not in (CANCELLED, FAILED, MISSED) for p in same):
                    raise PostError(f"Dieser Clip ist für {NAMES[platform]} schon eingeplant.")
                for old in same:  # fehlgeschlagene/verpasste Versuche werden durch den neuen ersetzt
                    if old["status"] in (FAILED, MISSED):
                        old.update(status=CANCELLED, error="Durch neuen Termin ersetzt", updated=iso(now_utc()))
                post = {
                    "id": uuid.uuid4().hex[:12], "job_id": job_id, "clip_id": clip_id, "platform": platform,
                    "title": clip.get("title"), "scheduled_at": iso(when), "status": PLANNED,
                    "error": None, "url": None, "remote_id": None, "progress": 0.0,
                    "created": iso(now_utc()), "updated": iso(now_utc()),
                }
                posts.append(post)
                created.append(post)
            self._save(posts)
        self.wake.set()
        return created

    def _remote_youtube(self, post: dict) -> bool:
        """Bei YouTube hochgeladen und dort geplant (privat mit publishAt)?"""
        return post["status"] == SCHEDULED_REMOTE and post["platform"] == "youtube" and bool(post.get("remote_id"))

    def by_hand(self, job_id: str, clip_id: int, scheduled_at: str | None = None) -> dict:
        """Der Nutzer hat den Short selbst in TikTok Studio gepostet oder dort geplant: nur eintragen, nichts hochladen.
        Ein noch offener TikTok-Termin fällt dabei weg, sonst stünde der Short doppelt online."""
        clip, job = self._clip(job_id, clip_id)
        when = parse_when(scheduled_at)
        with self.lock:
            posts = self._load()
            same = [p for p in posts if (p["job_id"], p["clip_id"], p["platform"]) == (job_id, clip_id, "tiktok") and p["status"] != CANCELLED]
            if any(p["status"] in (UPLOADING, PROCESSING) for p in same):
                raise PostError("Cadence lädt diesen Short gerade selbst zu TikTok hoch. Warte kurz und sieh dann in der Planung nach.")
            if any(p["status"] in (PUBLISHED, SCHEDULED_HAND) for p in same):
                raise PostError("Dieser Short ist für TikTok schon eingetragen.")
            for old in same:
                old.update(status=CANCELLED, error="Von Hand gepostet", updated=iso(now_utc()))
            post = {"id": uuid.uuid4().hex[:12], "job_id": job_id, "clip_id": clip_id, "platform": "tiktok", "title": clip.get("title"),
                    "scheduled_at": iso(when), "status": SCHEDULED_HAND if when > now_utc() else PUBLISHED, "error": None, "url": None, "remote_id": None,
                    "progress": 1.0, "details": {"mode": "hand"}, "created": iso(now_utc()), "updated": iso(now_utc())}
            posts.append(post)
            self._save(posts)
        return post

    def cancel(self, post_id: str) -> dict:
        """Termin zurücknehmen. Geplante YouTube-Videos bleiben privat in YouTube Studio (nichts wird gelöscht)."""
        post = self._get(post_id)
        if self._remote_youtube(post):
            if parse_when(post["scheduled_at"]) <= now_utc():
                raise PostError("Der Termin ist schon vorbei – das Video ist bereits veröffentlicht.")
            try:
                youtube.set_publish_at(post["remote_id"], None)
            except (youtube.YouTubeError, youtube.NeedsLogin) as exc:
                raise PostError(str(exc))
            return self._update(post_id, status=CANCELLED, error=None,
                                note="Termin zurückgenommen – das Video liegt privat in YouTube Studio.")
        by_hand = (post.get("details") or {}).get("mode") == "hand"   # nur ein Eintrag, bei TikTok ändert sich nichts
        if not by_hand and post["status"] not in (PLANNED, FAILED, MISSED):
            raise PostError("Bereits veröffentlichte Videos bitte direkt auf der Plattform löschen.")
        return self._update(post_id, status=CANCELLED)

    def retry(self, post_id: str, now: bool = False) -> dict:
        post = self._get(post_id)
        if (post.get("details") or {}).get("mode") == "hand":
            raise PostError("Diesen Short hast du selbst gepostet, Cadence lädt ihn nicht hoch.")
        if post["status"] not in (FAILED, MISSED, PLANNED, CANCELLED):
            raise PostError("Dieser Post ist bereits hochgeladen.")
        fields = {"status": PLANNED, "error": None, "warten_bis": None}
        if now or parse_when(post["scheduled_at"]) < now_utc():
            fields["scheduled_at"] = iso(now_utc())
        post = self._update(post_id, **fields)
        self.wake.set()
        return post

    def reschedule(self, post_id: str, scheduled_at: str) -> dict:
        post = self._get(post_id)
        if self._remote_youtube(post):
            when = parse_when(scheduled_at)
            if when <= now_utc() + timedelta(minutes=5):
                raise PostError("Der neue Termin muss mindestens 5 Minuten in der Zukunft liegen.")
            if parse_when(post["scheduled_at"]) <= now_utc():
                raise PostError("Der Termin ist schon vorbei – das Video ist bereits veröffentlicht.")
            try:
                youtube.set_publish_at(post["remote_id"], when)
            except (youtube.YouTubeError, youtube.NeedsLogin) as exc:
                raise PostError(str(exc))
            return self._update(post_id, scheduled_at=iso(when))
        if post["status"] not in (PLANNED, FAILED, MISSED):
            raise PostError("Bereits hochgeladene Posts bitte direkt auf der Plattform umplanen.")
        post = self._update(post_id, scheduled_at=iso(_future(scheduled_at)), status=PLANNED, error=None, warten_bis=None)
        self.wake.set()
        return post

    def _get(self, post_id: str) -> dict:
        post = next((p for p in self._load() if p["id"] == post_id), None)
        if not post:
            raise PostError(f"Post {post_id} nicht gefunden")
        return post

    def auto_schedule(self, clip_refs: list[tuple[str, int]], platforms: list[str], times: list[str],
                      start: str | None = None, per_day: int | None = None) -> list[dict]:
        """Verteilt Clips auf freie Termine: ab `start` (Datum), täglich zu den Uhrzeiten `times`.
        Plattformen, für die ein Clip zu lang ist, werden bei diesem Clip ausgelassen."""
        if not times:
            raise PostError("Bitte mindestens eine Uhrzeit angeben.")
        slots_per_day = sorted(times)[: per_day or len(times)]
        day = date.fromisoformat(start) if start else date.today()
        taken = {(p["platform"], p["scheduled_at"]) for p in self._load() if p["status"] not in (CANCELLED,)}
        created, i = [], 0
        limit_now = now_utc() + timedelta(minutes=5)
        wanted = platforms
        for job_id, clip_id in clip_refs:
            clip, job = self._clip(job_id, clip_id)
            platforms = [p for p in wanted if p not in META or not meta.problem(p, str(job / (clip.get("datei") or "")))]
            if not platforms:
                continue
            while True:
                t = slots_per_day[i % len(slots_per_day)]
                d = day + timedelta(days=i // len(slots_per_day))
                hh, mm = (int(x) for x in t.split(":"))
                when = datetime(d.year, d.month, d.day, hh, mm).astimezone().astimezone(timezone.utc)
                i += 1
                if when < limit_now or any((pf, iso(when)) in taken for pf in platforms):
                    continue
                break
            created += self.create(job_id, clip_id, platforms, iso(when))
            for pf in platforms:
                taken.add((pf, iso(when)))
        return created

    # ------------------------------------------------------------------ Planer

    def _due(self) -> dict | None:
        settings = accounts.load_settings()
        late = timedelta(hours=float(settings["schedule"].get("late_limit_hours", 6)))
        now = now_utc()
        with self.lock:
            posts = self._load()
            changed = False
            # YouTube-Uploads für später dürfen einen Termin, der jetzt dran ist, nicht aufhalten
            for p in sorted(posts, key=lambda p: (p["platform"] == "youtube" and parse_when(p["scheduled_at"]) > now, p["scheduled_at"])):
                if p["status"] != PLANNED:
                    continue
                when = parse_when(p["scheduled_at"])
                if p.get("warten_bis") and parse_when(p["warten_bis"]) > now:
                    continue
                if p["platform"] == "youtube":
                    if changed:
                        self._save(posts)
                    return p  # YouTube sofort hochladen, Veröffentlichung plant YouTube
                if when <= now:
                    if now - when > late:
                        p.update(status=MISSED, error=f"Termin um mehr als {late.total_seconds() / 3600:.0f} h verpasst "
                                                      "(PC oder Cadence lief nicht). „Jetzt hochladen“ holt ihn nach.")
                        changed = True
                        continue
                    if changed:
                        self._save(posts)
                    return p
            if changed:
                self._save(posts)
        return None

    def _loop(self) -> None:
        while True:
            if speicher.gesperrt():   # Umzug läuft oder die Festplatte ist abgezogen
                time.sleep(5)
                continue
            try:
                post = self._due()
                if post:
                    self._run(post)
                    continue
                self.refresh_remote_status()
                self._covers()
            except Exception:
                traceback.print_exc()
            self.wake.wait(30)
            self.wake.clear()

    def _run(self, post: dict) -> None:
        self.current = post["id"]
        pid = post["id"]
        try:
            clip, job = self._clip(post["job_id"], post["clip_id"])
            if clip.get("status") != "freigegeben":
                raise PostError("Die Freigabe des Clips wurde zurückgenommen – Post nicht hochgeladen.")
            video = job / clip["datei"]
            if not video.exists():
                raise PostError("Videodatei fehlt – bitte den Clip neu rendern.")
            self._update(pid, status=UPLOADING, progress=0.0, error=None, title=clip.get("title"))
            shown = [0.0]

            def progress(f: float) -> None:
                if round(float(f), 2) != shown[0]:   # höchstens einmal je Prozent speichern
                    shown[0] = round(float(f), 2)
                    self._update(pid, progress=shown[0])

            def uploaded(remote_id: str) -> None:
                # ab hier gilt der Post als oben: Nach einem Neustart fragt refresh_remote_status weiter, statt einen Fehler zu melden
                self._update(pid, status=PROCESSING, progress=1.0, remote_id=remote_id, uploaded_at=iso(now_utc()))
            settings = accounts.load_settings()
            clip = texte.for_platform(clip, post["platform"], settings, episode := folge.find(job))
            if post["platform"] == "youtube":
                res = youtube.upload(str(video), clip, settings["youtube"], parse_when(post["scheduled_at"]), progress)
                status = SCHEDULED_REMOTE if res["scheduled_on_platform"] else PUBLISHED
                if episode:   # Knopf im Short: geht nur von Hand in YouTube Studio
                    res["folge"] = {"id": episode["id"], "title": episode["title"], "offen": True}
                res["cover"] = "offen"   # Vorschaubild erst nach der Verarbeitung, siehe _covers
            elif post["platform"] in META:
                res = meta.publish(post["platform"], str(video), clip, settings[post["platform"]], progress)
                status = PROCESSING if res.get("pending") else PUBLISHED
            else:
                res = tiktok.publish(str(video), clip, settings["tiktok"], progress, uploaded)
                if res.get("pending"):
                    status = PROCESSING
                elif res.get("mode") == "inbox":
                    status = INBOX
                else:
                    status = PUBLISHED
            self._update(pid, status=status, progress=1.0, remote_id=res.get("remote_id"), url=res.get("url"),
                         uploaded_at=iso(now_utc()), details={k: v for k, v in res.items() if k not in ("remote_id", "url")})
            from . import lernen
            # Bauplan für die Analyse; erst nach dem Status. Ausgewertet wird bisher nur YouTube, gemerkt für alle.
            self._update(pid, bau=lernen.remember(job, clip))
        except tiktok.Unreachable as exc:   # noch nichts hochgeladen: von selbst weiter versuchen, bis der Termin als verpasst gilt
            self._update(pid, status=PLANNED, error=f"{exc}. Cadence versucht es gleich noch einmal.", warten_bis=iso(now_utc() + timedelta(minutes=2)))
        except (youtube.NeedsLogin, tiktok.NeedsLogin, meta.NeedsLogin) as exc:
            self._update(pid, status=FAILED, error=str(exc), needs_login=True)
        except (PostError, youtube.YouTubeError, tiktok.TikTokError, meta.MetaError) as exc:
            self._update(pid, status=FAILED, error=str(exc))
        except Exception as exc:
            traceback.print_exc()
            self._update(pid, status=FAILED, error=f"{type(exc).__name__}: {exc}")
        finally:
            self.current = None

    def _covers(self) -> None:
        """Vorschaubild mit der Caption bei YouTube nachreichen, sobald der Short dort verarbeitet ist."""
        for p in self._load():
            info = p.get("details") or {}
            if p["platform"] != "youtube" or info.get("cover") != "offen" or p["status"] == CANCELLED or not p.get("remote_id"):
                continue
            try:
                clip, job = self._clip(p["job_id"], p["clip_id"])
                if now_utc() - parse_when(p["uploaded_at"]) > timedelta(days=2):
                    raise PostError("YouTube ist mit der Verarbeitung nicht fertig geworden")
                if not youtube.set_cover(p["remote_id"], lambda: meta.cover_image(str(job / clip["datei"]), clip.get("cover_at", 1.0))):
                    continue
                state = "gesetzt"
            except youtube.NeedsLogin:
                continue
            except Exception as exc:  # Der Short ist oben, nur das Bild fehlt (z. B. Kanal nicht per Telefon bestätigt)
                state = f"nicht gesetzt: {exc}"
                print(f"Vorschaubild bei YouTube {state}")
            self._details(p["id"], cover=state)

    def refresh_remote_status(self) -> None:
        """YouTube-Termine in der Vergangenheit als veröffentlicht markieren; laufende Verarbeitung nachfragen."""
        with self.lock:
            posts = self._load()
            changed = False
            for p in posts:
                if p["status"] in (SCHEDULED_REMOTE, SCHEDULED_HAND) and parse_when(p["scheduled_at"]) <= now_utc():
                    p["status"] = PUBLISHED
                    changed = True
            if changed:
                self._save(posts)
        for p in [p for p in self._load() if p["status"] == PROCESSING and p.get("remote_id")]:
            if p["platform"] in META:
                check = meta.check_facebook if p["platform"] == "facebook" else meta.check_instagram
                try:
                    if check(p["remote_id"]) == "published":
                        self._update(p["id"], status=PUBLISHED)
                    elif now_utc() - parse_when(p["uploaded_at"]) > timedelta(hours=24):
                        self._update(p["id"], status=FAILED, error=f"{NAMES[p['platform']]} hat die Veröffentlichung nicht bestätigt. "
                                     "Bitte dort nachsehen, bevor du es erneut versuchst.")
                except meta.Rejected as exc:
                    self._update(p["id"], status=FAILED, error=str(exc))
                except meta.MetaError:
                    pass  # später erneut fragen
                continue
            try:
                res = tiktok.check_status(p["remote_id"])
                st = res.get("status")
                if st == "PUBLISH_COMPLETE":
                    self._update(p["id"], status=PUBLISHED)
                elif st == "SEND_TO_USER_INBOX":
                    self._update(p["id"], status=INBOX)
                elif st == "FAILED":
                    self._update(p["id"], status=FAILED, error=tiktok._rejected(res.get("fail_reason")))
                elif now_utc() - parse_when(p["uploaded_at"]) > timedelta(hours=24):
                    self._update(p["id"], status=FAILED, error="TikTok hat die Veröffentlichung nicht bestätigt. "
                                 "Bitte dort nachsehen, bevor du es erneut versuchst.")
            except tiktok.TikTokError as exc:
                print(f"TikTok-Status gerade nicht abrufbar: {exc}")   # später erneut fragen
