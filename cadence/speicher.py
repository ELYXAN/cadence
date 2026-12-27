"""Speicherort: wo Videos, Shorts und Arbeitsdateien liegen, und der Umzug auf eine andere Festplatte.

Fest bleibt nur der Basisordner (config.BASE_DIR) mit Zugangsdaten, Einstellungen und dem Verweis speicherort.json. Alles andere liegt unter
config.DATA_DIR. Der Umzug kopiert erst alles, stellt dann den Verweis um und startet Cadence neu. Der alte Ordner bleibt liegen, bis der
Nutzer ihn löscht. Solange ein Umzug läuft oder die Festplatte fehlt, beantwortet die App nur /api/speicher (siehe Sperre).

Im Datenordner liegt die Kennung config.MARKER. Ohne sie gilt der Ordner als „nicht da“: So legt Cadence nie leere Ordner an, wo sonst die
externe Festplatte wäre.
"""
from __future__ import annotations

import errno
import json
import os
import shutil
import sys
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path

from . import accounts, config

MANIFEST = config.BASE_DIR / "umzug.json"                 # was beim letzten Umzug kopiert wurde und noch am alten Ort liegt
FEST = {"secrets", "settings.json", config.POINTER.name, MANIFEST.name}   # bleibt im Basisordner
MODELLE = "modelle"
RESERVE = 1_000_000_000
KATEGORIEN = [   # (id, Name, Ordner); alles Übrige zählt als „Sonstiges“
    ("videos", "Importierte Videos", ("uploads",)),
    ("shorts", "Shorts und Arbeitsdateien", ("jobs", "projects")),
    ("material", "Zusatzmaterial", ("broll", "musik", "masks", "voices", "styles")),
    ("modelle", "Spracherkennung", (MODELLE,)),
]
STUECK = 4 * 1024 * 1024
_lock = threading.Lock()
_zug: dict = {"status": None, "phase": "", "fertig": 0, "gesamt": 0, "ziel": None, "error": None, "neustart": None}
_stopp = threading.Event()
_da = {"at": 0.0, "fehlt": False}


class SpeicherError(RuntimeError):
    pass


# ---------------------------------------------------------------- Zustand

def fehlt(sofort: bool = False) -> bool:
    """Ist der gewählte Speicherort gerade nicht erreichbar (Festplatte abgezogen)? Sieht höchstens alle 2 Sekunden nach."""
    if config.DATA_DIR == config.BASE_DIR:
        return False
    if sofort or time.monotonic() - _da["at"] > 2:
        _da.update(fehlt=not (config.DATA_DIR / config.MARKER).is_file(), at=time.monotonic())
    return _da["fehlt"]


def zieht_um() -> bool:
    return _zug["status"] in ("läuft", "neustart")


def gesperrt() -> bool:
    """Gerade nichts in den Datenordner schreiben."""
    return zieht_um() or fehlt()


class Sperre:
    """ASGI-Schicht: Bei gesperrtem Speicher nur die Speicherseite beantworten. Zählt außerdem laufende Änderungen, damit kein Umzug dazwischen beginnt."""

    FREI = ("/api/speicher", "/api/log", "/api/browse")
    offen = 0

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] != "http" or not path.startswith("/api/") or path.startswith(self.FREI):
            return await self.app(scope, receive, send)
        if gesperrt():
            from starlette.responses import JSONResponse
            text = "Cadence zieht gerade um." if zieht_um() else f"Der Speicherort ist nicht erreichbar: {config.DATA_DIR}"
            return await JSONResponse({"detail": text}, 503, {"X-Speicher": "gesperrt"})(scope, receive, send)
        if scope["method"] == "GET":
            return await self.app(scope, receive, send)
        Sperre.offen += 1
        try:
            await self.app(scope, receive, send)
        finally:
            Sperre.offen -= 1


# ---------------------------------------------------------------- Dateien

def _dateien(root: Path):
    """Alle Dateien, die zum Datenordner gehören: (Pfad relativ zu root, Größe). Verknüpfte Ordner werden mitgenommen."""
    basis = root == config.BASE_DIR
    for d, dirs, files in os.walk(root, followlinks=True):
        rel = Path(d).relative_to(root)
        if rel == Path("."):
            dirs[:] = [x for x in dirs if not (basis and x in FEST)]
            files = [x for x in files if x != config.MARKER and not (basis and x in FEST)]
        for f in files:
            try:
                yield (rel / f).as_posix(), os.path.getsize(os.path.join(d, f))
            except OSError:
                continue   # gerade gelöscht oder kaputte Verknüpfung


