"""Long-Form-Studio: gemerkter Tonschnitt, Zustand für die Live-Vorschau und Endmontage in Teilen.

- `work/schnitt.json` + `work/stimme.wav`: Ergebnis des Tonschnitts (Wortzeiten, Kapitel, Schnittliste). Damit kennt das
  Studio die echten Zeiten; ohne Tonschnitt schätzt es sie wie der Probeschnitt.
- `state`: alles, was die Vorschau im Browser braucht. Einstellungen und Grafik-Zeiten kommen aus denselben Funktionen
  wie beim Rendern (szenen.place/shots, grafik.schedule), damit beides übereinstimmt.
- `montage`: setzt das Video aus Teilen (je eine oder mehrere ganze Szenen) mit Untertiteln und Grafiken zusammen. Unveränderte
  Teile kommen aus `work/teile/`; nach dem Tausch einer Szene wird nur ihr Teil neu kodiert.
- `split` / `merge`: Szenen teilen und verbinden.
"""
from __future__ import annotations

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import accounts, config, grafik, musik, styles, subtitles, szenen

W, H, FPS = szenen.W, szenen.H, szenen.FPS
MIN_WORDS = 3            # so viele Wörter braucht jede Hälfte beim Teilen
LOOK_KEYS = ("subtitles", "chapter_titles", "graphics", "zooms", "music", "music_volume", "mode")


# ---------------------------------------------------------------- Tonschnitt merken

def _source_key(p: dict) -> str:
    """Wovon der Ton abhängt. Ändert sich etwas, ist der gemerkte Schnitt veraltet."""
    m, s = p["material"], p["script"]
    text = [s.get("hook", ""), [[a["text"] for a in c["abschnitte"]] for c in s["kapitel"]]]
    own = [m["recordings"], m.get("cut_mode"), m.get("analysis_track"), m.get("render_track")] if m["mode"] == "aufnahme" else [m.get("voice_id")]
    return hashlib.sha1(json.dumps([m["mode"], text, own]).encode()).hexdigest()[:16]


def save_cut(work: Path, p: dict, words: list[dict], chapters: list[dict], timeline: list[dict], total: float, visual: list[str] | None) -> None:
    accounts.write_json(work / "schnitt.json", {
        "key": _source_key(p), "mode": p["material"]["mode"], "chapters": chapters, "total": total, "visual": visual, "timeline": timeline,
        "words": [{"word": w["word"], "start": round(float(w["start"]), 3), "end": round(float(w["end"]), 3)} for w in words]})


def load_cut(work: Path, p: dict) -> dict | None:
    cut = accounts.read_json(work / "schnitt.json")
    ok = cut and cut["mode"] == p["material"]["mode"] != "probe" and (work / "stimme.wav").is_file()
    return {**cut, "stale": cut["key"] != _source_key(p)} if ok else None


def cameras(timeline: list[dict], visual: list[str] | None) -> list[dict] | None:
    return [{**t, "file": visual[t["rec"]]} for t in timeline] if visual else None


def zoom_of(p: dict, style: dict | None) -> float:
    return 1 + int(((style or {}).get("schnitt") or {}).get("zoom_staerke") or 8) / 100 if p["material"].get("zooms", True) else 1.0


def cards(p: dict, chapters: list[dict]) -> list[dict]:
    """Kapitelkarten ab dem zweiten Kapitel."""
    if not p["material"].get("chapter_titles", True):
        return []
    return [{"nr": i + 1, "title": c["title"], "start": c["start"]} for i, c in enumerate(chapters)][1:]


def sub_style(style: dict | None) -> dict:
    s = dict((style or {}).get("subtitles") or {})
    if s.get("position", "mitte") == "mitte":
        s["position"] = "unten"  # im Querformat stören Untertitel in der Mitte
    return {**s, "words": min(int(s.get("words", 4) or 4) + 2, 7), "size": "klein"}


# ---------------------------------------------------------------- Was hat sich seit dem letzten Rendern geändert?

def _sig(s: dict) -> str:
    key = [s[k] for k in ("text", "typ", "file", "src_start", "volume", "status", "grafik")]
    return hashlib.sha1(json.dumps(key, sort_keys=True).encode()).hexdigest()[:12]


def _look_sig(p: dict) -> list:
    cues = [[c["file"], c["szenen"]] for c in musik.active(p)]
    return [p.get("style_id"), *(p["material"].get(k) for k in LOOK_KEYS), *([cues] if cues else [])]


def save_rendered(work: Path, p: dict, scenes: list[dict]) -> None:
    accounts.write_json(work / "gerendert.json", {"scenes": {s["id"]: _sig(s) for s in scenes}, "look": _look_sig(p), "key": _source_key(p)})


# ---------------------------------------------------------------- Zustand für das Studio

