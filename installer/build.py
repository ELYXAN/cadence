"""Baut den Windows-Installer: build/Cadence-<version>.msi (Ablauf und Hintergründe: docs/INSTALLER.md).

  .venv\\Scripts\\python installer\\build.py            alles
  .venv\\Scripts\\python installer\\build.py --schnell  Python-Pakete aus dem letzten Lauf behalten

Der Installer enthält Python, alle Pakete, ffmpeg und die fertige Oberfläche. Die NVIDIA-Bibliotheken für Whisper (über 1 GB)
lädt Cadence bei Bedarf selbst (cadence/gpu.py).
Nie enthalten: data/ (Videos, Einstellungen, Zugangsdaten).
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import uuid
import zipfile
from pathlib import Path
from xml.sax.saxutils import quoteattr

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
HERE, BUILD = ROOT / "installer", ROOT / "build"
STAGE, CACHE = BUILD / "Cadence", BUILD / "cache"
VERSION = re.search(r'__version__ = "(.+?)"', (ROOT / "cadence" / "__init__.py").read_text(encoding="utf-8")).group(1)
PY = ".".join(map(str, sys.version_info[:3]))
CSC = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
DOWNLOADS = {  # Datei → (Adresse, SHA-256 oder None = nur anzeigen)
    "python.zip": (f"https://www.python.org/ftp/python/{PY}/python-{PY}-embed-amd64.zip",
                   {"3.13.4": "514ca14ec356ecb7749a7c0a1ef1eac9fd9c67d57af4812cb1f0822b0d3a85e8"}.get(PY)),
    "wix.zip": ("https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip", None),
}
SKIP = {"transformers",          # bräuchte PyTorch (4 GB): Lachen erkennt Cadence dann nur aus dem Text
        "nvidia-cublas-cu12", "nvidia-cudnn-cu12"}   # lädt cadence/gpu.py, wenn eine NVIDIA-Karte da ist
CONTENT = ["content/kanal.md", "content/playbooks", "content/references"]
NAMESPACE = uuid.UUID("6f0d3c1e-6b0f-4c39-9a53-0f3f5b1c9ad2")  # nie ändern: feste Komponenten-IDs für Updates


def run(*cmd, **kw) -> None:
    subprocess.run([str(c) for c in cmd], check=True, **kw)


def fetch(name: str) -> Path:
    url, sha = DOWNLOADS[name]
    f = CACHE / name
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(url, f)
    got = hashlib.sha256(f.read_bytes()).hexdigest()
    if sha and got != sha:
        raise SystemExit(f"{name}: Prüfsumme passt nicht ({got})")
    print(f"  {name} sha256 {got}")
    return f


def python_runtime() -> None:
    py = STAGE / "python"
    shutil.rmtree(py, ignore_errors=True)
    with zipfile.ZipFile(fetch("python.zip")) as z:
        z.extractall(py)
    pth = next(py.glob("python3*._pth"))
    pth.write_text(f"{pth.stem}.zip\n.\nLib\\site-packages\n..\\app\nimport site\n", encoding="utf-8")
    for dll in ("msvcp140", "msvcp140_1", "msvcp140_2", "vcomp140", "concrt140"):  # C++-Laufzeit, fehlt auf frischen PCs
        shutil.copy2(Path(os.environ["WINDIR"]) / "System32" / f"{dll}.dll", py)
    site = py / "Lib" / "site-packages"
    reqs = [r for r in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()
            if r.strip() and not r.startswith("#") and re.split(r"[^\w-]", r)[0] not in SKIP]
    (BUILD / "req.txt").write_text("\n".join(reqs), encoding="utf-8")
    freeze = subprocess.run([sys.executable, "-m", "pip", "freeze"], capture_output=True, text=True, check=True).stdout
    (BUILD / "versionen.txt").write_text("\n".join(x for x in freeze.splitlines() if "==" in x and not x.startswith("torch")), encoding="utf-8")
    # dieselben Versionen wie in der Entwicklung
    run(sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "--only-binary", ":all:", "--no-binary", "docopt",
        "--target", site, "-r", BUILD / "req.txt", "-c", BUILD / "versionen.txt")
    for f in (site / "googleapiclient/discovery_cache/documents").glob("*.json"):  # 100 MB, gebraucht werden zwei
        if f.name not in ("youtube.v3.json", "youtubeAnalytics.v2.json"):
            f.unlink()
    shutil.rmtree(site / "bin", ignore_errors=True)
    if (site / "nvidia").exists():
        raise SystemExit("Die NVIDIA-Bibliotheken gehören nicht in den Installer (cadence/gpu.py)")
    run(sys.executable, "-m", "compileall", "-q", "-j", "0", "--invalidation-mode", "unchecked-hash", site, stdout=subprocess.DEVNULL)


def app_files() -> None:
    app = STAGE / "app"
    shutil.rmtree(app, ignore_errors=True)
    run("cmd", "/c", "npx", "vite", "build", cwd=ROOT / "web", stdout=subprocess.DEVNULL)
    tracked = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "cadence", *CONTENT], cwd=ROOT,
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout.split("\0")
    for name in filter(None, tracked):  # nur Dateien, die auch ins Repo dürfen – nie Zugangsdaten
        if (ROOT / name).exists():
            (app / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, app / name)
    shutil.copytree(ROOT / "web" / "dist", app / "web" / "dist")
    shutil.copy2(HERE / "start.py", app)
    run(sys.executable, "-m", "compileall", "-q", "--invalidation-mode", "unchecked-hash", app / "cadence")

    from cadence import config
    ff = Path(config.ffmpeg_bin()).parent
    (STAGE / "ffmpeg").mkdir(exist_ok=True)
    for f in (ff / "ffmpeg.exe", ff / "ffprobe.exe", ff.parent / "LICENSE", ff.parent / "README.txt"):
        shutil.copy2(f, STAGE / "ffmpeg")

    icon()
    run(CSC, "/nologo", "/target:winexe", "/platform:x64", "/codepage:65001", f"/win32icon:{BUILD / 'cadence.ico'}",
        "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", f"/out:{STAGE / 'Cadence.exe'}", HERE / "Cadence.cs")


def icon() -> None:
    """web/public/favicon.svg nachgezeichnet (Pillow kann kein SVG)."""
    from PIL import Image, ImageDraw
    s = 16
    a, b = (0xFF, 0x7A, 0x3D), (0xFF, 0x3D, 0x7F)
    n = 32 * s
    img = Image.new("RGB", (n, n))
    px = img.load()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * n)
            px[x, y] = tuple(round(p + (q - p) * t) for p, q in zip(a, b))
    d = ImageDraw.Draw(img)
    for x, y, h in ((6.5, 13, 6), (11.6, 8.5, 15), (16.8, 11, 10), (22, 14, 4)):
        d.rounded_rectangle([x * s, y * s, (x + 3.4) * s, (y + h) * s], 1.7 * s, fill="white")
    mask = Image.new("L", (n, n))
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], 9 * s, fill=255)
    img.putalpha(mask)
    img.resize((256, 256), Image.LANCZOS).save(BUILD / "cadence.ico", sizes=[(i, i) for i in (16, 24, 32, 48, 64, 128, 256)])


def wxs_files() -> int:
    """files.wxs: jede Datei eine Komponente mit fester ID (aus dem Pfad), damit Updates sauber ersetzen."""
    refs, count = [], 0

    def ident(prefix: str, rel: str) -> str:
        return prefix + hashlib.md5(rel.encode()).hexdigest()

    def walk(folder: Path, out: list[str]) -> None:
        nonlocal count
        for f in sorted(folder.iterdir()):
            rel = f.relative_to(STAGE).as_posix()
            if f.is_dir():
                out.append(f"<Directory Id={quoteattr(ident('d', rel))} Name={quoteattr(f.name)}>")
                walk(f, out)
                out.append("</Directory>")
            else:
                fid = "CadenceExe" if rel == "Cadence.exe" else ident("f", rel)
                cid = ident("c", rel)
                out.append(f'<Component Id="{cid}" Guid="{uuid.uuid5(NAMESPACE, rel)}" Win64="yes">'
                           f'<File Id="{fid}" KeyPath="yes" Source={quoteattr(str(f))}/></Component>')
                refs.append(f'<ComponentRef Id="{cid}"/>')
                count += 1

    body: list[str] = []
    walk(STAGE, body)
    (BUILD / "files.wxs").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">'
        '<Fragment><DirectoryRef Id="INSTALLFOLDER">\n' + "\n".join(body) + "\n</DirectoryRef></Fragment>"
        '<Fragment><ComponentGroup Id="Files">\n' + "\n".join(refs) + "\n</ComponentGroup></Fragment></Wix>", encoding="utf-8")
    return count


def msi() -> Path:
    wix = CACHE / "wix"
    if not (wix / "light.exe").exists():
        with zipfile.ZipFile(fetch("wix.zip")) as z:
            z.extractall(wix)
    print(f"  {wxs_files()} Dateien")
    out = BUILD / f"Cadence-{VERSION}.msi"
    run(wix / "candle.exe", "-nologo", "-arch", "x64", f"-dVersion={VERSION}", f"-dIcon={BUILD / 'cadence.ico'}", "-ext", "WixUIExtension",
        "-ext", "WixUtilExtension", "-out", str(BUILD) + "\\", HERE / "cadence.wxs", BUILD / "files.wxs")
    # ICE38/64/91: Regeln für Programme im Benutzerprofil, die auch auf wandernde Profile zielen; ICE60: Schriftdateien im Programmordner
    run(wix / "light.exe", "-nologo", "-cultures:de-de", "-sice:ICE38", "-sice:ICE64", "-sice:ICE91", "-sice:ICE60", "-spdb",
        "-ext", "WixUIExtension", "-ext", "WixUtilExtension", "-out", out, BUILD / "cadence.wixobj", BUILD / "files.wixobj")
    return out


if __name__ == "__main__":
    BUILD.mkdir(exist_ok=True)
    if "--schnell" not in sys.argv or not (STAGE / "python").exists():
        print("Python und Pakete …", flush=True)
        python_runtime()
    print("App, ffmpeg, Startprogramm …", flush=True)
    app_files()
    if "--ohne-msi" not in sys.argv:
        print("Installer packen …", flush=True)
        f = msi()
        print(f"Fertig: {f} ({f.stat().st_size / 1e6:.0f} MB)\nsha256 {hashlib.sha256(f.read_bytes()).hexdigest()}")
