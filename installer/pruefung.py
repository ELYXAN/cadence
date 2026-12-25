"""Rauchtest der installierten Version (läuft im Installer-Workflow mit deren Python): Module laden, einen Short mit Bild,
Socials, Einstieg, Einblendungen, Zoom und Schnitten rendern, auf dem Prozessor transkribieren, NVIDIA-Zusatzdateien laden. Braucht Internet, aber keine Grafikkarte."""
import importlib
import io
import os
import pkgutil
import subprocess
import tempfile
from pathlib import Path

tmp = Path(tempfile.mkdtemp(prefix="cadence-prüfung "))
os.environ["CF_DATA_DIR"] = str(tmp / "data")

import cadence  # noqa: E402
from PIL import Image  # noqa: E402

for m in pkgutil.iter_modules(cadence.__path__):
    if m.name != "__main__":
        importlib.import_module(f"cadence.{m.name}")
import faster_whisper  # noqa: E402,F401

from cadence import broll, config, render  # noqa: E402

video = tmp / "quelle.mp4"
subprocess.run([config.ffmpeg_bin(), "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=8", "-f", "lavfi", "-i", "sine=f=300:d=8",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", str(video)], check=True)
buf = io.BytesIO()
Image.new("RGBA", (400, 300), (255, 0, 0, 255)).save(buf, "PNG")
bild = broll.save_image("Grün & Rot.png", buf.getvalue())
words = [{"word": w, "start": 1 + i * 0.8, "end": 1.6 + i * 0.8} for i, w in enumerate("Das hier ähm ist ein Test".split())]
clip = {"id": 1, "title": "Prüfung", "start": 0.5, "end": 7.0, "hook_text": "Läuft das?",
        "broll": [{"id": "b", "file": str(bild), "at": 3.4, "dur": 2, "box": [0.1, 0.1, 0.8, 0.3], "status": "aktiv"}],
        "fueller": {"items": [{"id": "f", "text": "ähm", "art": "laut", "start": 2.55, "end": 3.35, "aktiv": True}]},
        "teaser": {"start": 5.0, "end": 6.0, "genau": True}, "handschnitt": {"rein": [], "raus": [[6.6, 6.8, True]]},
        "feinschnitt": {"start": 0.5, "end": 7.0, "staerke": 14, "items": [
            {"id": "z", "art": "text", "stil": "zahl", "start": 1.0, "end": 1.5, "text": "300 € für *Größe*", "dur": 1.5, "y": None, "aktiv": True},
            {"id": "t", "art": "text", "stil": "text", "start": 4.0, "end": 4.5, "text": "Klingt *teuer*", "dur": 1.5, "y": None, "aktiv": True},
            {"id": "n", "art": "zoom", "start": 5.0, "end": 6.0, "text": "", "aktiv": True}]}}
out = render.render_clip(video, clip, words, tmp / "clips", layout="fit", opts={"jumpcuts": False, "teaser": True, "caption_cfg": None, "socials_cfg": {
    "handles": {"spotify": "Test", "applepodcasts": "Test"}, "mode": "outro", "text": "Folg mir", "seconds": 0}})
assert out.stat().st_size > 50_000, out
assert clip["cuts"] == 2 and clip["broll_count"] == 1 and clip["zooms"] == 1 and len(clip["kontrollzeiten"]) == 3, clip
assert abs(clip["rendered_duration"] - (1.0 + 6.5 - 0.8 - 0.2 + 2.5)) < 0.2, clip["rendered_duration"]

# Whisper ohne NVIDIA-Karte: muss auf dem Prozessor durchlaufen
import ctypes  # noqa: E402

from cadence import gpu, transcribe  # noqa: E402

assert not gpu.libs_ready() and not gpu.status()["offer"], gpu.status()
transcribe.transcribe(video, tmp / "transkript.json", model_name="tiny")
# Zusatzdateien wie auf einem PC mit Karte laden; Windows muss sie öffnen können (rechnen geht hier nicht)
gpu.BASE.mkdir(parents=True)
gpu._download()
assert gpu.status()["download"]["status"] == "fertig" and gpu.libs_ready(), gpu.status()
gpu._add_dll_dirs()
for name in gpu.NEEDED:
    ctypes.WinDLL(name)
# ChatGPT einrichten wie in der App: Windows PowerShell 5.1 mit geladenem PSReadLine, daran scheiterte OpenAIs Installer (llm.CODEX_WIN)
from cadence import llm  # noqa: E402

prop = "[bool][System.Runtime.InteropServices.RuntimeInformation].GetProperty('OSArchitecture')"
subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
                f"Import-Module PSReadLine; Write-Host 'OSArchitecture vorhanden:' ({prop}); {llm.CODEX_WIN}"], check=True, timeout=600)
codex = config.codex_bin()
assert config._codex_releases(), "Codex nicht im echten Ordner"
print("Codex:", subprocess.run([str(codex), "--version"], capture_output=True, text=True, check=True).stdout.strip())
print("Prüfung bestanden:", cadence.__version__, out.name, clip["rendered_duration"], "s", config.video_encoder()[1])