def state(p: dict, d: Path, estimate) -> dict:
    """estimate(p) → (Schnittliste, Wörter, Kapitel, Länge): geschätzte Zeiten, solange es keinen Ton gibt."""
    work, m = d / "work", p["material"]
    scenes = szenen.clean(p.get("scenes"))
    style = styles.resolve(p.get("style_id"), "long")
    cut = load_cut(work, p)
    if cut:
        words, chapters, total = cut["words"], cut["chapters"], cut["total"]
        cams = cameras(cut["timeline"], [f for f in cut["visual"]] if cut["visual"] and all(Path(f).is_file() for f in cut["visual"]) else None)
    else:
        _, words, chapters, total = estimate(p)
        cams = None
    placed = szenen.place(scenes, words, total)
    shots, f = [], 0
    for s in szenen.shots(placed, total, cams, [b for b in m["broll"] if Path(b).is_file()], zoom_of(p, style)):
        shots.append({**s, "t0": f / FPS, "t1": (f + s["frames"]) / FPS})
        f += s["frames"]
    notes: list[str] = []
    items = grafik.schedule(placed, cards(p, chapters), words, total, log=notes.append)
    if not m.get("graphics", True):  # Kapitel erscheinen dann als einfacher Text
        items = [i for i in items if i["grafik"]["vorlage"] == "kapitel"]
    look = sub_style(style)
    old = accounts.read_json(work / "gerendert.json") if p.get("output") else None
    return {
        "total": total, "estimated": not cut, "stale": bool(cut and cut["stale"]),
        "audio": f"/api/projects/{p['id']}/studio/ton?v={(work / 'stimme.wav').stat().st_mtime_ns}" if cut else None,
        "scenes": [{"id": s["id"], "t0": s["t0"], "t1": s["t1"]} for s in placed],
        "shots": shots, "chapters": chapters, "words": words if m.get("subtitles", True) else [], "graphics": items,
        "notes": [n.strip() for n in notes],
        "music": [{"id": c["id"], "t0": c["t0"], "t1": c["t1"], "url": f"/api/projects/{p['id']}/musik/{c['id']}?v={Path(c['file']).stem}"}
                  for c in musik.schedule(musik.active(p), placed)],
        "lengths": {f: szenen.duration(f) for f in {s["file"] for s in scenes if s["file"] and s["typ"] != "bild" and Path(s["file"]).is_file()}},
        "look": {"words": look["words"], "anim": look.get("animation") or "jump", "highlight": look.get("highlight") or "#FFE600",
                 "uppercase": bool(look.get("uppercase")), "size": subtitles._base_size(look) / H,
                 "y": subtitles._y_for("fit", look["position"], H) / H},
        "changed": [s["id"] for s in scenes if old["scenes"].get(s["id"]) != _sig(s)] if old else None,
        "look_changed": bool(old) and (old["look"] != _look_sig(p) or old["key"] != _source_key(p)),
    }


# ---------------------------------------------------------------- Szenen teilen und verbinden

def split(scenes: list[dict], sid: str, word: int, offset: float) -> list[dict]:
    """Szene vor dem Wort Nr. `word` teilen. offset: Sekunden vom Szenenanfang, damit das Bild ohne Sprung weiterläuft."""
    i = _index(scenes, sid)
    s, parts = scenes[i], scenes[i]["text"].split()
    if not MIN_WORDS <= word <= len(parts) - MIN_WORDS:
        raise szenen.SceneError(f"Jeder Teil braucht mindestens {MIN_WORDS} Wörter.")
    a, b = " ".join(parts[:word]), " ".join(parts[word:])
    g = s["grafik"]
    # Grafik bleibt vorn, außer ihr Ankertext steht nur im zweiten Teil
    back = bool(g and g["anker"] and g["anker"].lower() not in a.lower() and g["anker"].lower() in b.lower())
    first = szenen.clean_scene({**s, "text": a, "grafik": None if back else g})
    second = szenen.clean_scene({**s, "id": None, "text": b, "grafik": g if back else None,
                                 "src_start": s["src_start"] + max(0.0, offset) if s["file"] and s["typ"] != "bild" else 0})
    if second["quelle_url"]:
        second["quelle_start"] = round(s["quelle_start"] + max(0.0, offset), 2)
    return [*scenes[:i], first, second, *scenes[i + 1:]]


def merge(scenes: list[dict], sid: str) -> list[dict]:
    """Szene mit der nächsten verbinden; das Material der ersten gilt (fehlt es, das der zweiten)."""
    i = _index(scenes, sid)
    if i + 1 >= len(scenes) or scenes[i + 1]["kapitel"] != scenes[i]["kapitel"]:
        raise szenen.SceneError("Verbinden geht nur mit der nächsten Szene im selben Kapitel.")
    a, b = scenes[i], scenes[i + 1]
    base = a if a["file"] or not b["file"] else b
    return [*scenes[:i], szenen.clean_scene({**base, "id": a["id"], "text": f"{a['text']} {b['text']}", "grafik": a["grafik"] or b["grafik"]}),
            *scenes[i + 2:]]