def _modelle() -> list[Path]:
    """Modelle der Spracherkennung im gemeinsamen Ordner von Hugging Face (auf C:), nur die von Cadence."""
    from . import audio_events

    try:
        from huggingface_hub.constants import HF_HUB_CACHE
    except ImportError:
        return []
    root = Path(HF_HUB_CACHE)
    if root == config.DATA_DIR / MODELLE or not root.is_dir():
        return []
    eigen = "models--" + audio_events.MODEL[0].replace("/", "--")
    return [d for d in root.iterdir() if d.is_dir() and (d.name == eigen or d.name.startswith("models--") and "faster-whisper" in d.name)]


def _modell_dateien(repo: Path):
    """Ohne blobs: snapshots zeigt darauf und wird als echte Datei kopiert, denn exFAT kennt keine Verknüpfungen."""
    for part in ("refs", "snapshots"):
        for d, _, files in os.walk(repo / part):
            for f in files:
                p = Path(d) / f
                if p.is_file():
                    yield p, f"{MODELLE}/{repo.name}/{p.relative_to(repo).as_posix()}", p.stat().st_size


def _groesse(p: Path) -> int:
    return sum(e.stat(follow_symlinks=False).st_size for e in p.rglob("*") if e.is_file() and not e.is_symlink())


def _dateisystem(p: Path) -> str:
    if sys.platform != "win32":
        return ""
    import ctypes

    buf = ctypes.create_unicode_buffer(64)
    ok = ctypes.windll.kernel32.GetVolumeInformationW(p.anchor, None, 0, None, None, None, buf, 64)
    return buf.value.upper() if ok else ""


def _gb(b: int) -> str:
    return f"{b / 1e9:.1f} GB".replace(".", ",")


def _vorhandener(p: Path) -> Path:
    while not p.exists() and p != p.parent:
        p = p.parent
    return p


# ---------------------------------------------------------------- Übersicht

def _ort(p: Path) -> dict:
    try:
        u = shutil.disk_usage(_vorhandener(p))
        return {"pfad": str(p), "frei": u.free, "gesamt": u.total}
    except OSError:
        return {"pfad": str(p), "frei": None, "gesamt": None}


def kurz() -> dict:
    """Schneller Stand für die Sperrseite."""
    weg = fehlt(sofort=True)
    return {"fehlt": weg, "pfad": str(config.DATA_DIR), "anderswo": str(neu) if weg and (neu := config.data_dir()) != config.DATA_DIR else None,
            "umzug": {**_zug}, "test": config.TEST_SERVER}


def status(jobs: list[dict]) -> dict:
    from . import gpu

    summen = {k: 0 for k, *_ in KATEGORIEN} | {"rest": 0}
    wo = {ordner: k for k, _, ordner_liste in KATEGORIEN for ordner in ordner_liste}
    videos = []
    for rel, size in _dateien(config.DATA_DIR):
        teile = rel.split("/")
        k = wo.get(teile[0], "rest") if len(teile) > 1 else "rest"
        if teile[:2] == ["uploads", "bilder"]:
            k = "material"
        summen[k] += size
        if k == "videos":
            videos.append((rel, size))
    benutzt: dict[str, list[str]] = {}
    for j in jobs:
        if j.get("video"):
            benutzt.setdefault(os.path.normcase(j["video"]), []).append(j["name"])
    liste = []
    for rel, size in sorted(videos, key=lambda v: -v[1]):
        p = config.DATA_DIR / rel
        liste.append({"datei": rel, "name": p.name, "bytes": size, "jobs": benutzt.get(os.path.normcase(str(p)), []),
                      "halb": p.suffix in (".part", ".ytdl")})
    namen = {k: n for k, n, _ in KATEGORIEN} | {"rest": "Sonstiges"}
    ausserhalb = [{"name": "Spracherkennung", "bytes": sum(map(_groesse, _modelle()))},
                  {"name": "Dateien für die Grafikkarte", "bytes": _groesse(gpu.BASE) if gpu.BASE and gpu.BASE.is_dir() else 0}]
    return {**kurz(), **_ort(config.DATA_DIR), "standard": config.DATA_DIR == config.BASE_DIR, "basis": str(config.BASE_DIR),
            "kategorien": [{"id": k, "name": namen[k], "bytes": b} for k, b in summen.items()],
            "ausserhalb": [x for x in ausserhalb if x["bytes"]], "videos": liste, "alt": _alt()}


