"""Live-Log: alles, was der Server ausgibt, landet zusätzlich hier und erscheint in der App (`web/src/components/LiveLog.jsx`).

Nur im Speicher und nur die letzten Einträge. Auf Dauer stehen dieselben Zeilen in `cadence.log` (installierte Version) und im Protokoll des Jobs.

Dazu „Details“ für die Fehlersuche: Anfragen, gestartete Programme (ffmpeg) samt Ausgabe, Meldungen der Bibliotheken, Fehler im Browser. Sie laufen immer
mit, aber getrennt und nur im Speicher; die Oberfläche zeigt sie erst mit eingeschaltetem Schalter. So sieht man auch, was kurz vorher war.
Das Log wird verschickt, deshalb geht jeder Eintrag durch `redact`.
"""
from __future__ import annotations

import json
import logging
import re
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

MAX = 2000
_entries: deque = deque(maxlen=MAX)
_details: deque = deque(maxlen=MAX)   # eigene Liste, damit sie die normalen Einträge nicht verdrängen
_lock = threading.Lock()
_nr = 0
RUN = str(time.time_ns())   # neuer Wert nach jedem Neustart, damit die Oberfläche von vorn anfängt

_BAD = re.compile(r"^\s*(fehler\b|error\b|critical\b|traceback|exception in|[\w.]*(error|exception)\b\s*:)", re.I)
_WARN = re.compile(r"warn|übersprungen|nicht möglich|nicht nutzbar|teilweise fehlgeschlagen|teilweise ausgefallen", re.I)
_SOURCE = re.compile(r"^\[([^\]\n]{1,120})\] ")
_BAR = re.compile(r"\s*\|[\s█▏▎▍▌▋▊▉#]*\|\s*")   # gezeichnete Fortschrittsbalken, im Log reicht die Prozentzahl
_ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


# ---------------------------------------------------------------- Zugangsdaten heraushalten

_HIDE = [
    (re.compile(r"\?[^\s\"'<>?]*=[^\s\"'<>]*"), "?…"),   # Parameter in Adressen
    (re.compile(r"(cookie[\"']?\s*[:=]\s*[\"']?)[^\n\"']+", re.I), r"\1…"),
    (re.compile(r"\b(bearer|oauth|basic)\s+[\w.~+/=:-]{8,}", re.I), r"\1 …"),
    (re.compile(r"([\w-]*(?:token|secret|password|passwort|passwd|authorization|api[_-]?key|client[_-]?key|code_verifier)[\"']?\s*[:=]\s*[\"']?)(?!…|bearer |oauth |basic )[^\s\"',;&}]+", re.I), r"\1…"),
    (re.compile(r"\b(ya29\.[\w-]+|1//[\w-]{20,}|sk[-_][\w-]{16,}|EAA\w{20,}|AIza[\w-]{20,}|GOCSPX-[\w-]+|eyJ[\w-]{10,}\.[\w.-]+|gh[pousr]_\w{20,}|github_pat_\w+|(?:act|rft)\.[\w!.-]{16,})"), "…"),
]
_KEYS = re.compile(r"token|secret|key|cookie|passw|code|auth", re.I)
_known: dict = {"at": -99.0, "values": []}


def _known_secrets() -> list[str]:
    """Die tatsächlich gespeicherten Zugangsdaten: Sie werden überall ersetzt, egal in welcher Form sie auftauchen."""
    from . import accounts

    if time.monotonic() - _known["at"] < 5:
        return _known["values"]
    found: set[str] = set()

    def walk(value, key=""):
        if isinstance(value, dict):
            for k, v in value.items():
                walk(v, str(k))
        elif isinstance(value, list):
            for v in value:
                walk(v, key)
        elif isinstance(value, str) and len(value) >= 8 and _KEYS.search(key) and not value.startswith("http"):
            found.add(value)

    for f in Path(accounts.SECRETS_DIR).glob("*"):
        try:
            text = f.read_text(encoding="utf-8").strip()
        except (OSError, ValueError):
            continue
        try:
            walk(json.loads(text))
        except ValueError:
            if 8 <= len(text) < 5000 and "\n" not in text:
                found.add(text)
    _known.update(at=time.monotonic(), values=sorted(found, key=len, reverse=True))
    return _known["values"]


