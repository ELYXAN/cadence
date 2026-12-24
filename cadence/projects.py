"""Long-Form-Pipeline: Video-Idee → Skript → Aufnahme oder KI-Stimme → automatisch geschnittenes Video.

Ablauf eines Projekts (data/projects/<id>/):
1. Idee → Skript: Claude schreibt Titel, Hook, Kapitel mit Abschnitten, Beschreibung und Tags,
   angelehnt an das Stilprofil. Das Skript ist danach in der Oberfläche frei bearbeitbar.
2. Material:
   - „aufnahme“: eigene Aufnahme(n), in denen das Skript gesprochen wird. Versprecher und Wiederholungen
     sind ausdrücklich erlaubt.
   - „stimme“: Die KI-Stimme (optional Stimmklon) spricht das Skript.
   - „probe“: Probeschnitt ohne Stimme, mit geschätzten Zeiten – um das Bild vorab zu prüfen.
   Szenenplan (szenen.py): Die KI legt fest, was wann zu sehen ist; Material pro Szene aus eigenen Aufnahmen
   oder per YouTube-Suche. Ohne Szenenplan laufen die B-Roll-Videos reihum.
3. Auto-Schnitt:
   - Aufnahme: Whisper transkribiert, jeder Skriptsatz wird in der Aufnahme gesucht. Bei mehreren Takes
     gewinnt der letzte (beim Aufnehmen setzt man nach einem Versprecher einfach neu an). Pausen werden
     gekürzt. Im Modus „frei“ bleibt alles Gesprochene, nur Pausen und direkt wiederholte Sätze fliegen raus.
   - Kapitelmarken, Kapitel-Einblendungen, optional Untertitel, Lautheit wie bei den Shorts.
4. Export: 1920×1080 MP4, Kapitel für YouTube, Beschreibung, Tags, Vorschaubild.
"""
from __future__ import annotations

import hashlib
import json
import queue
import re
import shutil
import subprocess
import threading
import time
import traceback
import uuid
from datetime import datetime
from pathlib import Path

import numpy as np

from . import accounts, broll, config, feedback, grafik, musik, llm, material, schnitt, styles, szenen, voices
from .render import AUDIO_SR, level_audio, read_audio, write_wav
from .transcribe import transcribe

PROJECTS_DIR = config.DATA_DIR / "projects"
W, H, FPS = 1920, 1080, 30
WORDS_PER_MIN = 140  # gesprochenes Deutsch, ruhiges YouTube-Tempo
RUNNING = {"skript wird geschrieben", "bildregie", "stimme", "transkribiert", "schneidet", "rendert", "wartet"}

SCRIPT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["titel", "hook", "kapitel", "beschreibung", "tags", "thumbnail_text", "offene_fragen"],
    "properties": {
        "titel": {"type": "string", "description": "YouTube-Titel (max. 70 Zeichen)"},
        "hook": {"type": "string", "description": "Die ersten 1-3 Sätze, die sofort fesseln (werden als erster Abschnitt gesprochen)"},
        "kapitel": {
            "type": "array",
            "items": {
                "type": "object", "additionalProperties": False, "required": ["titel", "abschnitte"],
                "properties": {
                    "titel": {"type": "string", "description": "Kurzer Kapiteltitel (2-5 Wörter)"},
                    "abschnitte": {
                        "type": "array",
                        "items": {
                            "type": "object", "additionalProperties": False, "required": ["text", "bild"],
                            "properties": {
                                "text": {"type": "string", "description": "Gesprochener Text, natürliches Deutsch in Ich-Form, ohne Regieanweisungen"},
                                "bild": {"type": "string", "description": "Was währenddessen zu sehen sein sollte (B-Roll-Idee)"},
                            },
                        },
                    },
                },
            },
        },
        "beschreibung": {"type": "string", "description": "YouTube-Beschreibung, 2-4 Absätze, ohne Kapitelliste"},
        "tags": {"type": "array", "items": {"type": "string"}},
        "thumbnail_text": {"type": "string", "description": "2-4 Wörter für das Vorschaubild"},
        "offene_fragen": {"type": "array", "maxItems": 8, "items": {"type": "string"},
                          "description": "Fragen an den Creator nach echten Erlebnissen, Zahlen oder Meinungen, die das Skript besser machen würden"},
    },
}

SCRIPT_PROMPT = """Du bist Autor für erfolgreiche deutschsprachige YouTube-Videos. Schreibe ein vollständiges,
sprechfertiges Skript für folgendes Video.

Idee: {idea}
Ziellänge: etwa {minutes} Minuten gesprochener Text (≈ {words} Wörter insgesamt).
{extra}
Anforderungen:
- Der Hook (erste Sätze) muss sofort Neugier wecken und versprechen, was der Zuschauer bekommt.
- Klare Kapitel mit Spannungsbogen; jedes Kapitel hat 1-5 Abschnitte à 2-6 Sätze.
- Natürliche gesprochene Sprache in Ich-Form, wie der Creator selbst spricht. Keine Regieanweisungen,
  keine Klammern, keine Emojis im gesprochenen Text. Kurze, gut sprechbare Sätze.
- Das letzte Kapitel endet mit einem Fazit und einer kurzen, natürlichen Aufforderung (Abo/Kommentar).
- Erfinde nichts über den Creator: keine Erlebnisse, Spielstunden, Tode, Gefühle oder Meinungen, die nicht in der Idee
  oder den Notizen stehen. Auch Fakten zu Spielen nur, wenn du sicher bist. Fehlt etwas Persönliches, formuliere
  neutral und stelle die Frage unter „offene_fragen“.
- Das erste Kapitel heißt sinngemäß „Intro“ und enthält den Hook nicht noch einmal.
{style}
Antworte ausschließlich im vorgegebenen JSON-Format."""


class ProjectError(RuntimeError):
    pass