def _alt() -> dict | None:
    m = accounts.read_json(MANIFEST, None)
    return {"pfad": m["pfad"], "bytes": m["bytes"]} if m else None


def video_loeschen(datei: str) -> None:
    root = (config.DATA_DIR / "uploads").resolve()
    p = (config.DATA_DIR / datei).resolve()
    if not p.is_relative_to(root) or p.is_relative_to(root / "bilder") or not p.is_file():
        raise SpeicherError("Video nicht gefunden")
    try:
        p.unlink()
    except OSError as e:
        raise SpeicherError(f"Das Video lässt sich nicht löschen, vielleicht ist es gerade geöffnet: {e.strerror or e}")


# ---------------------------------------------------------------- Ziel prüfen

def _kennung(p: Path) -> bool:
    return (p / config.MARKER).is_file()


def _ziel(ordner: str | None) -> Path:
    if not ordner:
        return config.BASE_DIR
    p = Path(ordner)
    if _kennung(p):
        return p
    return p / "data" if p.name.lower() == "cadence" else p / "Cadence" / "data"


def pruefen(ordner: str | None, jobs: list[dict]) -> dict:
    """Was passiert, wenn die Daten in diesen Ordner ziehen? Mit `fehler`, falls das nicht geht."""
    ziel = _ziel(ordner)
    vorhanden = ziel != config.BASE_DIR and _kennung(ziel)
    dateien = [] if fehlt() else list(_dateien(config.DATA_DIR))
    modelle = [] if ziel == config.BASE_DIR else [x for r in _modelle() for x in _modell_dateien(r)]
    bedarf = 0 if vorhanden else sum(s for _, s in dateien) + sum(s for *_, s in modelle)
    out = {**_ort(ziel), "ziel": str(ziel), "vorhanden": vorhanden, "bedarf": bedarf, "fehler": None, "hinweis": None}
    out["fehler"] = _hindernis(ziel, ordner, vorhanden, bedarf, max([s for _, s in dateien], default=0), out["frei"], jobs)
    if not out["fehler"] and not vorhanden:
        if _dateisystem(ziel) in ("FAT32", "FAT"):
            out["hinweis"] = "Diese Festplatte ist mit FAT32 formatiert und nimmt keine Dateien über 4 GB. Für lange Streams besser exFAT oder NTFS."
        elif ordner and not fehlt() and _vorhandener(ziel).stat().st_dev == config.DATA_DIR.stat().st_dev:
            out["hinweis"] = "Das ist dieselbe Festplatte wie bisher. Platz wird dadurch nicht frei."
    return out


