"""Schnell-Patches an einer laufenden Installation prüfen: einspielen, zurücknehmen, kaputter Patch fällt von selbst zurück.
Aufruf: python installer/pruefung_patch.py PORT. Cadence muss mit CADENCE_PATCH_URL=http://127.0.0.1:8012/ gestartet sein. Danach läuft Patch 1."""
import functools
import hashlib
import http.server
import json
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

URL = f"http://127.0.0.1:{sys.argv[1]}"
HERE = Path(__file__).resolve().parent
tmp = Path(tempfile.mkdtemp(prefix="cadence-patch-"))


def call(method: str, path: str, body=None) -> dict:
    r = urllib.request.Request(URL + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=60) as f:
        return json.load(f)


def wait(what: str, ok) -> dict:
    t, last = time.time(), None
    while time.time() - t < 150:
        try:
            urllib.request.urlopen(URL + "/api/config", timeout=5).read()
            last = call("GET", "/api/update")["patch"]
            if ok(last):
                print(f"{what}: {time.time() - t:.1f} s", flush=True)
                return last
        except (OSError, urllib.error.URLError, ValueError):
            pass
        time.sleep(0.3)
    raise SystemExit(f"{what}: klappt nicht, Stand {last}")


def offer(nr: int, files: dict[str, str]) -> None:
    """Patch bauen, einzelne Dateien darin ersetzen und anbieten."""
    subprocess.run([sys.executable, HERE / "patch.py", f"Probe {nr}", "--nur-bauen", tmp / "roh", "--nr", str(nr), "--ohne-web"], check=True)
    with zipfile.ZipFile(tmp / "roh" / f"patch-{nr}.zip") as a, zipfile.ZipFile(tmp / f"patch-{nr}.zip", "w", zipfile.ZIP_DEFLATED) as b:
        for n in a.namelist():
            b.writestr(n, files.get(n, a.read(n)))
    data = (tmp / f"patch-{nr}.zip").read_bytes()
    info = json.loads((tmp / "roh" / "neu.json").read_text(encoding="utf-8")) | {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
    (tmp / "neu.json").write_text(json.dumps(info), encoding="utf-8")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 8012), functools.partial(Quiet, directory=str(tmp))).serve_forever, daemon=True).start()
index = (HERE.parent / "web" / "dist" / "index.html").read_text(encoding="utf-8")
offer(1, {"web/dist/index.html": index + "<!-- patch eins -->"})
assert call("GET", "/api/update?suchen=true")["patch"]["neu"] is None, "Testkanal muss anfangs aus sein"
call("PUT", "/api/settings", {"app": {"testkanal": True}})
assert call("GET", "/api/update?suchen=true")["patch"]["neu"]["nr"] == 1
call("POST", "/api/patch/install")
wait("Patch 1 läuft nach", lambda p: p["aktiv"] == 1)
assert b"patch eins" in urllib.request.urlopen(URL + "/").read(), "Oberfläche kommt nicht aus dem Patch"

call("POST", "/api/patch/zurueck")
wait("Zurück zur installierten Version nach", lambda p: p["aktiv"] is None)
assert b"patch eins" not in urllib.request.urlopen(URL + "/").read()
call("GET", "/api/update?suchen=true")
call("POST", "/api/patch/install")
wait("Patch 1 noch einmal nach", lambda p: p["aktiv"] == 1)

offer(2, {"cadence/api.py": "das ist kein Python("})
call("POST", "/api/patch/install")
p = wait("Kaputter Patch 2 zurückgenommen nach", lambda p: p["aktiv"] == 1 and p["gescheitert"] == 2)

# falsche Prüfsumme und fremde Dateien werden abgewiesen
offer(3, {})
info = json.loads((tmp / "neu.json").read_text(encoding="utf-8"))
(tmp / "neu.json").write_text(json.dumps(info | {"sha256": "0" * 64}), encoding="utf-8")
bad = tmp / "patch-4.zip"
with zipfile.ZipFile(bad, "w") as z:
    z.writestr("patch.json", json.dumps({"nr": 4, "basis": info["basis"]}))
    z.writestr("../boese.txt", "x")
for text in ("beschädigt", "unerwartete Datei"):
    try:
        call("POST", "/api/patch/install")
        raise SystemExit(f"nicht abgewiesen: {text}")
    except urllib.error.HTTPError as e:
        detail = json.load(e)["detail"]
        assert re.search(text, detail), detail
    (tmp / "neu.json").write_text(json.dumps(info | {"nr": 4, "sha256": hashlib.sha256(bad.read_bytes()).hexdigest()}), encoding="utf-8")
assert call("GET", "/api/update")["patch"]["aktiv"] == 1
print("Schnell-Patches klappen")
