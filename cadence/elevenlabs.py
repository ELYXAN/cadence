"""ElevenLabs-Anbindung: Sprachausgabe, Instant Voice Cloning, Stimmen- und Guthabenabfrage.

Einrichtung: elevenlabs.io → Profil → API-Schlüssel erstellen → in Cadence unter „Einstellungen → KI-Stimme“
eintragen. Stimmklon braucht mindestens das Starter-Abo; das Free-Abo erlaubt keine kommerzielle Nutzung.
Abgerechnet wird nach Zeichen (≈ 1 Credit pro Zeichen bei v4/v3/Multilingual v2).
"""
from __future__ import annotations

import re
import subprocess
import time
from pathlib import Path

import requests

from . import accounts, config

API = "https://api.elevenlabs.io"
KEY_FILE = "elevenlabs.json"
PREFERRED_MODELS = ["eleven_v4", "eleven_multilingual_v2", "eleven_v3", "eleven_flash_v2_5"]
SAFE_CHUNK = 4500  # Zeichen pro Anfrage; längere Abschnitte werden an Satzgrenzen geteilt

_cache: dict = {}


class ElevenLabsError(RuntimeError):
    pass


# ---------------------------------------------------------------- Schlüssel & Konto

def save_key(key: str) -> dict:
    key = key.strip()
    if not key:
        raise ElevenLabsError("Bitte einen API-Schlüssel eingeben.")
    old = accounts.read_json(accounts.secret_path(KEY_FILE), {}) or {}
    accounts.write_json(accounts.secret_path(KEY_FILE), {**old, "key": key})
    _cache.clear()
    try:
        return subscription(refresh=True)
    except ElevenLabsError:
        accounts.write_json(accounts.secret_path(KEY_FILE), old)  # ungültigen Schlüssel nicht behalten
        raise


def remove_key() -> None:
    accounts.secret_path(KEY_FILE).unlink(missing_ok=True)
    _cache.clear()


def has_key() -> bool:
    return bool((accounts.read_json(accounts.secret_path(KEY_FILE)) or {}).get("key"))


def _key() -> str:
    data = accounts.read_json(accounts.secret_path(KEY_FILE)) or {}
    if not data.get("key"):
        raise ElevenLabsError("Kein ElevenLabs-API-Schlüssel hinterlegt (Konten → ElevenLabs).")
    return data["key"]


def _request(method: str, path: str, timeout: float = 60, **kwargs) -> requests.Response:
    headers = {"xi-api-key": _key(), **kwargs.pop("headers", {})}
    try:
        r = requests.request(method, f"{API}{path}", headers=headers, timeout=timeout, **kwargs)
    except requests.RequestException as exc:
        raise ElevenLabsError(f"ElevenLabs nicht erreichbar: {exc}")
    if r.status_code >= 400:
        raise ElevenLabsError(_error_text(r))
    return r


def _error_text(r: requests.Response) -> str:
    try:
        data = r.json()
        detail = data.get("detail", data)
        if isinstance(detail, dict):
            status, msg = detail.get("status", ""), detail.get("message", str(detail))
        elif isinstance(detail, list):
            status, msg = "", "; ".join(d.get("msg", str(d)) for d in detail)
        else:
            status, msg = "", str(detail)
    except ValueError:
        status, msg = "", r.text[:300]
    hints = {
        401: "API-Schlüssel ungültig oder abgelaufen.",
        402: "Kein Guthaben mehr bzw. Funktion im aktuellen Abo nicht enthalten.",
        429: "Zu viele Anfragen gleichzeitig – kurz warten.",
    }
    if "quota" in status or "quota" in msg.lower():
        return f"ElevenLabs: Monatliches Zeichenkontingent aufgebraucht. ({msg})"
    if "voice_clone" in status or "instant voice cloning" in msg.lower():
        return f"ElevenLabs: Stimmklon ist in deinem Abo nicht enthalten (mindestens Starter nötig). ({msg})"
    return f"ElevenLabs: {hints.get(r.status_code, '')} {msg}".strip()


def subscription(refresh: bool = False) -> dict:
    if not refresh and "sub" in _cache and time.time() - _cache["sub_t"] < 60:
        return _cache["sub"]
    d = _request("GET", "/v1/user/subscription", timeout=20).json()
    sub = {
        "tier": d.get("tier"), "status": d.get("status"),
        "character_count": d.get("character_count", 0), "character_limit": d.get("character_limit", 0),
        "reset_unix": d.get("next_character_count_reset_unix"),
        "can_clone": bool(d.get("can_use_instant_voice_cloning")),
        "can_pro_clone": bool(d.get("can_use_professional_voice_cloning")),
        "voice_slots_used": d.get("voice_slots_used"), "voice_limit": d.get("voice_limit"),
    }
    _cache.update(sub=sub, sub_t=time.time())
    return sub


def status() -> dict:
    if not has_key():
        return {"configured": False}
    try:
        return {"configured": True, **subscription()}
    except ElevenLabsError as exc:
        return {"configured": True, "error": str(exc)}


def models() -> list[dict]:
    """TTS-Modelle mit Deutsch, bevorzugte zuerst."""
    if "models" in _cache and time.time() - _cache["models_t"] < 3600:
        return _cache["models"]
    data = _request("GET", "/v1/models", timeout=20).json()
    out = []
    for m in data:
        langs = {lang.get("language_id") for lang in m.get("languages", [])}
        if m.get("can_do_text_to_speech") and ("de" in langs or not langs) and not m.get("requires_alpha_access"):
            out.append({"id": m["model_id"], "name": m.get("name", m["model_id"]),
                        "max_chars": m.get("maximum_text_length_per_request") or 5000,
                        "description": (m.get("description") or "")[:160]})
    rank = {mid: i for i, mid in enumerate(PREFERRED_MODELS)}
    out.sort(key=lambda m: rank.get(m["id"], 99))
    _cache.update(models=out, models_t=time.time())
    return out