def _index(scenes: list[dict], sid: str) -> int:
    i = next((i for i, s in enumerate(scenes) if s["id"] == sid), None)
    if i is None:
        raise szenen.SceneError("Szene nicht gefunden")
    return i


# ---------------------------------------------------------------- Endmontage in Teilen

def pieces(shot_list: list[dict], files: list[Path], placed: list[dict], busy: list[tuple[float, float]]) -> list[dict]:
    """Einstellungen → Teile [{files, f0, f1}] an Szenengrenzen. Über Einblendungen (busy) hinweg wird nicht getrennt."""
    borders = {round(s["t0"] * FPS) for s in placed}
    borders = {b for b in borders if not any(round(a * FPS) - 1 < b < round(z * FPS) + 2 for a, z in busy)}
    out, f = [], 0
    for s, file in zip(shot_list, files):
        if not out or f in borders:
            out.append({"files": [], "f0": f, "f1": f})
        out[-1]["files"].append(file)
        f += s["frames"]
        out[-1]["f1"] = f
    return out


def montage(parts: list[dict], words: list[dict], titles: list[dict], overlays: list[dict], style: dict, audio: Path, work: Path, out: Path,
            log=print, progress=None) -> None:
    """parts: [{files, f0, f1}]; titles: [{title, start, end}] (Kapitel als Text); overlays: gerenderte Grafiken."""
    from .render import _ffmpeg

    cache = work / "teile"
    cache.mkdir(parents=True, exist_ok=True)
    enc = config.video_encoder()
    jobs = []
    for part in parts:
        f0, n = part["f0"], part["f1"] - part["f0"]
        t0, t1 = f0 / FPS, part["f1"] / FPS
        ws = [w for w in words if f0 <= round(w["start"] * FPS) < part["f1"]]
        ev = [subtitles.title_event(t["title"], t["start"] - t0, t["end"] - t0, W, H) for t in titles if t["start"] < t1 and t["end"] > t0]
        ov = [{**o, "t0": round(o["t0"] - t0, 3), "t1": round(o["t1"] - t0, 3)} for o in overlays if o["t0"] < t1 and o["t1"] > t0]
        tmp = cache / f"{len(jobs)}.ass"
        subtitles.write_ass(ws, t0, t1 + 1, tmp, layout="fit", style=style, width=W, height=H, extra_events=ev)
        stats = [[f.name, f.stat().st_size, f.stat().st_mtime_ns] for f in part["files"]]
        key = json.dumps([1, n, stats, tmp.read_text(encoding="utf-8"), [[Path(o["file"]).name, o["t0"], o["t1"]] for o in ov], enc])
        name = hashlib.sha1(key.encode()).hexdigest()[:20]
        tmp.replace(cache / f"{name}.ass")
        jobs.append({"name": name, "n": n, "files": part["files"], "ov": ov})

    def make(j: dict) -> None:
        lst, teil = cache / f"{j['name']}.txt", cache / f"{j['name']}.teil.mp4"
        lst.write_text("".join(f"file '{f.resolve().as_posix()}'\n" for f in j["files"]), encoding="utf-8")
        chain, inputs = grafik.overlay(j["ov"], "0:v", "mitgrafik", 1)
        subs = f"[{'mitgrafik' if j['ov'] else '0:v'}]ass={j['name']}.ass{subtitles.fontsdir_option()},fps={FPS},tpad=stop_mode=clone:stop=-1[v]"
        _ffmpeg(["-f", "concat", "-safe", "0", "-i", lst.name, *inputs, "-filter_complex", f"{chain};{subs}" if chain else subs, "-map", "[v]", "-an",
                 "-frames:v", str(j["n"]), *enc, "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", teil.name],
                cwd=cache, timeout=max(600, j["n"] / FPS * 10))
        teil.replace(cache / f"{j['name']}.mp4")
        lst.unlink(missing_ok=True)

    todo = {j["name"]: j for j in jobs if not (cache / f"{j['name']}.mp4").exists()}
    with ThreadPoolExecutor(3) as pool:
        for i, _ in enumerate(pool.map(make, todo.values())):
            if progress:
                progress((i + 1) / len(todo))
    log(f"Montage: {len(jobs)} Teile, {len(todo)} neu gerendert")
    keep = {j["name"] for j in jobs}
    for f in cache.iterdir():
        if f.name.split(".")[0] not in keep or f.suffix != ".mp4":
            f.unlink()
    lst = work / "teile.txt"
    lst.write_text("".join(f"file 'teile/{j['name']}.mp4'\n" for j in jobs), encoding="utf-8")
    neu = out.with_suffix(".neu.mp4")  # das bisherige Video bleibt abspielbar, bis das neue ganz fertig ist
    _ffmpeg(["-f", "concat", "-safe", "0", "-i", lst.name, "-i", str(audio.resolve()), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac",
             "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(neu.resolve())], cwd=work, timeout=1200)
    neu.replace(out)
