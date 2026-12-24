"""Grafik-Einblendungen für Long-Form (Kapitelkarte, Trophäe, Zähler …), gerendert mit HyperFrames.

Eine Grafik ist ein kleines dict: vorlage, anker (Wörter aus dem Szenentext, ab denen sie erscheint), titel, zeile,
wert, ziel, einheit, punkte. `vorlage/` baut daraus HTML + GSAP-Animation. Dasselbe HTML läuft als Live-Vorschau in
der Oberfläche und wird beim Produzieren zu einem transparenten WebM, das ffmpeg über das Bild legt.

Einmalig einrichten (Node 22+): `npm ci` in diesem Ordner. Ohne das entstehen Videos ohne Grafiken; Kapitel
erscheinen dann als einfacher Text.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .. import config

HERE = Path(__file__).resolve().parent
FONTS = HERE.parent / "fonts"
FILES = {"grafik.css": HERE / "vorlage" / "grafik.css", "grafik.js": HERE / "vorlage" / "grafik.js",
         "gsap.min.js": HERE / "vorlage" / "gsap.min.js", "Montserrat-ExtraBold.ttf": FONTS / "Montserrat-ExtraBold.ttf",
         "Inter.ttf": FONTS / "caption" / "Inter.ttf"}
SCENE_TYPES = ("trophaee", "zaehler", "fortschritt", "liste", "spiel")  # wählbar pro Szene
SECONDS = {"kapitel": 4.0, "trophaee": 4.5, "zaehler": 4.5, "fortschritt": 5.0, "spiel": 4.0}
GAP = 1.0        # Mindestabstand zwischen zwei Grafiken
MAX_SHIFT = 2.5  # so weit darf eine Grafik nach hinten rutschen, bevor sie entfällt


def _num(v) -> float | int:
    try:
        f = round(min(max(float(v or 0), 0.0), 1e9), 1)
    except (TypeError, ValueError):
        return 0
    return int(f) if f == int(f) else f


def clean(g) -> dict | None:
    """Nur vollständige Grafiken; alles andere → None (keine Grafik)."""
    if not isinstance(g, dict) or g.get("vorlage") not in SCENE_TYPES:
        return None
    s = lambda k, n: re.sub(r"\s+", " ", str(g.get(k) or "")).strip()[:n]  # noqa: E731
    punkte = g.get("punkte") if isinstance(g.get("punkte"), list) else []
    return {"vorlage": g["vorlage"], "anker": s("anker", 120), "titel": s("titel", 60), "zeile": s("zeile", 70),
            "einheit": s("einheit", 20), "wert": _num(g.get("wert")), "ziel": _num(g.get("ziel")),
            "punkte": [re.sub(r"\s+", " ", str(p)).strip()[:50] for p in punkte if str(p).strip()][:4]}


def complete(g: dict | None) -> bool:
    if not g or not g["titel"]:
        return False
    return {"zaehler": g["wert"] > 0, "fortschritt": 0 < g["wert"] <= g["ziel"], "liste": len(g["punkte"]) >= 2}.get(g["vorlage"], True)


def seconds(g: dict) -> float:
    return 2.6 + 0.9 * len(g["punkte"]) if g["vorlage"] == "liste" else SECONDS[g["vorlage"]]


def supported(g: dict, script_text: str) -> dict | None:
    """Schutz vor erfundenen Zahlen der KI: Jede Zahl der Grafik muss im Skript stehen (Ziffern oder ausgeschrieben)."""
    from num2words import num2words

    low = script_text.lower()
    flat = re.sub(r"[^a-zäöüß0-9,]", "", low)

    def known(n) -> bool:
        digits = str(n).replace(".", ",")
        plain = re.sub(r"(?<=\d)\.(?=\d{3})", "", low)
        if re.search(rf"(?<![\d,]){re.escape(digits)}(?![\d]|,\d)", plain):
            return True
        word = re.sub(r"[^a-zäöüß]", "", num2words(n, lang="de"))
        year = num2words(int(n), lang="de", to="year").replace(" ", "") if 1100 <= n < 2000 and n == int(n) else word
        # kurze Zahlwörter nur als ganzes Wort („drei“ steckt auch in „dreist“)
        return bool(re.search(rf"\b{word}\b", low)) or (len(word) > 8 and (word in flat or year in flat))

    nums = lambda t: [_num(x.replace(",", ".")) for x in re.findall(r"\d+(?:,\d+)?", t)]  # noqa: E731
    if g["vorlage"] in ("zaehler", "fortschritt") and not known(g["wert"]):
        return None
    if g["vorlage"] == "fortschritt" and not known(g["ziel"]):
        return None
    if not all(known(n) for t in (g["titel"], *g["punkte"]) for n in nums(t)):
        return None
    return g if all(known(n) for n in nums(g["zeile"])) else {**g, "zeile": ""}


# ---------------------------------------------------------------- HTML, Vorschau, Rendern

def html(g: dict, preview: bool = False) -> str:
    dur = seconds(g)
    data = json.dumps({**g, "dauer": dur, "vorschau": preview}, ensure_ascii=False).replace("<", "\\u003c")
    return (HERE / "vorlage" / "index.html").read_text(encoding="utf-8").replace("%DAUER%", f"{dur:.2f}").replace("%DATEN%", data)


def _bin() -> Path:
    return HERE / "node_modules" / ".bin" / ("hyperframes.cmd" if os.name == "nt" else "hyperframes")


def available() -> bool:
    return _bin().exists()


def render(g: dict, log=print) -> Path:
    """Grafik → transparentes WebM (zwischengespeichert)."""
    h = hashlib.sha1(html(g).encode())
    for name in ("grafik.css", "grafik.js"):
        h.update(FILES[name].read_bytes())
    out = config.DATA_DIR / "tmp" / "grafik" / f"{h.hexdigest()[:20]}.webm"
    if out.exists():
        os.utime(out)
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "HYPERFRAMES_NO_TELEMETRY": "1", "DO_NOT_TRACK": "1", "HYPERFRAMES_SKIP_SKILLS": "1"}
    with tempfile.TemporaryDirectory(prefix="cadence-grafik-") as tmp:
        for name, src in FILES.items():
            shutil.copy(src, Path(tmp) / name)
        (Path(tmp) / "index.html").write_text(html(g), encoding="utf-8")
        part = Path(tmp) / "fertig.webm"
        p = subprocess.run([str(_bin()), "render", "--format", "webm", "--vp9-cpu-used", "6", "-w", "3", "-o", str(part)], cwd=tmp, env=env,
                           capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, timeout=300)
        if p.returncode != 0 or not part.exists():
            raise RuntimeError(f"Grafik „{g['titel']}“ ließ sich nicht rendern: {(p.stderr or p.stdout)[-400:]}")
        shutil.move(part, out)
    log(f"  Grafik gerendert: {g['vorlage']} „{g['titel']}“")
    return out


def schedule(placed: list[dict], chapters: list[dict], words: list[dict], total: float, log=print) -> list[dict]:
    """Kapitelkarten (haben Vorrang) + Grafiken der Szenen → [{grafik, t0, t1}] ohne Überschneidungen."""
    from ..textmatch import find_phrase

    out = [{"grafik": {"vorlage": "kapitel", "nr": str(c["nr"]), "titel": c["title"], "punkte": []}, "t0": c["start"] + 0.2,
            "t1": c["start"] + 0.2 + SECONDS["kapitel"]} for c in chapters if c["start"] + SECONDS["kapitel"] + 0.2 < total]
    for s in placed:
        g = clean(s.get("grafik"))
        if not complete(g):
            continue
        dur = seconds(g)
        hit = find_phrase([w for w in words if s["t0"] - 0.3 <= w["start"] < s["t1"]], g["anker"]) if g["anker"] else None
        want = t0 = max(0.0, hit[0] - 0.1 if hit else s["t0"] + 0.4)
        for o in sorted(out, key=lambda o: o["t0"]):
            if t0 < o["t1"] + GAP and t0 + dur + GAP > o["t0"]:
                t0 = o["t1"] + GAP
        if t0 - want > MAX_SHIFT or t0 + dur > total:
            log(f"  Grafik „{g['titel']}“ entfällt (zu dicht an einer anderen oder am Ende)")
            continue
        out.append({"grafik": g, "t0": t0, "t1": t0 + dur})
    return sorted(out, key=lambda o: o["t0"])


def render_all(items: list[dict], log=print) -> list[dict]:
    """Rendert alle Grafiken; schlägt eine fehl, entsteht das Video trotzdem (ohne sie)."""
    def one(it):
        try:
            return {**it, "file": render(it["grafik"], log)}
        except Exception as exc:
            log(f"  {str(exc)[:500]}")
            return None

    with ThreadPoolExecutor(2) as pool:
        done = [x for x in pool.map(one, items) if x]
    cache = sorted((config.DATA_DIR / "tmp" / "grafik").glob("*.webm"), key=lambda f: f.stat().st_mtime)
    for f in cache[:-300]:
        f.unlink(missing_ok=True)
    return done


def overlay(items: list[dict], src: str, out: str, first_input: int) -> tuple[str, list[str]]:
    """ffmpeg-Filter + Eingänge für die Endmontage. libvpx muss ausdrücklich gewählt sein, sonst fehlt die Transparenz."""
    inputs, parts, cur = [], [], src
    for k, it in enumerate(items):
        inputs += ["-c:v", "libvpx-vp9", "-i", str(it["file"])]
        nxt = out if k == len(items) - 1 else f"gr{k}"
        parts.append(f"[{first_input + k}:v]setpts=PTS-STARTPTS+{it['t0']:.3f}/TB[g{k}];"
                     f"[{cur}][g{k}]overlay=eof_action=pass:enable='between(t,{it['t0']:.3f},{it['t1']:.3f})'[{nxt}]")
        cur = nxt
    return ";".join(parts), inputs