def redact(text: str) -> str:
    for value in _known_secrets():
        text = text.replace(value, "…")
    for pattern, new in _HIDE:
        text = pattern.sub(new, text)
    return text


# ---------------------------------------------------------------- Einträge

def add(text: str, art: str | None = None, detail: bool = False) -> None:
    global _nr
    text = redact(_ANSI.sub("", text).rstrip()[:20000])
    if not text.strip():
        return
    source = _SOURCE.match(text)
    if source:
        text = text[source.end():]
    art = art or ("fehler" if _BAD.search(text) else "warnung" if _WARN.search(text) else "info")
    with _lock:
        _nr += 1
        (_details if detail else _entries).append({"nr": _nr, "zeit": time.time(), "art": art, "detail": detail, "quelle": source.group(1) if source else None, "text": text[:6000]})


def detail(text: str, art: str = "info") -> None:
    """Eintrag nur für „Details“. Darf nie eine Arbeit abbrechen."""
    try:
        add(text, art, detail=True)
    except Exception:
        pass


def since(nr: int, details: bool = False) -> dict:
    with _lock:
        out = [e for e in _entries if e["nr"] > nr]
        if details:
            out = sorted(out + [e for e in _details if e["nr"] > nr], key=lambda e: e["nr"])
        return {"lauf": RUN, "eintraege": out}


_seen: dict[str, float] = {}


def _fresh(key: str, seconds: float = 60) -> bool:
    """Regelmäßige Abfragen nur einmal pro Minute zeigen, sonst sieht man vor lauter Wiederholungen nichts."""
    now = time.monotonic()
    if now - _seen.get(key, -1e9) < seconds:
        return False
    if len(_seen) > 2000:
        _seen.clear()
    _seen[key] = now
    return True