def _hindernis(ziel: Path, ordner: str | None, vorhanden: bool, bedarf: int, groesste: int, frei: int | None, jobs: list[dict]) -> str | None:
    if ordner and (not Path(ordner).is_absolute() or not Path(ordner).is_dir()):
        return "Diesen Ordner gibt es nicht."
    if ziel == config.DATA_DIR:
        return "Hier liegen deine Daten schon."
    if vorhanden:
        return "In beiden Ordnern liegen schon Videos. Zusammenführen kann Cadence sie nicht." if jobs else None
    if _alt():
        return "Am alten Ort liegen noch Kopien vom letzten Umzug. Lösche sie zuerst, dann geht der nächste."
    if fehlt():
        return "Dort liegen keine Cadence-Daten."
    echt = ziel.resolve()
    if ziel != config.BASE_DIR:
        for tabu in (config.DATA_DIR, config.BASE_DIR, config.PROJECT_ROOT, *([config.BASE_DIR.parent] if os.environ.get("CADENCE_UPDATE_DIR") else [])):
            if echt.is_relative_to(tabu.resolve()):
                return "Dieser Ordner gehört schon zu Cadence. Bitte einen anderen wählen."
        if ziel.exists() and any(ziel.iterdir()):
            return f"In {ziel} liegen schon andere Dateien. Bitte einen anderen Ordner wählen."
    elif next(_dateien(ziel), None):
        return f"In {ziel} liegen noch andere Dateien. Räume sie erst weg, sonst würde Cadence sie überschreiben."
    if frei is not None and bedarf + RESERVE > frei:
        return f"Zu wenig Platz: Gebraucht werden {_gb(bedarf + RESERVE)}, frei sind {_gb(frei)}."
    if groesste >= 4 * 1024**3 and _dateisystem(ziel) in ("FAT32", "FAT"):
        return "Diese Festplatte ist mit FAT32 formatiert und nimmt keine Dateien über 4 GB. Eines deiner Videos ist größer. Sie müsste exFAT oder NTFS haben."
    probe = _vorhandener(ziel) / f"cadence-probe-{uuid.uuid4().hex[:8]}"
    try:
        probe.write_bytes(b"x")
        probe.unlink()
    except OSError:
        return "In diesen Ordner darf Cadence nicht schreiben."
    return None


# ---------------------------------------------------------------- Umzug

def umziehen(ordner: str | None, jobs, busy) -> dict:
    """Umzug starten oder einen Ordner mit vorhandenen Daten übernehmen. jobs, busy: Funktionen aus api.py (Jobs, was gerade läuft)."""
    if config.TEST_SERVER:
        raise SpeicherError("Der Test-Server zieht nicht um, er teilt sich die Daten mit dem echten Cadence.")
    with _lock:
        if zieht_um():
            raise SpeicherError("Der Umzug läuft schon.")
        weg = fehlt(sofort=True)
        plan = pruefen(ordner, [] if weg else jobs())
        if plan["fehler"]:
            raise SpeicherError(plan["fehler"])
        _stopp.clear()
        _zug.update(status="läuft", phase="Vorbereiten", fertig=0, gesamt=plan["bedarf"], ziel=plan["ziel"], error=None, neustart=None)
    # Ab hier nimmt die App nichts Neues an. Läuft noch etwas, wird nichts angefasst.
    if not weg:
        for _ in range(20):
            time.sleep(0.1)
            if not Sperre.offen:
                break
        laeuft = busy() + (["eine Aktion läuft noch"] if Sperre.offen else [])
        if laeuft:
            _zug.update(status=None)
            raise SpeicherError(f"Cadence arbeitet noch ({', '.join(laeuft)}). Bitte warten, bis alles fertig ist.")
    if plan["vorhanden"]:
        _verweis(Path(plan["ziel"]))
        _neustart()
    else:
        threading.Thread(target=_umzug, args=(Path(plan["ziel"]),), name="cadence-umzug", daemon=True).start()
    return kurz()


def abbrechen() -> None:
    _stopp.set()


def _verweis(ziel: Path) -> None:
    if ziel == config.BASE_DIR:
        config.POINTER.unlink(missing_ok=True)
    else:
        kennung = json.loads((ziel / config.MARKER).read_text(encoding="utf-8"))
        accounts.write_json(config.POINTER, {"pfad": str(ziel), "id": kennung["id"]})


class _Abbruch(Exception):
    pass


def _kopiere(von: Path, nach: Path) -> None:
    nach.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with open(von, "rb") as a, open(nach, "wb") as b:
        while stueck := a.read(STUECK):
            if _stopp.is_set():
                raise _Abbruch
            b.write(stueck)
            n += len(stueck)
            _zug["fertig"] += len(stueck)
        b.flush()
        os.fsync(b.fileno())   # erst zählen, wenn es wirklich auf der Platte ist
    if nach.stat().st_size != n:
        raise OSError(errno.EIO, "Datei unvollständig")
    st = von.stat()
    try:
        os.utime(nach, ns=(st.st_atime_ns, st.st_mtime_ns))   # an der Zeit erkennt Cadence bekannte Videos wieder
    except OSError:
        pass


