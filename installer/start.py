"""Startet den Cadence-Server der installierten Version, auf Wunsch mit einem Schnell-Patch (cadence/patch.py).

Aufgerufen von installer/Cadence.cs. Dieses Skript selbst wird nie gepatcht, deshalb bleibt es klein: Patch auswählen, sonst die installierte
Version nehmen. Ein Patch gilt erst als gut, wenn der Server damit geantwortet hat (Datei „ok“). Liegt beim Start noch „versuch“ da, kam er
nicht hoch, dann läuft wieder die Version davor.
"""
import json
import os
import re
import runpy
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent


def read(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def usable(folder: Path, nr, version: str) -> bool:
    d = folder / str(nr)
    return isinstance(nr, int) and read(d / "patch.json").get("basis") == version and (d / "cadence" / "__main__.py").is_file()


def choose(folder: Path, version: str) -> int | None:
    stand = read(folder / "stand.json")
    now, before = stand.get("aktiv"), stand.get("vorher")
    tried, back = folder / "versuch", folder / "zurueck"
    if back.exists():
        now = before = None
    elif tried.exists() and now is not None:
        (folder / "fehler.json").write_text(json.dumps({"nr": now}), encoding="utf-8")
        print(f"Testversion {now} ist nicht gestartet, Cadence nimmt die Version davor.", flush=True)
        now, before = (before if before != now else None), None
    if not usable(folder, now, version):    # auch nach einem Update: Patches gehören zu genau einer Version
        now = None
    if {"aktiv": now, "vorher": before} != stand:
        (folder / "stand.json").write_text(json.dumps({"aktiv": now, "vorher": before}), encoding="utf-8")
    back.unlink(missing_ok=True)
    tried.unlink(missing_ok=True)
    if now is not None and not (folder / str(now) / "ok").exists():
        tried.write_text(str(now), encoding="utf-8")
    return now


def main() -> None:
    root, nr = BASE, None
    folder = os.environ.get("CADENCE_PATCH_DIR")
    if folder and Path(folder).is_dir():
        version = re.search(r'__version__ = "(.+?)"', (BASE / "cadence" / "__init__.py").read_text(encoding="utf-8")).group(1)
        try:
            nr = choose(Path(folder), version)
        except OSError as e:
            print(f"Testversion nicht nutzbar: {e}", flush=True)
    if nr is not None:
        root = Path(folder) / str(nr)
        os.environ["CADENCE_PATCH"] = str(nr)
        print(f"Testversion {nr}", flush=True)
    sys.path.insert(0, str(root))
    os.chdir(root)
    runpy.run_module("cadence", run_name="__main__", alter_sys=True)


if __name__ == "__main__":
    main()