class Requests:
    """ASGI-Schicht: Anfragen der Oberfläche mit Ergebnis und Dauer. Nur der Pfad, in den Parametern können Zugangsdaten stecken."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] != "http" or not path.startswith("/api/") or path == "/api/log":
            return await self.app(scope, receive, send)
        t, code = time.monotonic(), [0]

        async def watch(message):
            if message["type"] == "http.response.start":
                code[0] = message["status"]
            await send(message)
        try:
            await self.app(scope, receive, watch)
        finally:
            took, method = time.monotonic() - t, scope["method"]
            if method != "GET" or code[0] >= 400 or not code[0] or took > 1 or _fresh(path):
                detail(f"Anfrage {method} {path} → {code[0] or 'abgebrochen'} ({took * 1000:.0f} ms)", "warnung" if code[0] >= 400 else "info")


class _Popen(subprocess.Popen):
    """Gestartete Programme mit Befehl, Dauer, Ergebnis und Fehlerausgabe."""

    def __init__(self, args, *a, **kw):
        self._t, self._told, self._show = time.monotonic(), False, False
        super().__init__(args, *a, **kw)
        try:
            parts = [args] if isinstance(args, (str, bytes, Path)) else list(args)
            parts = [p.decode(errors="replace") if isinstance(p, bytes) else str(p) for p in parts]
            self._name = Path(parts[0]).stem
            line = " ".join(f'"{p}"' if " " in p else p for p in (p if len(p) <= 600 else p[:600] + " […]" for p in [self._name, *parts[1:]]))
            self._show = _fresh("programm " + line)
            if self._show:
                detail(f"Programm #{self.pid}: {line}")
        except Exception:
            self._name = "?"

    def _finish(self, err=None) -> None:
        if self._told or self.returncode is None:
            return
        self._told = True
        bad = self.returncode != 0
        text = err.decode("utf-8", "replace") if isinstance(err, bytes) else err or ""
        if self._show or bad:
            detail(f"Programm #{self.pid} {self._name} beendet: Code {self.returncode} nach {time.monotonic() - self._t:.1f} s"
                   + (f"\n{text.strip()[-3000:]}" if text.strip() else ""), "warnung" if bad else "info")

    def communicate(self, *a, **kw):
        self._talking = True   # communicate ruft wait auf, die Ausgabe kommt erst danach
        try:
            out = super().communicate(*a, **kw)
        finally:
            self._talking = False
        self._finish(out[1])
        return out

    def wait(self, *a, **kw):
        code = super().wait(*a, **kw)
        if not getattr(self, "_talking", False):
            self._finish()
        return code


class _Library(logging.Handler):
    """Meldungen der Bibliotheken. Warnungen gehen wie bisher auf die Fehlerausgabe und damit ins normale Log."""

    def emit(self, record) -> None:
        try:
            text = f"{record.name}: {record.getMessage()}"
            if record.levelno >= logging.WARNING:
                if record.exc_info:
                    text += "\n" + logging.Formatter().formatException(record.exc_info)
                sys.stderr.write(text + "\n")
            else:
                detail(text)
        except Exception:
            pass


class _Tee:
    """Gibt alles unverändert weiter und sammelt nebenbei vollständige Ausgaben (print schreibt Text und Zeilenende getrennt)."""

    def __init__(self, stream):
        self._stream, self._buf, self._own, self._trace, self._last = stream, "", threading.RLock(), False, 0.0

    def write(self, text: str) -> int:
        n = self._stream.write(text) if self._stream else len(text)
        try:
            with self._own:
                self._collect(text)
        except Exception:   # das Log darf nie eine Arbeit abbrechen
            self._buf = ""
        return n

    def _collect(self, text: str) -> None:
        self._buf += text
        if "\n" in self._buf:
            done, self._buf = self._buf.rsplit("\n", 1)
            self._emit("\n".join(_BAR.sub(" ", line.rsplit("\r", 1)[-1]) if "\r" in line else line for line in done.split("\n")))
        elif "\r" in self._buf:   # Fortschrittsbalken (Modell-Download): höchstens alle 3 s eine Zeile
            parts = [p for p in self._buf.split("\r") if p.strip()]
            self._buf = "\r" + parts[-1] if parts else ""
            if parts:
                parts[-1] = _BAR.sub(" ", parts[-1])
            if parts and time.monotonic() - self._last > 3:
                self._last = time.monotonic()
                add(parts[-1], "info")

    def _emit(self, text: str) -> None:
        first = text.lstrip().startswith("Traceback (most recent")
        if self._trace or first:   # Fehlerberichte kommen zeilenweise, die letzte Zeile ist nicht eingerückt
            add(text, "fehler")
            last = text.split("\n")[-1]
            self._trace = (first and "\n" not in text) or last.startswith((" ", "\t")) or not last.strip()
        else:
            add(text)

    def flush(self) -> None:
        if self._stream:
            self._stream.flush()

    def __getattr__(self, name):
        return getattr(self._stream, name)


def windows_guard() -> None:
    """Für die Details: Sperrt Windows in diesem Prozess Verknüpfungen (siehe config._codex_releases)?"""
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    try:
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.GetCurrentProcess.restype = wintypes.HANDLE
        k.GetProcessMitigationPolicy.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, ctypes.c_size_t]
        flags = wintypes.DWORD()
        ok = k.GetProcessMitigationPolicy(k.GetCurrentProcess(), 16, ctypes.byref(flags), ctypes.sizeof(flags))
        detail(f"Windows sperrt Verknüpfungen (Redirection Guard): {('ja' if flags.value & 1 else 'nein') if ok else 'nicht feststellbar'}")
    except (OSError, AttributeError):
        pass


def install() -> None:
    if not isinstance(sys.stdout, _Tee):
        sys.stdout, sys.stderr = _Tee(sys.stdout), _Tee(sys.stderr)
        subprocess.Popen = _Popen
        # Hinweis auf ein Konto bei Hugging Face: für die frei verfügbaren Modelle unnötig, sieht aber nach einem Fehler aus
        logging.getLogger("huggingface_hub.utils._http").addFilter(lambda r: "unauthenticated requests" not in r.getMessage())
        root = logging.getLogger()
        root.addHandler(_Library())
        root.setLevel(logging.INFO)
        # Debug nur gezielt: requests_oauthlib z. B. schreibt darin Zugangsdaten mit
        for name in ("faster_whisper", "urllib3"):
            logging.getLogger(name).setLevel(logging.DEBUG)
