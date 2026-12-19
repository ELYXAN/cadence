"""Sprachausgabe mit Chatterbox Multilingual (Resemble AI, MIT-Lizenz).

Läuft in einer eigenen Python-Umgebung (.venv-tts), weil Chatterbox eine andere PyTorch-Version
braucht. Nur Standardbibliothek plus torch/chatterbox.

Dauerbetrieb: Das Modell wird einmal geladen, dann kommen Aufträge zeilenweise als JSON über stdin:
  {"id": "...", "text": "...", "out": "pfad.wav", "seed": 1, "exaggeration": 0.5, "cfg_weight": 0.5,
   "temperature": 0.7, "reference": "pfad.wav" | null}
Antworten auf stdout: "BEREIT" nach dem Laden, je Auftrag "FERTIG <id>" oder "FEHLER <id> <text>".
Eine Leerzeile oder {"quit": true} beendet den Worker.
"""
import json
import sys
import traceback

import torch
import torchaudio as ta


def main() -> None:
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = ChatterboxMultilingualTTS.from_pretrained(device=device)
    print("BEREIT", model.sr, flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            break
        job = json.loads(line)
        if job.get("quit"):
            break
        try:
            torch.manual_seed(int(job.get("seed", 0)))
            wav = model.generate(
                job["text"], language_id=job.get("language", "de"), audio_prompt_path=job.get("reference"),
                exaggeration=float(job.get("exaggeration", 0.5)), cfg_weight=float(job.get("cfg_weight", 0.5)),
                temperature=float(job.get("temperature", 0.7)),
            )
            ta.save(job["out"], wav.cpu(), model.sr, encoding="PCM_S", bits_per_sample=16)
            print(f"FERTIG {job['id']}", flush=True)
        except Exception as exc:  # einzelner Satz schlägt fehl → weitermachen
            traceback.print_exc(file=sys.stderr)
            print(f"FEHLER {job['id']} {type(exc).__name__}: {exc}".replace("\n", " "), flush=True)


if __name__ == "__main__":
    main()
