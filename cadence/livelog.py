"""Live-Log: alles, was der Server ausgibt, landet zusätzlich hier und erscheint in der App (`web/src/components/LiveLog.jsx`).

Nur im Speicher und nur die letzten Einträge. Auf Dauer stehen dieselben Zeilen in `cadence.log` (installierte Version) und im Protokoll des Jobs.
"""
from __future__ import annotations

import re
import sys
import threading
import time
from collections import deque

MAX = 2000
_entries: deque = deque(maxlen=MAX)
_lock = threading.Lock()
_nr = 0
RUN = str(time.time_ns())   # neuer Wert nach jedem Neustart, damit die Oberfläche von vorn anfängt

_BAD = re.compile(r"^\s*(fehler\b|error\b|critical\b|traceback|exception in|[\w.]*(error|exception)\b\s*:)", re.I)
_WARN = re.compile(r"warn|übersprungen|nicht möglich|nicht nutzbar|teilweise fehlgeschlagen|teilweise ausgefallen", re.I)
_SOURCE = re.compile(r"^\[([^\]\n]{1,120})\] ")
_ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def add(text: str, art: str | None = None) -> None:
    global _nr
    text = _ANSI.sub("", text).rstrip()
    if not text.strip():
        return
    source = _SOURCE.match(text)
    if source:
        text = text[source.end():]
    art = art or ("fehler" if _BAD.search(text) else "warnung" if _WARN.search(text) else "info")
    with _lock:
        _nr += 1
        _entries.append({"nr": _nr, "zeit": time.time(), "art": art, "quelle": source.group(1) if source else None, "text": text[:6000]})


def since(nr: int) -> dict:
    with _lock:
        return {"lauf": RUN, "eintraege": [e for e in _entries if e["nr"] > nr]}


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
            self._emit("\n".join(line.rsplit("\r", 1)[-1] for line in done.split("\n")))
        elif "\r" in self._buf:   # Fortschrittsbalken (Modell-Download): höchstens alle 3 s eine Zeile
            parts = [p for p in self._buf.split("\r") if p.strip()]
            self._buf = "\r" + parts[-1] if parts else ""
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


def install() -> None:
    if not isinstance(sys.stdout, _Tee):
        sys.stdout, sys.stderr = _Tee(sys.stdout), _Tee(sys.stderr)
