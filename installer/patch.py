"""Schnell-Patch für den Testkanal bauen und hochladen (Hintergründe: cadence/patch.py, docs/INSTALLER.md).

  .venv/bin/python installer/patch.py "Was ist neu"                     bauen, prüfen, hochladen
  python installer/patch.py "Notiz" --nur-bauen ORDNER --nr 1 --ohne-web    nur Dateien erzeugen (Installer-Prüfung)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TAG = "testkanal"
CONTENT = ["content/kanal.md", "content/playbooks"]
# Das steckt nur im Installer. Hat es sich seit dem Release geändert, hilft kein Patch
FIXED = ["requirements.txt", "installer/versionen.txt", "installer/start.py", "installer/Cadence.cs", "installer/cadence.wxs", "installer/build.py"]


def out(*cmd, check: bool = True) -> str:
    p = subprocess.run([str(c) for c in cmd], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    if check and p.returncode:
        raise SystemExit(f"{' '.join(map(str, cmd[:4]))}: {p.stderr.strip() or p.stdout.strip()}")
    return p.stdout.strip() if not p.returncode else ""


def build(folder: Path, nr: int, basis: str, note: str) -> dict:
    """patch-<nr>.zip und neu.json in folder schreiben."""
    info = {"nr": nr, "basis": basis, "notiz": note, "zeit": datetime.now().astimezone().isoformat(timespec="seconds")}
    files = [f for f in out("git", "-c", "core.quotepath=off", "ls-files", "--cached", "--others", "--exclude-standard", "cadence", *CONTENT).splitlines() if (ROOT / f).is_file()]
    dist = ROOT / "web" / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("web/dist fehlt")
    z = folder / f"patch-{nr}.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as f:
        f.writestr("patch.json", json.dumps(info, ensure_ascii=False))
        for name in files:  # nur, was auch ins Repo darf, nie Zugangsdaten
            if name == "cadence/__init__.py":   # Patches tragen immer die Nummer der installierten Version
                text = (ROOT / name).read_text(encoding="utf-8")
                f.writestr(name, re.sub(r'__version__ = ".+?"', f'__version__ = "{basis}"', text))
            else:
                f.write(ROOT / name, name)
        for p in sorted(dist.rglob("*")):
            if p.is_file():
                f.write(p, p.relative_to(ROOT).as_posix())
    info |= {"sha256": hashlib.sha256(z.read_bytes()).hexdigest(), "size": z.stat().st_size}
    (folder / "neu.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf-8")
    return info


def probe(z: Path) -> None:
    """Startet der Patch überhaupt? Auspacken und die App laden."""
    with tempfile.TemporaryDirectory(prefix="cadence-patch-", ignore_cleanup_errors=True) as tmp:
        with zipfile.ZipFile(z) as f:
            f.extractall(tmp)
        code = "import sys; sys.path.insert(0, sys.argv[1]); import cadence.api, cadence.render, cadence.preview, cadence.jobs; assert cadence.__file__.startswith(sys.argv[1])"
        p = subprocess.run([sys.executable, "-c", code, tmp], cwd=tmp, capture_output=True, text=True, encoding="utf-8",
                           env={**__import__("os").environ, "CF_DATA_DIR": str(Path(tmp) / "data"), "CADENCE_TESTSERVER": "1"})
        if p.returncode:
            raise SystemExit(f"Der Patch startet nicht:\n{p.stderr[-1500:]}")


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("notiz")
    a.add_argument("--nur-bauen", metavar="ORDNER")
    a.add_argument("--nr", type=int, default=1)
    a.add_argument("--ohne-web", action="store_true")
    a = a.parse_args()
    version = re.search(r'__version__ = "(.+?)"', (ROOT / "cadence" / "__init__.py").read_text(encoding="utf-8")).group(1)
    if not a.ohne_web:
        npx = shutil.which("npx")
        p = subprocess.run([npx, "vite", "build"], cwd=ROOT / "web", capture_output=True, text=True, encoding="utf-8")
        if p.returncode:
            raise SystemExit(f"Oberfläche baut nicht:\n{p.stderr[-1500:]}")
    if a.nur_bauen:
        folder = Path(a.nur_bauen)
        folder.mkdir(parents=True, exist_ok=True)
        print(build(folder, a.nr, version, a.notiz))
        return

    tag = json.loads(out("gh", "release", "view", "--json", "tagName"))["tagName"]
    out("git", "fetch", "-q", "origin", f"refs/tags/{tag}:refs/tags/{tag}")
    changed = out("git", "diff", "--name-only", tag, "--", *FIXED)
    if changed:
        raise SystemExit(f"Kein Patch möglich, das braucht einen neuen Installer. Seit {tag} geändert:\n{changed}")
    if not out("git", "ls-tree", tag, "installer/start.py"):
        raise SystemExit(f"{tag} kann noch keine Patches einspielen.")
    with tempfile.TemporaryDirectory(prefix="cadence-patch-") as tmp:
        assets = [x["name"] for x in json.loads(out("gh", "release", "view", TAG, "--json", "assets", check=False) or '{"assets": []}')["assets"]]
        old = sorted(int(m.group(1)) for m in (re.fullmatch(r"patch-(\d+)\.zip", n) for n in assets) if m)
        info = build(Path(tmp), (old[-1] if old else 0) + 1, tag.removeprefix("v"), a.notiz)
        z = Path(tmp) / f"patch-{info['nr']}.zip"
        probe(z)
        if not out("gh", "release", "view", TAG, "--json", "tagName", check=False):
            out("gh", "release", "create", TAG, "--prerelease", "--title", "Testkanal", "--notes",
                "Schnell-Patches für Cadence-Installationen mit eingeschaltetem Testkanal. Zum Installieren bitte den neuesten normalen Release nehmen.")
        out("gh", "release", "upload", TAG, z)                                  # erst das Paket …
        out("gh", "release", "upload", TAG, Path(tmp) / "neu.json", "--clobber")  # … dann der Hinweis darauf
        for nr in old[:-2]:
            out("gh", "release", "delete-asset", TAG, f"patch-{nr}.zip", "--yes", check=False)
    print(f"Testversion {info['nr']} für {tag} ist online ({info['size'] / 1e6:.1f} MB): {a.notiz}")


if __name__ == "__main__":
    main()