def account_voices() -> list[dict]:
    """Stimmen im ElevenLabs-Konto (eigene Klone und Standardstimmen)."""
    voices, token = [], None
    for _ in range(5):
        params = {"page_size": 100, **({"next_page_token": token} if token else {})}
        d = _request("GET", "/v2/voices", params=params, timeout=30).json()
        for v in d.get("voices", []):
            voices.append({"voice_id": v["voice_id"], "name": v.get("name"), "category": v.get("category"),
                           "preview_url": v.get("preview_url"), "labels": v.get("labels") or {}})
        if not d.get("has_more"):
            break
        token = d.get("next_page_token")
    return voices


# ---------------------------------------------------------------- Stimmklon

def clone(name: str, sample: Path, description: str = "") -> str:
    """Instant Voice Clone aus einer Sprachprobe. Liefert die ElevenLabs-voice_id."""
    with open(sample, "rb") as f:
        r = _request("POST", "/v1/voices/add", timeout=180,
                     data={"name": name, "description": description or "Erstellt mit Cadence",
                           "remove_background_noise": "true"},
                     files=[("files", (sample.name, f, "audio/wav"))])
    data = r.json()
    if not data.get("voice_id"):
        raise ElevenLabsError(f"Unerwartete Antwort beim Klonen: {data}")
    return data["voice_id"]


def delete_voice(voice_id: str) -> None:
    try:
        _request("DELETE", f"/v1/voices/{voice_id}", timeout=30)
    except ElevenLabsError:
        pass  # im Konto evtl. schon gelöscht


# ---------------------------------------------------------------- Sprachausgabe

def _chunks(text: str, limit: int) -> list[str]:
    sentences = re.split(r"(?<=[.!?…])\s+", text.strip())
    out, cur = [], ""
    for s in sentences:
        if len(cur) + len(s) + 1 > limit and cur:
            out.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        out.append(cur)
    return out


def synthesize(items: list[dict], voice_id: str, settings: dict, log=print, progress=None) -> int:
    """items: [{"id", "text", "out" (WAV)}]. Liefert die Anzahl verbrauchter Zeichen."""
    model = settings.get("model") or "eleven_multilingual_v2"
    limit = min(SAFE_CHUNK, next((m["max_chars"] for m in _safe_models() if m["id"] == model), SAFE_CHUNK))
    voice_settings = {
        "stability": float(settings.get("stability", 0.5)),
        "similarity_boost": float(settings.get("similarity", 0.75)),
        "style": float(settings.get("style", 0.0)),
        "use_speaker_boost": True,
        "speed": float(settings.get("speed", 1.0)),
    }
    total = sum(len(it["text"]) for it in items)
    log(f"ElevenLabs spricht {len(items)} Abschnitt(e) (Modell {model}, {total} Zeichen) …")
    used = 0
    all_texts = [it["text"] for it in items]
    for i, it in enumerate(items):
        parts = _chunks(it["text"], limit)
        mp3s = []
        for j, part in enumerate(parts):
            body = {"text": part, "model_id": model, "voice_settings": voice_settings}
            if model != "eleven_multilingual_v2":
                body["language_code"] = "de"
            # Kontext davor/danach für einen natürlichen Übergang zwischen Abschnitten
            prev = parts[j - 1] if j else it.get("prev") or (all_texts[i - 1] if i else None)
            nxt = parts[j + 1] if j + 1 < len(parts) else it.get("next") or (all_texts[i + 1] if i + 1 < len(items) else None)
            if prev:
                body["previous_text"] = prev[-500:]
            if nxt:
                body["next_text"] = nxt[:500]
            r = _request("POST", f"/v1/text-to-speech/{voice_id}", timeout=300,
                         params={"output_format": "mp3_44100_128"}, json=body)
            mp3 = Path(it["out"]).with_suffix(f".{j}.mp3")
            mp3.write_bytes(r.content)
            mp3s.append(mp3)
            used += len(part)
        _to_wav(mp3s, Path(it["out"]))
        for m in mp3s:
            m.unlink(missing_ok=True)
        if progress:
            progress((i + 1) / len(items))
    _cache.pop("sub", None)
    return used


def _safe_models() -> list[dict]:
    try:
        return models()
    except ElevenLabsError:
        return []


def _to_wav(mp3s: list[Path], out: Path) -> None:
    if len(mp3s) == 1:
        args = ["-i", str(mp3s[0])]
    else:
        lst = out.with_suffix(".txt")
        lst.write_text("".join(f"file '{m.as_posix()}'\n" for m in mp3s), encoding="utf-8")
        args = ["-f", "concat", "-safe", "0", "-i", str(lst)]
    proc = subprocess.run([config.ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y", *args,
                           "-ac", "1", "-ar", "44100", str(out)], capture_output=True, text=True,
                          stdin=subprocess.DEVNULL, timeout=300)
    out.with_suffix(".txt").unlink(missing_ok=True)
    if proc.returncode != 0:
        raise ElevenLabsError(f"Audio konnte nicht umgewandelt werden: {proc.stderr[-300:]}")
