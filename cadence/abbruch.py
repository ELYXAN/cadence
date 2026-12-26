"""Laufende Arbeit abbrechen: Jeder Lauf der Warteschlange bekommt ein `Signal`. Ist es gesetzt, enden gestartete Programme (ffmpeg, ChatGPT, Claude)
sofort und der nächste `pruefen()` wirft `Abgebrochen`. Außerhalb eines Laufs (Knöpfe im Clip-Studio, Analyse) ändert sich nichts.

Wer in einem Lauf Threads startet, nimmt `Pool` statt ThreadPoolExecutor, sonst wissen die Threads nichts vom Signal.
"""
from __future__ import annotations

import os
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from contextvars import ContextVar, copy_context


class Abgebrochen(BaseException):
    """Absichtlich keine Exception: „Weiter ohne diesen Schritt“ (except Exception) darf einen Abbruch nicht verschlucken."""


class Signal:
    def __init__(self):
        self.gesetzt = False
        self._lock = threading.Lock()
        self._programme: set[subprocess.Popen] = set()

    def setzen(self) -> None:
        with self._lock:
            self.gesetzt = True
            running = list(self._programme)
        for p in running:
            _beenden(p)

    def _dazu(self, p: subprocess.Popen) -> None:
        with self._lock:
            self._programme.add(p)
            late = self.gesetzt
        if late:   # zwischen Start und Anmeldung abgebrochen
            _beenden(p)

    def _weg(self, p: subprocess.Popen) -> None:
        with self._lock:
            self._programme.discard(p)


_signal: ContextVar[Signal | None] = ContextVar("cadence_abbruch", default=None)


def beginnen(signal: Signal | None) -> None:
    _signal.set(signal)


def pruefen() -> None:
    s = _signal.get()
    if s and s.gesetzt:
        raise Abgebrochen


def _beenden(p: subprocess.Popen) -> None:
    if p.poll() is not None:
        return
    try:
        if os.name == "nt":   # auch die Unterprogramme: Codex und Claude starten oft über eine Hülle
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
        else:
            p.terminate()   # die Hülle von Codex reicht das weiter
    except (OSError, subprocess.SubprocessError):
        pass
    t = threading.Timer(3, lambda: p.poll() is None and p.kill())
    t.daemon = True
    t.start()


@contextmanager
def beobachtet(p: subprocess.Popen):
    """Programm beim Abbruch beenden, solange der Block läuft."""
    s = _signal.get()
    if s:
        s._dazu(p)
    try:
        yield p
    finally:
        if s:
            s._weg(p)


def run(cmd, *, input=None, timeout=None, capture_output=False, check=False, **kw) -> subprocess.CompletedProcess:
    """Wie subprocess.run, aber abbrechbar."""
    pruefen()
    if capture_output:
        kw.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if input is not None:
        kw["stdin"] = subprocess.PIPE
    with subprocess.Popen(cmd, **kw) as p, beobachtet(p):
        try:
            out, err = p.communicate(input, timeout=timeout)
        except BaseException:
            p.kill()
            raise
    pruefen()
    if check and p.returncode:
        raise subprocess.CalledProcessError(p.returncode, cmd, out, err)
    return subprocess.CompletedProcess(cmd, p.returncode, out, err)


class Pool(ThreadPoolExecutor):
    """ThreadPoolExecutor, dessen Threads zum selben Lauf gehören."""

    def submit(self, fn, /, *args, **kw):
        return super().submit(copy_context().run, fn, *args, **kw)