def _norm(text: str) -> str:
    t = text.lower().replace("ß", "ss")
    t = re.sub(r"[^\wäöü ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def script_sentences(script: dict) -> list[dict]:
    """Alle Sätze des Skripts in Reihenfolge, mit Kapitel- und Abschnittsnummer."""
    out = []
    blocks = [(-1, -1, script.get("hook", ""))]
    for ci, ch in enumerate(script.get("kapitel", [])):
        for si, sec in enumerate(ch.get("abschnitte", [])):
            blocks.append((ci, si, sec.get("text", "")))
    for ci, si, text in blocks:
        for sent in re.split(r"(?<=[.!?…])\s+", text.strip()):
            if _norm(sent):
                out.append({"chapter": max(ci, 0), "section": si, "text": sent.strip(), "norm": _norm(sent)})
    return out


# ---------------------------------------------------------------- Abgleich Aufnahme ↔ Skript

def align(sentences: list[dict], recordings: list[list[dict]], min_score: float = 72.0) -> tuple[list[dict], list[dict]]:
    """Sucht jeden Skriptsatz in den Wörtern der Aufnahmen. Mehrere Takes → der letzte gute gewinnt.

    recordings: pro Aufnahme die Wortliste (start, end, word). Liefert (Treffer, fehlende Sätze).
    """
    from rapidfuzz import fuzz

    norm_words = [[_norm(w["word"]) for w in ws] for ws in recordings]
    found, missing = [], []
    used: list[tuple[int, int, int]] = []  # schon vergebene Wortbereiche (rec, a, b)

    def overlaps(r: int, a: int, b: int) -> bool:
        return any(r == ur and min(b, ub) - max(a, ua) + 1 > 0.5 * (b - a + 1) for ur, ua, ub in used)

    for s in sentences:
        n = len(s["norm"].split())
        cands = []
        for r, nw in enumerate(norm_words):
            for L in range(max(1, n - 2), n + 3):
                for i in range(0, max(len(nw) - L + 1, 0)):
                    score = fuzz.ratio(s["norm"], " ".join(x for x in nw[i:i + L] if x))
                    if score >= min_score:
                        cands.append((score, r, i, i + L - 1))
        if not cands:
            missing.append(s)
            continue
        cands = [c for c in cands if not overlaps(c[1], c[2], c[3])]
        if not cands:
            missing.append(s)
            continue
        best = max(c[0] for c in cands)
        good = [c for c in cands if c[0] >= best - 6]
        # Letzter Take: späteste Startposition (Aufnahmen in Reihenfolge, dann Zeit)
        score, r, a, b = max(good, key=lambda c: (c[1], recordings[c[1]][c[2]]["start"], c[0]))
        used.append((r, a, b))
        found.append({**s, "rec": r, "a": a, "b": b, "score": round(score, 1)})
    return found, missing


def free_segments(recordings: list[list[dict]], transcripts: list[dict]) -> list[dict]:
    """Modus „frei“: alles Gesprochene behalten, direkt wiederholte Sätze (Takes) entfernen."""
    from rapidfuzz import fuzz

    out = []
    for r, tr in enumerate(transcripts):
        segs = [s for s in tr["segments"] if s["words"]]
        words = recordings[r]
        idx = {round(w["start"], 3): k for k, w in enumerate(words)}
        for i, s in enumerate(segs):
            later = segs[i + 1:i + 4]
            if any(fuzz.ratio(_norm(s["text"]), _norm(o["text"])) >= 80 for o in later):
                continue  # wird gleich nochmal (besser) gesagt
            a = idx.get(round(s["words"][0]["start"], 3))
            b = idx.get(round(s["words"][-1]["start"], 3))
            if a is not None and b is not None:
                out.append({"rec": r, "a": a, "b": b, "chapter": 0, "text": s["text"]})
    return out


def spans_to_ranges(spans: list[dict], recordings: list[list[dict]], max_pause: float = 0.7,
                    keep_pause: float = 0.25) -> list[dict]:
    """Wortspannen → Zeitbereiche, lange Pausen innerhalb werden herausgeschnitten."""
    ranges = []
    for sp in spans:
        ws = recordings[sp["rec"]][sp["a"]:sp["b"] + 1]
        if not ws:
            continue
        cur_start, prev_end = ws[0]["start"] - 0.08, ws[0]["end"]
        for w in ws[1:]:
            if w["start"] - prev_end > max_pause:
                ranges.append({"rec": sp["rec"], "start": max(cur_start, 0), "end": prev_end + keep_pause / 2, "chapter": sp["chapter"]})
                cur_start = w["start"] - keep_pause / 2
            prev_end = w["end"]
        ranges.append({"rec": sp["rec"], "start": max(cur_start, 0), "end": prev_end + 0.15, "chapter": sp["chapter"]})
    merged = []
    for r in ranges:
        if merged and merged[-1]["rec"] == r["rec"] and merged[-1]["chapter"] == r["chapter"] and 0 <= r["start"] - merged[-1]["end"] < 0.3:
            merged[-1]["end"] = r["end"]
        else:
            merged.append(dict(r))
    return [r for r in merged if r["end"] - r["start"] > 0.15]


# ---------------------------------------------------------------- Hilfen

def _ffmpeg(args: list[str], cwd: Path | None = None, timeout: float = 600) -> None:
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y", *args],
                          cwd=cwd, capture_output=True, text=True, errors="replace", stdin=subprocess.DEVNULL, timeout=timeout)
    if proc.returncode != 0:
        raise ProjectError(f"ffmpeg fehlgeschlagen: {proc.stderr[-800:]}")


def _probe(path: str) -> dict:
    out = subprocess.run([config.ffmpeg_bin("ffprobe"), "-v", "error", "-show_entries",
                          "format=duration:stream=codec_type", "-of", "json", path],
                         capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60).stdout
    data = json.loads(out or "{}")
    return {"duration": float(data.get("format", {}).get("duration", 0) or 0),
            "has_video": any(s.get("codec_type") == "video" for s in data.get("streams", []))}


def _transcript_path(work: Path, rec: str, track) -> Path:
    """Transkript je Aufnahme: andere oder geänderte Datei → neues Transkript."""
    st = Path(rec).stat()
    return work / f"transkript_{hashlib.sha1(json.dumps([rec, st.st_size, st.st_mtime_ns, track]).encode()).hexdigest()[:12]}.json"


def _fmt_ts(sec: float) -> str:
    sec = int(sec)
    h, m, s = sec // 3600, sec % 3600 // 60, sec % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


VF_FIT = f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps={FPS}"


# ---------------------------------------------------------------- Verwaltung