def _umzug(ziel: Path) -> None:
    quelle, kopiert = config.DATA_DIR, []
    try:
        dateien = list(_dateien(quelle))
        modelle = [] if ziel == config.BASE_DIR else _modelle()
        _zug.update(phase="Kopieren", gesamt=sum(s for _, s in dateien))
        auftraege = [(quelle / rel, rel) for rel, _ in dateien]
        for repo in modelle:
            for von, rel, size in _modell_dateien(repo):
                auftraege.append((von, rel))
                _zug["gesamt"] += size
        for von, rel in auftraege:
            if _stopp.is_set():
                raise _Abbruch
            kopiert.append(rel)
            _kopiere(von, ziel / rel)
        _zug.update(phase="Abschließen")
        ersetzen(ziel, quelle, ziel)
        if ziel != config.BASE_DIR:
            accounts.write_json(ziel / config.MARKER, {"id": uuid.uuid4().hex, "pfad": str(ziel)})
        accounts.write_json(MANIFEST, {"pfad": str(quelle), "wann": datetime.now().isoformat(timespec="seconds"), "dateien": [r for r, _ in dateien],
                                       "modelle": [str(m) for m in modelle], "bytes": sum(s for _, s in dateien) + sum(map(_groesse, modelle))})
        _verweis(ziel)   # ab jetzt gilt der neue Ort
        # Der alte Ordner darf nie wieder als Datenordner dienen, sonst würden geplante Posts doppelt hochgeladen
        for name in ("posts.json", config.MARKER):
            if (quelle / name).exists():
                (quelle / name).replace(quelle / f"{name}.alt")
    except BaseException as e:
        for rel in kopiert:
            (ziel / rel).unlink(missing_ok=True)
        if ziel != config.BASE_DIR:
            (ziel / config.MARKER).unlink(missing_ok=True)
        MANIFEST.unlink(missing_ok=True)
        _leere_ordner(ziel)
        if isinstance(e, _Abbruch):
            _zug.update(status=None, phase="", error=None)
        else:
            print(f"Umzug fehlgeschlagen: {type(e).__name__}: {e}")
            _zug.update(status="fehler", phase="", error=_grund(e))
        return
    print(f"Umzug fertig: {quelle} → {ziel}")
    _neustart()


def _grund(e: BaseException) -> str:
    if isinstance(e, OSError) and e.errno == errno.ENOSPC:
        text = "Der Platz auf der Festplatte reicht nicht."
    elif isinstance(e, OSError) and e.errno in (errno.EFBIG, errno.EINVAL):
        text = "Eine Datei lässt sich dort nicht speichern. Bei FAT32 sind höchstens 4 GB je Datei möglich, dann hilft nur exFAT oder NTFS."
    else:
        text = f"{getattr(e, 'strerror', None) or e or type(e).__name__}. Ist die Festplatte noch angeschlossen?"
    return f"Der Umzug hat nicht geklappt: {text} Deine Daten liegen unverändert am alten Ort."


def _leere_ordner(root: Path) -> None:
    """Leere Unterordner entfernen und, wenn dann nichts übrig ist, auch root samt „Cadence“ darüber."""
    if not root.is_dir():
        return
    for d, dirs, _ in os.walk(root, topdown=False):
        for x in dirs:
            p = Path(d) / x
            if not (Path(d) == config.BASE_DIR and x in FEST):
                try:
                    p.rmdir()
                except OSError:
                    pass   # nicht leer
    if root != config.BASE_DIR:
        for p in (root, *([root.parent] if root.parent.name.lower() == "cadence" and root.parent != config.BASE_DIR.parent else [])):
            try:
                p.rmdir()
            except OSError:
                return


def ersetzen(root: Path, alt: Path, neu: Path) -> int:
    """Gespeicherte Pfade in allen JSON-Dateien unter root von alt auf neu umschreiben (job.json, clips.json, Masken …)."""
    def formen(p: Path) -> list[str]:
        return [json.dumps(str(p), ensure_ascii=a)[1:-1] for a in (False, True)]

    sep = json.dumps(os.sep)[1:-1]
    alt_sep = json.dumps("\\" if "\\" in str(alt) else "/")[1:-1]
    paare = [(a + alt_sep, n + sep) for p in dict.fromkeys((alt, alt.resolve() if alt.exists() else alt)) for a, n in zip(formen(p), formen(neu))]
    zahl = 0
    for rel, size in _dateien(root):
        if not rel.endswith(".json") or size > 100_000_000 or rel.startswith(f"{MODELLE}/"):
            continue
        f = root / rel
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        out = text
        for a, n in dict.fromkeys(paare):
            out = out.replace('"' + a, '"' + n)
        if out != text:
            st = f.stat()
            tmp = f.with_name(f.name + ".neu")
            tmp.write_text(out, encoding="utf-8")
            os.utime(tmp, ns=(st.st_atime_ns, st.st_mtime_ns))
            tmp.replace(f)
            zahl += 1
    return zahl


