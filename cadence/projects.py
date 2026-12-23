"""Long-Form-Pipeline: Video-Idee → Skript → Aufnahme oder KI-Stimme → automatisch geschnittenes Video.

Ablauf eines Projekts (data/projects/<id>/):
1. Idee → Skript: Claude schreibt Titel, Hook, Kapitel mit Abschnitten, Beschreibung und Tags,
   angelehnt an das Stilprofil. Das Skript ist danach in der Oberfläche frei bearbeitbar.
2. Material:
   - „aufnahme“: eigene Aufnahme(n), in denen das Skript gesprochen wird. Versprecher und Wiederholungen
     sind ausdrücklich erlaubt.
   - „stimme“: Die KI-Stimme (optional Stimmklon) spricht das Skript.
   Optional B-Roll (z. B. Gameplay) als Bild, wenn es kein Kamerabild gibt.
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

from . import accounts, config, llm, styles, subtitles, voices
from .render import AUDIO_SR, level_audio, read_audio, write_wav
from .transcribe import transcribe

PROJECTS_DIR = config.DATA_DIR / "projects"
W, H, FPS = 1920, 1080, 30
WORDS_PER_MIN = 140  # gesprochenes Deutsch, ruhiges YouTube-Tempo
RUNNING = {"skript wird geschrieben", "stimme", "transkribiert", "schneidet", "rendert", "wartet"}

SCRIPT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["titel", "hook", "kapitel", "beschreibung", "tags", "thumbnail_text"],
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
        return p

    # ---------------- Aktionen
    def create(self, idea: str, target_minutes: float = 8, style_id: str | None = None, title: str | None = None) -> dict:
        idea = (idea or "").strip()
        if len(idea) < 10:
            raise ProjectError("Bitte die Video-Idee etwas genauer beschreiben (mindestens ein Satz).")
        pid = uuid.uuid4().hex[:10]
        (PROJECTS_DIR / pid).mkdir(parents=True)
        p = {
            "id": pid, "title": (title or idea[:60]).strip(), "idea": idea,
            "target_minutes": max(1.0, min(float(target_minutes), 60.0)), "style_id": styles.fix_choice(style_id, "long"),
            "status": "wartet", "stage": "Skript wird vorbereitet", "progress": 0.0, "error": None,
            "created": datetime.now().isoformat(timespec="seconds"), "script": None,
            "material": {"mode": "aufnahme", "recordings": [], "broll": [], "voice_id": None, "subtitles": True,
                         "chapter_titles": True, "cut_mode": "skript", "analysis_track": None, "render_track": None},
            "output": None, "log": [],
        }
        self._write(p)
        self.tasks.put((pid, "script"))
        return p

    def regenerate_script(self, pid: str) -> None:
        self._set(pid, status="wartet", stage="Skript wird neu geschrieben", error=None)
        self.tasks.put((pid, "script"))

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
                           "analysis_track", "render_track"}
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
            for k in ("title", "target_minutes", "idea"):
                if k in patch:
                    p[k] = patch[k]
            return self._write(p)

    def produce(self, pid: str) -> None:
        p = self.get(pid)
        if not p.get("script"):
            raise ProjectError("Es gibt noch kein Skript.")
        m = p["material"]
        if m["mode"] == "aufnahme" and not m["recordings"]:
            raise ProjectError("Bitte mindestens eine Aufnahme auswählen – oder auf „KI-Stimme“ umstellen.")
        for f in m["recordings"] + m["broll"]:
            if not Path(f).is_file():
                raise ProjectError(f"Datei nicht gefunden: {f}")
        self._set(pid, status="wartet", stage="In der Warteschlange", error=None, progress=0.0)
        self.tasks.put((pid, "produce"))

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
                                      words=int(p["target_minutes"] * WORDS_PER_MIN), extra="",
                                      style=styles.prompt_block(style, "long"))
        script = llm.ask("claude", prompt, SCRIPT_SCHEMA)
        words = len(" ".join([script.get("hook", "")] + [s["text"] for c in script["kapitel"] for s in c["abschnitte"]]).split())
        self._log(pid, f"Skript fertig: {len(script['kapitel'])} Kapitel, {words} Wörter (≈ {words / WORDS_PER_MIN:.1f} min)")
        self._set(pid, script=script, title=script.get("titel") or p["title"], status="skript",
                  stage="Skript prüfen, dann Material wählen", progress=1.0, tts_hash=None)

    # ---------------- 2+3+4) Produktion
    def _run_produce(self, pid: str) -> None:
        d = self._dir(pid)
        p = self._read(pid)
        m = p["material"]
        log = lambda msg: self._log(pid, msg)  # noqa: E731
        work = d / "work"
        work.mkdir(exist_ok=True)
        style = styles.resolve(p.get("style_id"), "long")

        if m["mode"] == "stimme":
            timeline, words_out, chapters, audio = self._from_voice(p, d, work, log)
            visual_src = None
        else:
            timeline, words_out, chapters, audio, visual_src = self._from_recordings(p, d, work, log)

        total = len(audio) / AUDIO_SR
        log(f"Schnittliste: {len(timeline)} Abschnitte, Gesamtlänge {_fmt_ts(total)}")
        self._set(pid, status="rendert", stage="Video wird gerendert", progress=0.6)

        # Ton
        audio_wav = work / "ton.wav"
        write_wav(audio_wav, level_audio(audio))

        # Bild
        video_tmp = work / "bild.mp4"
        self._render_visuals(timeline, visual_src, m["broll"], work, video_tmp, total, log,
                             self._progress(pid, 0.6, 0.3))

        # Untertitel + Kapitel-Einblendungen
        events = []
        if m.get("chapter_titles", True):
            for ch in chapters[1:] if len(chapters) > 1 else []:
                events.append(subtitles.title_event(ch["title"], ch["start"] + 0.2, ch["start"] + 3.4, W, H))
        ass = work / "untertitel.ass"
        sub_style = dict((style or {}).get("subtitles") or {})
        sub_style.setdefault("position", "unten")
        if sub_style.get("position") == "mitte":
            sub_style["position"] = "unten"  # im Querformat stören Untertitel in der Mitte
        subtitles.write_ass(words_out if m.get("subtitles", True) else [], 0, total + 1, ass, layout="fit",
                            style={**sub_style, "words": min(int(sub_style.get("words", 4) or 4) + 2, 7), "size": "klein"},
                            width=W, height=H, extra_events=events)

        out = d / "video.mp4"
        log("Endmontage: Bild, Ton, Untertitel …")
        from .config import video_encoder
        _ffmpeg(["-i", str(video_tmp), "-i", str(audio_wav), "-map", "0:v", "-map", "1:a",
                 "-vf", f"ass={ass.name}{subtitles.fontsdir_option()}", *video_encoder(), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                 "-shortest", "-movflags", "+faststart", str(out)], cwd=work, timeout=max(600, total * 3))

        # Export-Texte
        script = p["script"]
        chap_lines = [f"{_fmt_ts(c['start'] if i else 0)} {c['title']}" for i, c in enumerate(chapters)]
        tags = script.get("tags", [])[:15]
        description = script.get("beschreibung", "").strip()
        if len(chapters) >= 3:
            description += "\n\nKapitel:\n" + "\n".join(chap_lines)
        description += "\n\n" + " ".join(f"#{t.replace(' ', '')}" for t in tags[:3])
        thumb = d / "thumbnail.jpg"
        _ffmpeg(["-ss", f"{min(total * 0.15, 30):.1f}", "-i", str(out), "-frames:v", "1", "-q:v", "3", str(thumb)])
        output = {"video": "video.mp4", "thumbnail": "thumbnail.jpg", "duration": round(total, 1),
                  "chapters": chap_lines, "title": script.get("titel"), "description": description.strip(),
                  "tags": tags, "thumbnail_text": script.get("thumbnail_text"), "rendered_at": int(time.time()),
                  "missing": p.get("missing_sentences", [])}
        accounts.write_json(d / "metadaten.json", output)
        log(f"Fertig: {_fmt_ts(total)} Video, {len(chapters)} Kapitel")
        self._set(pid, output=output, status="fertig", stage="Video fertig", progress=1.0)

    # ---- Variante KI-Stimme
    def _from_voice(self, p: dict, d: Path, work: Path, log):
        script, m = p["script"], p["material"]
        blocks = [{"chapter": 0, "title": "Intro", "text": script.get("hook", "")}] if script.get("hook") else []
        for ci, ch in enumerate(script["kapitel"]):
            for si, sec in enumerate(ch["abschnitte"]):
                blocks.append({"chapter": ci, "title": ch["titel"], "text": sec["text"]})
        blocks = [b for b in blocks if b["text"].strip()]
        tts_dir = work / "stimme"
        provider_now, _ = voices.resolve(m.get("voice_id"))
        key = json.dumps([m.get("voice_id"), accounts.load_settings().get(provider_now), [b["text"] for b in blocks]],
                         ensure_ascii=False)
        items = [{"id": f"b{i:03d}", "text": b["text"], "out": str(tts_dir / f"b{i:03d}.wav")} for i, b in enumerate(blocks)]
        digest = hashlib.sha1(key.encode("utf-8")).hexdigest()
        if p.get("tts_hash") != digest or not all(Path(it["out"]).exists() for it in items):
            shutil.rmtree(tts_dir, ignore_errors=True)
            provider, _ = voices.resolve(m.get("voice_id"))
            self._set(p["id"], status="stimme", progress=0.05,
                      stage=f"{'ElevenLabs' if provider == 'elevenlabs' else 'KI-Stimme'} spricht das Skript")
            voices.synthesize(items, m.get("voice_id"), tts_dir, log=log, progress=self._progress(p["id"], 0.05, 0.4))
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
            tr = transcribe(Path(r), work / f"transkript_{i}.json", log=log, track=m.get("analysis_track"),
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