class ProjectManager:
    def __init__(self):
        PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.tasks: queue.Queue = queue.Queue()
        self.current: str | None = None
        for d in ([] if config.TEST_SERVER else PROJECTS_DIR.iterdir()):  # Test-Server: nichts „wiederherstellen“
            if (d / "project.json").exists():
                p = self._read(d.name)
                if p["status"] in RUNNING:
                    p.update(status="unterbrochen", stage="Server wurde neu gestartet")
                    self._write(p)
        threading.Thread(target=self._worker, name="cadence-projekte", daemon=True).start()

    # ---------------- Speicher
    def _dir(self, pid: str) -> Path:
        d = (PROJECTS_DIR / pid).resolve()
        if d.parent != PROJECTS_DIR.resolve() or not (d / "project.json").exists():
            raise ProjectError("Projekt nicht gefunden")
        return d

    def _read(self, pid: str) -> dict:
        return json.loads(((PROJECTS_DIR / pid) / "project.json").read_text(encoding="utf-8"))

    def _write(self, p: dict) -> dict:
        p["updated"] = datetime.now().isoformat(timespec="seconds")
        accounts.write_json(PROJECTS_DIR / p["id"] / "project.json", p)
        return p

    def _set(self, pid: str, **fields) -> dict:
        with self.lock:
            p = self._read(pid)
            p.update(fields)
            return self._write(p)

    def _log(self, pid: str, msg: str) -> None:
        print(f"[Projekt {pid}] {msg}")
        with self.lock:
            p = self._read(pid)
            p.setdefault("log", []).append(f"[{datetime.now():%H:%M:%S}] {msg}")
            p["log"] = p["log"][-300:]
            self._write(p)

    def list(self) -> list[dict]:
        out = []
        for d in PROJECTS_DIR.iterdir():
            if (d / "project.json").exists():
                p = self._read(d.name)
                p.pop("log", None)
                out.append(p)
        return sorted(out, key=lambda p: p.get("created", ""), reverse=True)

    def get(self, pid: str) -> dict:
        self._dir(pid)
        p = self._read(pid)
        p["log"] = p.get("log", [])[-120:]
        p["scenes"] = szenen.clean(p.get("scenes"))
        p["graphics_ready"] = grafik.available()
        p["scenes_stale"] = szenen.is_stale(p["scenes"], script_sentences(p["script"])) if p.get("script") else False
        return p

    # ---------------- Aktionen
    def create(self, idea: str, target_minutes: float = 8, style_id: str | None = None, title: str | None = None,
               mode: str = "aufnahme", voice_id: str | None = None) -> dict:
        idea = (idea or "").strip()
        if len(idea) < 10:
            raise ProjectError("Bitte die Video-Idee etwas genauer beschreiben (mindestens ein Satz).")
        pid = uuid.uuid4().hex[:10]
        (PROJECTS_DIR / pid).mkdir(parents=True)
        p = {
            "id": pid, "title": (title or idea[:60]).strip(), "idea": idea,
            "target_minutes": max(1.0, min(float(target_minutes), 60.0)), "style_id": styles.fix_choice(style_id, "long"),
            "status": "wartet", "stage": "Skript wird vorbereitet", "progress": 0.0, "error": None, "notes": "",
            "created": datetime.now().isoformat(timespec="seconds"), "script": None, "scenes": [],
            "material": {"mode": mode if mode in ("aufnahme", "stimme") else "aufnahme", "recordings": [], "broll": [], "voice_id": voice_id or None, "subtitles": True,
                         "chapter_titles": True, "cut_mode": "skript", "analysis_track": None, "render_track": None,
                         "zooms": True, "graphics": True, "music": None, "music_volume": 0.12, "auto_music": True},
            "output": None, "log": [],
        }
        self._write(p)
        self.tasks.put((pid, "script"))
        return p

    def regenerate_script(self, pid: str) -> None:
        self._set(pid, status="wartet", stage="Skript wird neu geschrieben", error=None)
        self.tasks.put((pid, "script"))

    def plan_scenes(self, pid: str) -> None:
        p = self.get(pid)
        if not p.get("script"):
            raise ProjectError("Es gibt noch kein Skript.")
        self._start(pid, "scenes", "Bildregie wird vorbereitet")

    def match_scenes(self, pid: str) -> None:
        p = self.get(pid)
        if not p["scenes"]:
            raise ProjectError("Bitte zuerst den Szenenplan erstellen.")
        if not p["material"]["broll"]:
            raise ProjectError("Bitte zuerst eigene Videos unter „Gameplay / B-Roll“ hinzufügen.")
        self._start(pid, "match", "Material wird gesichtet")

    def auto(self, pid: str) -> None:
        """Alles in einem Zug: Szenenplan (falls er fehlt), Material für offene Szenen, Video rendern. Ohne Aufnahme als Probeschnitt."""
        p = self.get(pid)
        if not p.get("script"):
            raise ProjectError("Es gibt noch kein Skript.")
        self._check_files(p["material"])
        self._start(pid, "auto", "KI baut die Vorschau")

    def give_feedback(self, pid: str, area: str, notes: list[dict]) -> None:
        """Anmerkungen zum Skript oder zur Vorschau umsetzen lassen."""
        p = self.get(pid)
        notes = [{"text": str(n.get("text") or "").strip()[:1500], "szene": n.get("szene"), "sekunde": n.get("sekunde")} for n in notes or []]
        notes = [n for n in notes if n["text"]][:40]
        if not notes:
            raise ProjectError("Bitte erst eine Anmerkung schreiben.")
        if not p.get("script") or (area == "video" and not p["scenes"]):
            raise ProjectError("Dafür gibt es noch keine Vorschau.")
        if area == "video" and p["scenes_stale"]:
            raise ProjectError("Das Skript wurde seit dem Szenenplan geändert. Bitte zuerst die Vorschau neu bauen lassen.")
        with self.lock:
            if self._read(pid)["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            self._set(pid, feedback_offen={"area": area, "notes": notes})  # vor dem Einreihen, der Worker liest es
            self._start(pid, "feedback", "KI liest dein Feedback")

    def undo_feedback(self, pid: str) -> dict:
        """Letzte Feedback-Runde zurücknehmen."""
        with self.lock:
            p = self._read(pid)
            old = p.get("vor_feedback")
            if p["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            if not old:
                raise ProjectError("Es gibt keine Feedback-Runde, die sich zurücknehmen lässt.")
            runs = p.get("feedback") or []
            if runs:
                runs[-1]["zurueck"] = True
            return self._set(pid, script=old["script"], scenes=old["scenes"], musik=old.get("musik", p.get("musik") or []), material={**p["material"], **old["settings"]}, vor_feedback=None, feedback=runs)

    def _start(self, pid: str, kind: str, stage: str) -> None:
        """Aufgabe einreihen; ein zweiter Klick während der Arbeit wird abgelehnt."""
        with self.lock:
            if self._read(pid)["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            self._set(pid, status="wartet", stage=stage, error=None, progress=0.0)
        self.tasks.put((pid, kind))

    def update_scene(self, pid: str, sid: str, patch: dict) -> dict:
        """Eine Szene ändern (einzeln, damit sich schnelle Änderungen an mehreren Szenen nicht überschreiben)."""
        with self.lock:
            self._dir(pid)
            p = self._read(pid)
            if p["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            scenes = szenen.clean(p.get("scenes"))
            i = next((i for i, s in enumerate(scenes) if s["id"] == sid), None)
            if i is None:
                raise ProjectError("Szene nicht gefunden")
            fixed = {k: scenes[i][k] for k in ("id", "text", "kapitel")}
            if "file" in patch or "src_start" in patch:
                fixed["hinweis"] = ""  # selbst gewählt, der Zweifel der KI ist erledigt
            scenes[i] = szenen.clean_scene({**scenes[i], **patch, **fixed})
            p["scenes"] = scenes
            self._write(p)
            return scenes[i]

    def update(self, pid: str, patch: dict) -> dict:
        with self.lock:
            p = self._read(pid)
            if p["status"] in RUNNING and p["status"] != "wartet":
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            if "script" in patch and isinstance(patch["script"], dict):
                p["script"] = patch["script"]
                p["tts_hash"] = None  # Text geändert → Stimme neu erzeugen
            if "material" in patch and isinstance(patch["material"], dict):
                allowed = {"mode", "recordings", "broll", "voice_id", "subtitles", "chapter_titles", "cut_mode",
                           "analysis_track", "render_track", "zooms", "graphics", "music", "music_volume", "auto_music"}
                for k, v in patch["material"].items():
                    if k in allowed:
                        p["material"][k] = v
                if "voice_id" in patch["material"]:
                    p["tts_hash"] = None
            if "style_id" in patch:
                try:
                    p["style_id"] = styles.fix_choice(patch["style_id"], "long")
                except styles.StyleError as exc:
                    raise ProjectError(str(exc))
            for k in ("title", "target_minutes", "idea", "notes"):
                if k in patch:
                    p[k] = patch[k]
            return self._write(p)

    def studio(self, pid: str) -> dict:
        """Zustand für die Live-Vorschau (siehe schnitt.state)."""
        d, p = self._dir(pid), self._read(pid)
        if not p.get("script") or not p.get("scenes"):
            raise ProjectError("Bitte zuerst den Szenenplan erstellen.")
        return schnitt.state(p, d, self._estimate)

    def _edit_scenes(self, pid: str, fn) -> list[dict]:
        with self.lock:
            self._dir(pid)
            p = self._read(pid)
            if p["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            try:
                p["scenes"] = fn(szenen.clean(p.get("scenes")))
            except szenen.SceneError as exc:
                raise ProjectError(str(exc))
            self._write(p)
            return p["scenes"]

    def split_scene(self, pid: str, sid: str, word: int, offset: float) -> list[dict]:
        return self._edit_scenes(pid, lambda s: schnitt.split(s, sid, word, offset))

    def merge_scene(self, pid: str, sid: str) -> list[dict]:
        return self._edit_scenes(pid, lambda s: schnitt.merge(s, sid))

    def restore_scenes(self, pid: str, items: list[dict]) -> list[dict]:
        """Rückgängig im Studio: früheren Stand zurückholen. Der gesprochene Text muss derselbe sein."""
        def fn(cur):
            new = szenen.clean(items)
            if " ".join(s["text"] for s in new).split() != " ".join(s["text"] for s in cur).split():
                raise szenen.SceneError("Der Szenenplan wurde inzwischen neu erstellt, Rückgängig geht nicht mehr.")
            return new
        return self._edit_scenes(pid, fn)

    def remove_music(self, pid: str, cid: str) -> dict:
        with self.lock:
            p = self._read(pid)
            if p["status"] in RUNNING:
                raise ProjectError("Das Projekt arbeitet gerade. Bitte warten.")
            return self._set(pid, musik=[c for c in p.get("musik") or [] if c["id"] != cid])

    def music_file(self, pid: str, cid: str) -> Path | None:
        c = next((c for c in self._read(pid).get("musik") or [] if c["id"] == cid), None)
        return Path(c["file"]) if c and Path(c["file"]).is_file() else None

    def cut(self, pid: str) -> None:
        """Nur den Ton schneiden, damit das Studio echte Zeiten zeigt."""
        self._check_material(pid)
        self._start(pid, "cut", "Ton wird vorbereitet")

    def produce(self, pid: str) -> None:
        self._check_material(pid)
        self._start(pid, "produce", "In der Warteschlange")

    @staticmethod
    def _check_files(m: dict) -> None:
        for f in m["recordings"] + m["broll"] + ([m["music"]] if m.get("music") else []):
            if not Path(f).is_file():
                raise ProjectError(f"Datei nicht gefunden: {f}")

    def _check_material(self, pid: str) -> None:
        p = self.get(pid)
        if not p.get("script"):
            raise ProjectError("Es gibt noch kein Skript.")
        m = p["material"]
        if m["mode"] == "stimme":
            try:
                voices.resolve(m.get("voice_id"))
            except voices.VoiceError as exc:
                raise ProjectError(str(exc))
        if m["mode"] == "aufnahme" and not m["recordings"]:
            raise ProjectError("Bitte mindestens eine Aufnahme auswählen – oder auf „KI-Stimme“ umstellen.")
        self._check_files(m)

    def delete(self, pid: str) -> None:
        if self.current == pid:
            raise ProjectError("Das Projekt arbeitet gerade und kann nicht gelöscht werden.")
        shutil.rmtree(self._dir(pid))

    # ---------------- Worker
    def _worker(self) -> None:
        while True:
            pid, kind = self.tasks.get()
            self.current = pid
            try:
                if kind == "script":
                    self._run_script(pid)
                elif kind == "scenes":
                    self._run_scenes(pid)
                elif kind == "match":
                    self._run_match(pid)
                elif kind == "auto":
                    self._run_auto(pid)
                elif kind == "feedback":
                    self._run_feedback(pid)
                elif kind == "cut":
                    self._run_cut(pid)
                elif kind == "produce":
                    self._run_produce(pid)
            except Exception as exc:
                traceback.print_exc()
                try:
                    self._log(pid, f"FEHLER: {type(exc).__name__}: {exc}")
                    self._set(pid, status="fehler", stage="Fehlgeschlagen", error=str(exc))
                except Exception:
                    pass
            finally:
                self.current = None

    def _progress(self, pid: str, base: float, span: float):
        last = [0.0]

        def cb(f: float) -> None:
            if time.monotonic() - last[0] > 0.8 or f >= 1:
                last[0] = time.monotonic()
                self._set(pid, progress=round(base + span * f, 3))
        return cb

    # ---------------- 1) Skript
    def _run_script(self, pid: str) -> None:
        p = self._read(pid)
        self._set(pid, status="skript wird geschrieben", stage="Claude schreibt das Skript", progress=0.1)
        self._log(pid, "Claude schreibt das Skript …")
        style = styles.resolve(p.get("style_id"), "long")
        prompt = SCRIPT_PROMPT.format(idea=p["idea"], minutes=p["target_minutes"],
                                      words=int(p["target_minutes"] * WORDS_PER_MIN),
                                      extra=f"Notizen des Creators (echte Erlebnisse und Fakten, unbedingt verwenden):\n{p['notes']}\n" if p.get("notes") else "",
                                      style=styles.prompt_block(style, "long"))
        script = llm.ask("claude", prompt, SCRIPT_SCHEMA)
        words = len(" ".join([script.get("hook", "")] + [s["text"] for c in script["kapitel"] for s in c["abschnitte"]]).split())
        self._log(pid, f"Skript fertig: {len(script['kapitel'])} Kapitel, {words} Wörter (≈ {words / WORDS_PER_MIN:.1f} min)")
        self._set(pid, script=script, title=script.get("titel") or p["title"], status="skript",
                  stage="Skript prüfen, dann Material wählen", progress=1.0, tts_hash=None)

    # ---------------- Bildregie
    def _run_scenes(self, pid: str) -> None:
        self._set(pid, status="bildregie", stage="Claude plant die Szenen", progress=0.1)
        self._log(pid, "Claude plant, was wann zu sehen ist …")
        p = self._read(pid)
        m = p["material"]
        camera = m["mode"] == "aufnahme" and (not m["recordings"] or all(_probe(r)["has_video"] for r in m["recordings"]))
        style = styles.resolve(p.get("style_id"), "long")
        scenes = szenen.plan(p["script"], script_sentences(p["script"]), camera, styles.prompt_block(style, "long"))
        # schon gewähltes Material behalten, wo der Text gleich geblieben ist
        old = {s["text"]: s for s in szenen.clean(p.get("scenes")) if s["file"]}
        keep = ("id", "typ", "file", "src_start", "volume", "status", "quelle_url", "quelle_titel", "quelle_kanal", "quelle_start", "hinweis")
        scenes = [szenen.clean_scene({**s, **{k: old[s["text"]][k] for k in keep}}) if s["text"] in old else s for s in scenes]
        self._log(pid, f"Szenenplan fertig: {len(scenes)} Szenen")
        self._set(pid, scenes=scenes, status="szenen", stage="Szenen prüfen und Material wählen", progress=1.0)

    def _run_match(self, pid: str) -> None:
        self._set(pid, status="bildregie", stage="Eigenes Material wird gesichtet", progress=0.1)
        p = self._read(pid)
        scenes = szenen.clean(p.get("scenes"))
        n = szenen.match(scenes, p["material"]["broll"], self._dir(pid) / "work", log=lambda msg: self._log(pid, msg))
        self._log(pid, f"{n} Szenen mit eigenem Material vorgeschlagen")
        self._set(pid, scenes=scenes, status="szenen", progress=1.0,
                  stage=f"{n} Vorschläge aus deinen Aufnahmen prüfen" if n else "Keine passende Stelle in deinen Aufnahmen gefunden")

    def _seconds(self, text: str) -> float:
        return max(2.0, len(text.split()) / WORDS_PER_MIN * 60)

    def _has_camera(self, m: dict) -> bool:
        return m["mode"] == "aufnahme" and bool(m["recordings"]) and all(_probe(r)["has_video"] for r in m["recordings"])

    def _run_auto(self, pid: str) -> None:
        """Alles bis zur Vorschau: Szenenplan, Material, Selbstkontrolle, Ton. Gerendert wird erst nach dem Okay des Users."""
        log = lambda msg: self._log(pid, msg)  # noqa: E731
        p = self.get(pid)
        fresh = not p.get("scenes") or p["scenes_stale"]
        if fresh:
            self._run_scenes(pid)
        p = self._read(pid)
        m, work = p["material"], self._dir(pid) / "work"
        work.mkdir(exist_ok=True)
        scenes = szenen.clean(p["scenes"])
        save = lambda: self._set(pid, scenes=scenes)  # noqa: E731
        self._set(pid, status="bildregie", stage="KI sucht passendes Material", progress=0.02)
        if m["broll"] and any(s["typ"] == "gameplay" and not s["file"] for s in scenes):  # eigenes Material zuerst
            before = {s["id"] for s in scenes if s["file"]}
            szenen.match(scenes, m["broll"], work, log=log)
            scenes = [{**s, "status": "aktiv"} if s["file"] and s["id"] not in before else s for s in scenes]
            save()
        camera = self._has_camera(m)
        filled = material.fill(scenes, work, self._seconds, camera, log=log, progress=self._progress(pid, 0.0, 0.7), save=save)
        if filled:
            self._set(pid, stage="KI prüft ihre Auswahl", progress=0.72)
            self._review(scenes, filled, camera, work, log, self._progress(pid, 0.75, 0.2))
            save()
        missing = sum(1 for s in scenes if not s["file"] and (s["typ"] != "kamera" or not camera))
        log(f"Material fertig: {len(filled)} Szenen gefüllt" + (f", {missing} noch offen" if missing else ""))
        self._find_music(pid, log, fresh)
        self._prepare_sound(pid, "Vorschau fertig")

    def _times(self, p: dict) -> dict[str, tuple[float, float]]:
        return {s["id"]: (s["t0"], s["t1"]) for s in schnitt.state(p, self._dir(p["id"]), self._estimate)["scenes"]}

    def _find_music(self, pid: str, log, fresh: bool = False) -> None:
        """Musikstellen planen und füllen, wenn es noch keine gibt. Ohne Musik geht es auch weiter."""
        p = self._read(pid)
        m, ids = p["material"], {s["id"] for s in p["scenes"]}
        if m.get("music") or not m.get("auto_music", True) or (not fresh and any(ids & set(c["szenen"]) for c in musik.active(p))):
            return
        self._set(pid, status="bildregie", stage="KI sucht Musik", progress=0.95)
        try:
            times = self._times(p)
            self._set(pid, musik=musik.fetch(musik.plan(szenen.clean(p["scenes"]), times), times, set(), log=log))
        except Exception as exc:
            log(f"Musiksuche fehlgeschlagen: {str(exc)[:200]}")

    def _review(self, scenes: list[dict], ids: list[int], camera: bool, work: Path, log, progress=None) -> None:
        """Selbstkontrolle: unpassende Bilder einmal ersetzen; was danach noch zweifelhaft ist, bekommt einen Hinweis."""
        bad = feedback.check(scenes, ids, self._seconds, work, log=log)
        log(f"Selbstkontrolle: {len(ids) - len(bad)} von {len(ids)} Szenen passen" + (f", {len(bad)} werden ausgetauscht" if bad else ""))
        if not bad:
            return
        for b in bad:
            s = scenes[b["szene"]]
            log(f"  Szene {b['szene'] + 1}: {b['problem']}")
            scenes[b["szene"]] = {**s, "suche": b["suche"] or s["suche"], "hinweis": b["problem"]}
        new = material.fill(scenes, work, self._seconds, camera, log=log, progress=progress, only={b["szene"] for b in bad})
        for b in feedback.check(scenes, new, self._seconds, work, log=log):
            scenes[b["szene"]] = {**scenes[b["szene"]], "hinweis": b["problem"]}
        left = sum(1 for b in bad if scenes[b["szene"]]["hinweis"])
        log(f"Ausgetauscht: {len(new)}" + (f", bei {left} Szenen ist die KI noch unsicher" if left else ""))

    def _prepare_sound(self, pid: str, done: str) -> None:
        """Ton für die Vorschau, wenn schon möglich. Sonst bleiben die Zeiten geschätzt und die Meldung sagt, was fehlt."""
        d, p = self._dir(pid), self._read(pid)
        m, stage = p["material"], f"{done}: ansehen, Feedback geben oder rendern"
        try:
            if m["mode"] == "stimme":
                voices.resolve(m.get("voice_id"))
            ready = m["mode"] == "stimme" or (m["mode"] == "aufnahme" and m["recordings"])
        except voices.VoiceError:
            ready, stage = False, f"{done}, noch ohne Ton. Es fehlt die KI-Stimme"
        if m["mode"] == "aufnahme" and not m["recordings"]:
            stage = f"{done}, noch ohne Ton. Es fehlt deine Aufnahme"
        cut = schnitt.load_cut(d / "work", p)
        if ready and (not cut or cut["stale"]):
            try:
                self._cut(p, d, d / "work", lambda msg: self._log(pid, msg))
            except Exception as exc:  # Material und Szenen sind fertig, also Vorschau trotzdem zeigen
                self._log(pid, f"Ton fehlgeschlagen: {exc}")
                self._set(pid, status="vorschau", stage=f"{done}, aber der Ton fehlt", error=str(exc), progress=1.0)
                return
        self._set(pid, status="vorschau", stage=stage, progress=1.0)

    def _run_feedback(self, pid: str) -> None:
        log = lambda msg: self._log(pid, msg)  # noqa: E731
        p = self.get(pid)
        job, m, work = p["feedback_offen"], p["material"], self._dir(pid) / "work"
        work.mkdir(exist_ok=True)
        texts = [n["text"] for n in job["notes"]]
        backup = {"script": json.loads(json.dumps(p["script"])), "scenes": p["scenes"], "musik": p.get("musik") or [],
                  "settings": {**{k: m.get(k, True) for k in feedback.SETTINGS.values()}, "music_volume": m.get("music_volume", 0.12)}}
        entry = {"zeit": datetime.now().isoformat(timespec="seconds"), "bereich": job["area"], "punkte": texts}
        log("Feedback: " + " | ".join(t[:120] for t in texts))
        if job["area"] == "skript":
            self._set(pid, status="skript wird geschrieben", stage="Claude überarbeitet das Skript", progress=0.2)
            style = styles.prompt_block(styles.resolve(p.get("style_id"), "long"), "long")
            script = feedback.revise_script(p["script"], texts, SCRIPT_SCHEMA, style)
            log("Skript überarbeitet")
            self._set(pid, script=script, title=script.get("titel") or p["title"], status="skript", stage="Skript überarbeitet, bitte noch einmal ansehen", progress=1.0,
                      vor_feedback=backup, feedback=[*(p.get("feedback") or []), entry][-30:], feedback_offen=None)
            return
        self._set(pid, status="bildregie", stage="KI plant die Änderungen", progress=0.1)
        text_ok = not (m["mode"] == "aufnahme" and m["recordings"])
        times = self._times(p)
        res = feedback.interpret(p["scenes"], {k: v[0] for k, v in times.items()}, job["notes"], text_ok, p)
        script = json.loads(json.dumps(p["script"]))
        scenes, want, changed = feedback.apply(res, p["scenes"], script, text_ok)
        settings = {feedback.SETTINGS[e["name"]]: bool(e["an"]) for e in res.get("einstellungen") or [] if e["name"] in feedback.SETTINGS}
        if res.get("musik_lautstaerke"):
            settings["music_volume"] = round(max(0.02, min(0.5, float(res["musik_lautstaerke"]))), 3)
        answer = (res.get("antwort") or "").strip()
        cues, songs = (p.get("musik") or [], []) if m.get("music") else feedback.apply_music(res, p["scenes"], p.get("musik") or [])
        before = {c["id"]: c["file"] for c in p.get("musik") or []}
        if want:
            self._set(pid, stage=f"Neues Material für {len(want)} {'Szene' if len(want) == 1 else 'Szenen'}", progress=0.25)
            ids = {i for i, s in enumerate(scenes) if s["id"] in want}
            camera = self._has_camera(m)
            new = material.fill(scenes, work, self._seconds, camera, log=log, progress=self._progress(pid, 0.25, 0.45), only=ids)
            self._set(pid, stage="KI prüft ihre Auswahl", progress=0.75)
            for b in feedback.check(scenes, new, self._seconds, work, log=log):
                scenes[b["szene"]] = {**scenes[b["szene"]], "hinweis": b["problem"]}
            failed = sorted(i + 1 for i in ids - set(new))
            if failed:
                answer += f" Für Szene {', '.join(map(str, failed))} habe ich kein besseres Material gefunden, dort bleibt alles wie es war."
        if songs:
            self._set(pid, stage="KI sucht andere Musik", progress=0.8)
            new = []
            try:
                new = musik.fetch(songs, times, {c["quelle_url"].split("v=")[-1][:11] for c in p.get("musik") or []}, log=log)
            except Exception as exc:
                log(f"Musiksuche fehlgeschlagen: {str(exc)[:200]}")
            got = {c["id"] for c in new}
            cues = [c for c in cues if c["id"] not in got] + new
            if len(new) < len(songs):
                answer += f" Bei {len(songs) - len(new)} Musikstelle{'n' if len(songs) - len(new) > 1 else ''} habe ich nichts Passendes gefunden, dort bleibt es wie bisher."
        entry["musik"] = before != {c["id"]: c["file"] for c in cues} or "music_volume" in settings or "auto_music" in settings
        entry.update(antwort=answer, szenen=[i + 1 for i, s in enumerate(scenes) if s["id"] in changed])
        log(f"Feedback umgesetzt: {len(changed)} Szenen geändert")
        self._set(pid, scenes=scenes, script=script, musik=cues, material={**m, **settings}, vor_feedback=backup, feedback=[*(p.get("feedback") or []), entry][-30:],
                  feedback_offen=None)
        if settings.get("auto_music"):
            self._find_music(pid, log)
        self._prepare_sound(pid, "Feedback umgesetzt")

    # ---------------- 2+3+4) Produktion
    def _cut(self, p: dict, d: Path, work: Path, log):
        """Tonschnitt: Stimme/Aufnahme → Schnittliste, Wortzeiten, Kapitel, gepegelter Ton. Wird fürs Studio gemerkt."""
        mode, visual_src = p["material"]["mode"], None
        if mode == "stimme":
            timeline, words, chapters, audio = self._from_voice(p, d, work, log)
        elif mode == "probe":
            timeline, words, chapters, total = self._estimate(p)
            log("Probeschnitt ohne Stimme: Zeiten sind geschätzt")
            return timeline, words, chapters, np.zeros((int(total * AUDIO_SR), 2), np.float32), None
        else:
            timeline, words, chapters, audio, visual_src = self._from_recordings(p, d, work, log)
        audio = level_audio(audio)
        write_wav(work / "stimme.wav", audio)
        schnitt.save_cut(work, p, words, chapters, timeline, len(audio) / AUDIO_SR, visual_src)
        return timeline, words, chapters, audio, visual_src

    def _run_cut(self, pid: str) -> None:
        d = self._dir(pid)
        p = self._read(pid)
        work = d / "work"
        work.mkdir(exist_ok=True)
        _, _, _, audio, _ = self._cut(p, d, work, lambda msg: self._log(pid, msg))
        self._log(pid, f"Ton geschnitten: {_fmt_ts(len(audio) / AUDIO_SR)}")
        self._set(pid, status="vorschau", stage="Ton fertig, Vorschau im Studio ansehen", progress=1.0)

    def _run_produce(self, pid: str) -> None:
        d = self._dir(pid)
        p = self._read(pid)
        m = p["material"]
        log = lambda msg: self._log(pid, msg)  # noqa: E731
        work = d / "work"
        work.mkdir(exist_ok=True)
        style = styles.resolve(p.get("style_id"), "long")
        timeline, words_out, chapters, audio, visual_src = self._cut(p, d, work, log)

        total = len(audio) / AUDIO_SR
        log(f"Schnittliste: {len(timeline)} Abschnitte, Gesamtlänge {_fmt_ts(total)}")
        self._set(pid, status="rendert", stage="Bild wird gerendert", progress=0.6)

        # Ton
        audio_wav = work / "ton.wav"
        scenes = szenen.clean(p.get("scenes"))
        placed = szenen.place(scenes, words_out, total)
        audio = broll.mix_audio(audio, szenen.sound_entries(placed), AUDIO_SR, log=log)
        if m.get("music"):
            audio = szenen.add_music(audio, m["music"], float(m.get("music_volume") or 0), AUDIO_SR, log=log)
        songs = musik.schedule(musik.active(p), placed)
        if songs:
            audio = szenen.duck(audio, musik.bed(songs, len(audio), AUDIO_SR, log=log), float(m.get("music_volume") or 0), AUDIO_SR)
            log(f"Musik: {len(songs)} Stücke")
        write_wav(audio_wav, audio)

        # Bild
        progress = self._progress(pid, 0.6, 0.2)
        missing_visuals, shots, files = 0, [], []
        if placed:
            if len(placed) < len(scenes):
                log(f"{len(scenes) - len(placed)} Szenen entfallen (Text nicht gesprochen oder zu kurz)")
            missing_visuals = sum(1 for s in placed if s["typ"] != "kamera" and not szenen.has_material(s))
            if missing_visuals:
                log(f"{missing_visuals} von {len(placed)} Szenen haben kein (bestätigtes) Material")
            shots = szenen.shots(placed, total, schnitt.cameras(timeline, visual_src), m["broll"], schnitt.zoom_of(p, style), probe=m["mode"] == "probe")
            files = szenen.render(shots, work / "szenen", log=log, progress=progress)
        else:
            files = [work / "bild.mp4"]
            self._render_visuals(timeline, visual_src, m["broll"], work, files[0], total, log, progress)
            shots = [{"frames": round(total * FPS)}]

        # Grafiken: Kapitelkarten + Einblendungen der Szenen
        overlays, cards = [], schnitt.cards(p, chapters)
        if m.get("graphics", True) and grafik.available():
            self._set(pid, stage="Grafiken werden gerendert", progress=0.8)
            items = grafik.schedule(placed, cards, words_out, total, log=log)
            overlays = grafik.render_all(items, log=log)
            log(f"Grafiken: {len(overlays)} von {len(items)}")
        elif m.get("graphics", True):
            log("Grafiken übersprungen: HyperFrames ist nicht installiert (einmalig „npm ci“ in cadence/grafik)")

        # Endmontage mit Untertiteln; einfache Kapitel-Einblendungen, falls es keine Kapitelkarten gibt
        titles = []
        if cards and not any(o["grafik"]["vorlage"] == "kapitel" for o in overlays):
            titles = [{"title": c["title"], "start": c["start"] + 0.2, "end": c["start"] + 3.4} for c in cards]
        self._set(pid, stage="Endmontage: Bild, Ton, Untertitel", progress=0.85)
        parts = schnitt.pieces(shots, files, placed, [(o["t0"], o["t1"]) for o in overlays] + [(t["start"], t["end"]) for t in titles])
        out = d / "video.mp4"
        schnitt.montage(parts, words_out if m.get("subtitles", True) else [], titles, overlays, schnitt.sub_style(style), audio_wav, work, out,
                        log=log, progress=self._progress(pid, 0.85, 0.13))

        # Export-Texte
        script = p["script"]
        chap_lines = [f"{_fmt_ts(c['start'] if i else 0)} {c['title']}" for i, c in enumerate(chapters)]
        tags = script.get("tags", [])[:15]
        description = script.get("beschreibung", "").strip()
        if len(chapters) >= 3:
            description += "\n\nKapitel:\n" + "\n".join(chap_lines)
        if songs:
            description += "\n\nMusik:\n" + "\n".join(musik.credits(songs))
        description += "\n\n" + " ".join(f"#{t.replace(' ', '')}" for t in tags[:3])
        thumb = d / "thumbnail.jpg"
        _ffmpeg(["-ss", f"{min(total * 0.15, 30):.1f}", "-i", str(out), "-frames:v", "1", "-q:v", "3", str(thumb)])
        output = {"video": "video.mp4", "thumbnail": "thumbnail.jpg", "duration": round(total, 1),
                  "chapters": chap_lines, "title": script.get("titel"), "description": description.strip(),
                  "tags": tags, "thumbnail_text": script.get("thumbnail_text"), "rendered_at": int(time.time()),
                  "missing": p.get("missing_sentences", []) if m["mode"] == "aufnahme" else [],
                  "missing_visuals": missing_visuals, "probe": m["mode"] == "probe",
                  "sources": sorted({f"{s['quelle_kanal']} – {s['quelle_url']}" for s in placed if s["quelle_url"] and szenen.has_material(s)}
                                    | {f"Musik: {c['quelle_titel']} – {c['quelle_kanal']} – {c['quelle_url']}{'' if c['frei'] else ' (Freigabe unklar)'}" for c in songs})}
        accounts.write_json(d / "metadaten.json", output)
        schnitt.save_rendered(work, p, scenes)
        log(f"Fertig: {_fmt_ts(total)} Video, {len(chapters)} Kapitel")
        self._set(pid, output=output, status="fertig", stage="Video fertig", progress=1.0)

    # ---- Geschätzte Zeiten: Probeschnitt und Studio, solange es keinen Ton gibt
    def _estimate(self, p: dict):
        words, marks, total = szenen.fake_words(script_sentences(p["script"]), WORDS_PER_MIN)
        if not words:
            raise ProjectError("Das Skript ist noch leer.")
        titles = [c["titel"] for c in p["script"]["kapitel"]]
        chapters = [{"title": titles[c["chapter"]] if c["chapter"] < len(titles) else "Teil", "start": c["start"]} for c in marks]
        timeline = [{"start": a["start"], "end": b["start"] if b else total, "chapter": i}
                    for i, (a, b) in enumerate(zip(marks, marks[1:] + [None]))]
        return timeline, words, chapters, total

    # ---- Variante KI-Stimme
    def _from_voice(self, p: dict, d: Path, work: Path, log):
        script, m = p["script"], p["material"]
        blocks = [{"chapter": 0, "title": "Intro", "text": script.get("hook", "")}] if script.get("hook") else []
        for ci, ch in enumerate(script["kapitel"]):
            for si, sec in enumerate(ch["abschnitte"]):
                blocks.append({"chapter": ci, "title": ch["titel"], "text": sec["text"]})
        blocks = [b for b in blocks if b["text"].strip()]
        tts_dir = work / "stimme"
        voices.resolve(m.get("voice_id"))  # fehlende/ungültige Stimme gleich melden
        # Jeder Abschnitt hat eine eigene Datei nach Stimme + Text: Nach einer Textänderung wird nur er neu gesprochen (spart Guthaben)
        base = json.dumps([m.get("voice_id"), accounts.load_settings()["elevenlabs"]], ensure_ascii=False)
        items = []
        for i, b in enumerate(blocks):
            name = hashlib.sha1(f"{base}{b['text']}".encode()).hexdigest()[:16]
            items.append({"id": f"b{i:03d}", "text": b["text"], "out": str(tts_dir / f"{name}.wav"),
                          "prev": blocks[i - 1]["text"] if i else None, "next": blocks[i + 1]["text"] if i + 1 < len(blocks) else None})
        digest = hashlib.sha1("".join(it["out"] for it in items).encode()).hexdigest()
        todo = list({it["out"]: it for it in items if not Path(it["out"]).exists()}.values())
        if todo:
            self._set(p["id"], status="stimme", progress=0.05, stage="ElevenLabs spricht das Skript")
            voices.synthesize(todo, m.get("voice_id"), tts_dir, log=log, progress=self._progress(p["id"], 0.05, 0.4))
        if p.get("tts_hash") != digest or todo:
            (work / "stimme_transkript.json").unlink(missing_ok=True)  # gehört zur alten Stimme
            self._set(p["id"], tts_hash=digest)
        # Zusammensetzen mit Pausen
        parts, timeline, chapters, t = [], [], [], 0.0
        last_ch = None
        for it, b in zip(items, blocks):
            a = read_audio(Path(it["out"]), 0, 10_000)
            if b["chapter"] != last_ch:
                if last_ch is not None:
                    gap = np.zeros((int(AUDIO_SR * 0.7), 2), np.float32)
                    parts.append(gap)
                    t += len(gap) / AUDIO_SR
                chapters.append({"title": p["script"]["kapitel"][b["chapter"]]["titel"] if script["kapitel"] else b["title"], "start": t})
                last_ch = b["chapter"]
            timeline.append({"start": t, "end": t + len(a) / AUDIO_SR, "chapter": b["chapter"]})
            parts.append(a)
            t += len(a) / AUDIO_SR
            gap = np.zeros((int(AUDIO_SR * 0.3), 2), np.float32)
            parts.append(gap)
            t += len(gap) / AUDIO_SR
        audio = np.concatenate(parts) if parts else np.zeros((AUDIO_SR, 2), np.float32)
        # Wortzeiten für Untertitel: erzeugten Ton transkribieren
        self._set(p["id"], status="transkribiert", stage="Untertitel werden erstellt", progress=0.5)
        wav = work / "stimme_gesamt.wav"
        write_wav(wav, audio)
        tr = transcribe(wav, work / "stimme_transkript.json", log=log)
        words = [w for s in tr["segments"] for w in s["words"]]
        return timeline, words, chapters, audio

    # ---- Variante eigene Aufnahme
    def _from_recordings(self, p: dict, d: Path, work: Path, log):
        m = p["material"]
        recs = m["recordings"]
        transcripts, rec_words = [], []
        self._set(p["id"], status="transkribiert", stage="Aufnahmen werden transkribiert", progress=0.05)
        for i, r in enumerate(recs):
            log(f"Transkribiere Aufnahme {i + 1}/{len(recs)}: {Path(r).name}")
            tr = transcribe(Path(r), _transcript_path(work, r, m.get("analysis_track")), log=log, track=m.get("analysis_track"),
                            progress=self._progress(p["id"], 0.05 + 0.35 * i / len(recs), 0.35 / len(recs)))
            transcripts.append(tr)
            rec_words.append([w for s in tr["segments"] for w in s["words"]])

        self._set(p["id"], status="schneidet", stage="Aufnahme wird mit dem Skript abgeglichen", progress=0.42)
        if m.get("cut_mode", "skript") == "skript":
            sentences = script_sentences(p["script"])
            found, missing = align(sentences, rec_words)
            log(f"Abgleich: {len(found)}/{len(sentences)} Skriptsätze gefunden, {len(missing)} fehlen")
            for s in missing[:10]:
                log(f"  fehlt: {s['text'][:90]}")
            self._set(p["id"], missing_sentences=[s["text"] for s in missing])
            spans = [dict(f, chapter=f["chapter"]) for f in found]
            if not spans:
                raise ProjectError("Kein Skriptsatz in der Aufnahme gefunden. Passt die Aufnahme zum Skript? "
                                   "Sonst Schnittmodus „frei“ wählen.")
        else:
            spans = free_segments(rec_words, transcripts)
            log(f"Freier Schnitt: {len(spans)} Sätze behalten (Wiederholungen entfernt)")
        ranges = spans_to_ranges(spans, rec_words)

        # Ton zusammensetzen – Längen auf Bildraster runden, damit Bild und Ton synchron bleiben
        parts, timeline, words_out, chapters, t = [], [], [], [], 0.0
        last_ch = None
        fade = int(AUDIO_SR * 0.008)
        ramp = np.linspace(0, 1, fade, dtype=np.float32)[:, None]
        for r in ranges:
            n_frames = max(1, round((r["end"] - r["start"]) * FPS))
            dur = n_frames / FPS
            a = read_audio(Path(recs[r["rec"]]), r["start"], r["start"] + dur, track=m.get("render_track"))
            need = int(round(dur * AUDIO_SR))
            a = a[:need] if len(a) >= need else np.concatenate([a, np.zeros((need - len(a), 2), np.float32)])
            if len(a) > 2 * fade:
                a[:fade] *= ramp
                a[-fade:] *= ramp[::-1]
            if r["chapter"] != last_ch:
                titles = [c["titel"] for c in p["script"]["kapitel"]]
                chapters.append({"title": titles[r["chapter"]] if r["chapter"] < len(titles) else "Teil", "start": t})
                last_ch = r["chapter"]
            for w in rec_words[r["rec"]]:
                if w["start"] >= r["start"] and w["end"] <= r["start"] + dur + 0.05:
                    words_out.append({**w, "start": w["start"] - r["start"] + t, "end": w["end"] - r["start"] + t})
            timeline.append({"rec": r["rec"], "src_start": r["start"], "frames": n_frames, "start": t, "end": t + dur,
                             "chapter": r["chapter"]})
            parts.append(a)
            t += dur
        audio = np.concatenate(parts)
        visual = [r for r in recs]
        has_video = [_probe(r)["has_video"] for r in recs]
        return timeline, words_out, chapters, audio, (visual if all(has_video) else None)

    # ---- Bild
    def _render_visuals(self, timeline, visual_src, broll, work: Path, out: Path, total: float, log, progress) -> None:
        from .config import video_encoder

        seg_dir = work / "segmente"
        shutil.rmtree(seg_dir, ignore_errors=True)
        seg_dir.mkdir()
        enc = video_encoder()
        listing = []
        if visual_src:
            log(f"Schneide {len(timeline)} Bildabschnitte aus der Aufnahme …")
            for i, seg in enumerate(timeline):
                f = seg_dir / f"s{i:05d}.mp4"
                _ffmpeg(["-ss", f"{seg['src_start']:.3f}", "-i", visual_src[seg["rec"]], "-an", "-vf", VF_FIT,
                         "-frames:v", str(seg["frames"]), *enc, "-pix_fmt", "yuv420p", str(f)], timeout=300)
                listing.append(f)
                progress((i + 1) / len(timeline))
        else:
            # KI-Stimme oder reine Tonaufnahme: B-Roll pro Abschnitt, sonst ruhiger Hintergrund
            durations = [_probe(b)["duration"] for b in broll]
            pos = [0.0] * len(broll)
            spans = []
            prev = 0.0
            for seg in timeline:  # Lücken (Pausen) dem Abschnitt davor zuschlagen
                spans.append((prev, seg["end"]))
                prev = seg["end"]
            if spans:
                spans[-1] = (spans[-1][0], total)
            log(f"Erzeuge {len(spans)} Bildabschnitte {'aus B-Roll' if broll else '(Hintergrund)'} …")
            for i, (a, b) in enumerate(spans):
                frames = max(1, round(b * FPS) - round(a * FPS))
                f = seg_dir / f"s{i:05d}.mp4"
                if broll:
                    k = i % len(broll)
                    dur = frames / FPS
                    start = pos[k] if pos[k] + dur < durations[k] else 0.0
                    pos[k] = start + dur + 7.0  # nächstes Mal ein anderes Stück zeigen
                    _ffmpeg(["-ss", f"{start:.2f}", "-i", broll[k], "-an", "-vf", VF_FIT, "-frames:v", str(frames),
                             *enc, "-pix_fmt", "yuv420p", str(f)], timeout=300)
                else:
                    _ffmpeg(["-f", "lavfi", "-i", f"color=c=0x111420:s={W}x{H}:r={FPS}", "-vf",
                             f"drawbox=x=0:y=ih*0.55:w=iw:h=ih*0.45:color=0x1a1e2e@1:t=fill,setsar=1",
                             "-frames:v", str(frames), *enc, "-pix_fmt", "yuv420p", str(f)], timeout=300)
                listing.append(f)
                progress((i + 1) / len(spans))
        lst = work / "segmente.txt"
        lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in listing), encoding="utf-8")
        _ffmpeg(["-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(out)], timeout=600)