def beim_start() -> None:
    """Liegt der Datenordner inzwischen woanders (anderer Laufwerksbuchstabe, neue Installation)? Dann die gespeicherten Pfade nachziehen."""
    if config.DATA_DIR == config.BASE_DIR or config.TEST_SERVER or fehlt(sofort=True):
        return
    f = config.DATA_DIR / config.MARKER
    kennung = accounts.read_json(f, {}) or {}
    if kennung.get("pfad") and kennung["pfad"] != str(config.DATA_DIR):
        n = ersetzen(config.DATA_DIR, Path(kennung["pfad"]), config.DATA_DIR)
        print(f"Speicherort war {kennung['pfad']}, jetzt {config.DATA_DIR}: {n} Dateien angepasst")
        accounts.write_json(f, {**kennung, "pfad": str(config.DATA_DIR)})
    _verweis(config.DATA_DIR)


# ---------------------------------------------------------------- Danach

def aufraeumen() -> dict:
    """Kopien am alten Ort löschen. Nur, was beim Umzug kopiert wurde; andere Dateien im Ordner bleiben."""
    m = accounts.read_json(MANIFEST, None)
    if not m:
        raise SpeicherError("Am alten Ort liegt nichts mehr.")
    alt = Path(m["pfad"])
    if config.TEST_SERVER or fehlt(sofort=True) or alt == config.DATA_DIR:
        raise SpeicherError("Das geht gerade nicht.")
    if not alt.is_dir():
        raise SpeicherError(f"{alt} ist gerade nicht erreichbar.")
    offen = 0
    for rel in [*m["dateien"], "posts.json.alt", f"{config.MARKER}.alt"]:
        try:
            (alt / rel).unlink(missing_ok=True)
        except OSError:
            offen += 1   # z. B. gerade in einem Player geöffnet
    for repo in m["modelle"]:
        if Path(repo).name.startswith("models--"):
            shutil.rmtree(repo, ignore_errors=True)
    if offen:
        raise SpeicherError(f"{offen} Dateien ließen sich nicht löschen, vielleicht sind sie gerade geöffnet. Versuch es gleich noch einmal.")
    _leere_ordner(alt)
    MANIFEST.unlink(missing_ok=True)
    return {"ok": True}


def standard() -> dict:
    """Festplatte ist dauerhaft weg: mit dem Standardordner weitermachen."""
    if config.TEST_SERVER or not fehlt(sofort=True):
        raise SpeicherError("Der Speicherort ist erreichbar. Zieh die Daten stattdessen um.")
    config.POINTER.unlink(missing_ok=True)
    MANIFEST.unlink(missing_ok=True)
    _neustart()
    return kurz()


def neu_starten() -> dict:
    """Die Festplatte hat jetzt einen anderen Laufwerksbuchstaben."""
    if not fehlt(sofort=True) or config.data_dir() == config.DATA_DIR:
        raise SpeicherError("Die Festplatte ist noch nicht da.")
    _neustart()
    return kurz()


def _neustart() -> None:
    from . import patch

    selbst = bool(patch.DIR) or os.name == "posix"
    _zug.update(status="neustart", phase="", error=None, neustart="selbst" if selbst else "hand")
    if patch.DIR:
        patch._restart()
    elif selbst:   # Entwicklerversion unter Linux/macOS: denselben Befehl noch einmal ausführen
        args = [a for a in sys.orig_argv[1:] if a != "--browser"]
        env = {k: v for k, v in os.environ.items() if not (config.OWN_HF_CACHE and k == "HF_HUB_CACHE")}
        threading.Timer(1.5, lambda: os.execve(sys.executable, [sys.executable, *args], env)).start()
