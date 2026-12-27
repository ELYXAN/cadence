"""Zugangsdaten und Veröffentlichungs-Einstellungen.

Alles liegt lokal unter data/secrets/ (durch .gitignore ausgeschlossen). Die Dateien enthalten
Zugangsschlüssel zu deinen Konten: nicht weitergeben.
"""
from __future__ import annotations

import json
import os
import threading
from copy import deepcopy
from pathlib import Path

from . import config

SECRETS_DIR = Path(os.environ.get("CF_SECRETS_DIR", config.BASE_DIR / "secrets"))
SETTINGS_FILE = config.BASE_DIR / "settings.json"
_lock = threading.RLock()

DEFAULT_SETTINGS = {
    "youtube": {
        "privacy": "public",          # public | unlisted | private (nach Veröffentlichungszeitpunkt)
        "category_id": "20",          # 20 = Gaming, 22 = Menschen & Blogs, 24 = Unterhaltung
        "made_for_kids": False,
        "notify_subscribers": True,
    },
    "tiktok": {
        "mode": "direct",             # direct = direkt posten, inbox = als Entwurf ins TikTok-Postfach
        "privacy": "SELF_ONLY",       # ohne TikTok-Audit ist nur SELF_ONLY möglich
        "disable_comment": False,
        "disable_duet": False,
        "disable_stitch": False,
        "is_aigc": False,
    },
    "instagram": {
        "share_to_feed": True,        # Reel auch im Feed zeigen, nicht nur im Reels-Tab
        "is_ai_generated": False,
    },
    "facebook": {
        "is_ai_generated": False,
    },
    "shorts": {
        "teaser": False,              # Bait-Hook: Aussage kurz vorneweg (aus: im Storyboard selbst wählen)
        "jumpcuts": True,             # Pausen herausschneiden
        "progress_bar": False,        # Fortschrittsbalken am unteren Rand
        "animation": "bunt",          # Untertitel-Vorlage/Animation (wenn kein Stil gewählt ist)
        "font": "Montserrat Black",
        "emphasis_color": "#FF3B5C",
        "socials_on": False,          # Socials am Ende einblenden
        "socials_mode": "overlay",    # overlay = über die letzten Sekunden, outro = kurzer Abspann danach
        "socials_text": "Mehr davon? Folg mir!",
        "socials": {"youtube": "", "twitch": "", "tiktok": "", "instagram": "", "facebook": "", "x": "", "kick": "",
                    "spotify": "", "applepodcasts": ""},
    },
    "app": {
        "einstieg_fertig": False,     # Einführung beim ersten Start gesehen
        "schritte_aus": False,        # „Erste Schritte“ auf der Übersicht ausgeblendet
        "testkanal": False,           # Schnell-Patches anbieten (patch.py)
    },
    "ki": {
        "anbieter": "",               # "claude" oder "codex" (ChatGPT-Abo); leer = was installiert ist
    },
    "twitch": {
        "kanal": "",                  # Kanal für den VOD-Import (leer = Twitch-Name aus den Socials)
    },
    "texte": {
        "links": ["twitch", "discord", "youtube", "tiktok", "instagram", "facebook", "x", "kick", "spotify", "applepodcasts"],   # diese Socials stehen in jeder Beschreibung (texte.py)
        "schluss": "Ausschnitt aus dem Podcast Die Trophy Hour: Auf YouTube, Spotify und überall, wo es Podcasts gibt.",   # unter jeder Beschreibung
        "tags": "Die Trophy Hour, kilodawe, Platintrophäe",   # feste YouTube-Tags für jeden Short
        "zielgruppe": "Trophy Hunter und Gamer, die sich für Gaming-Podcasts interessieren",   # für die KI-Tags (tags.py)
        "links_titel": "Mehr von mir:",
        "links_url": {},              # eigene Adresse statt der aus dem Namen gebauten, z. B. für den Podcast
    },
    "lernen": {
        "auto": True,                 # KI-Auswertung von selbst, sobald genug neue Shorts reif sind
        "ziel_woche": 7,              # Shorts pro Woche
    },
    "elevenlabs": {
        "model": "",                  # leer = bestes verfügbares Modell mit Deutsch (eleven_v4 / multilingual_v2)
        "stability": 0.45,            # niedriger = lebendiger, höher = gleichmäßiger
        "similarity": 0.8,            # Nähe zur Originalstimme
        "style": 0.15,                # Betonung/Ausdruck
        "speed": 1.0,
    },
    "schedule": {
        "times": ["18:00"],           # Standard-Uhrzeiten für automatisches Einplanen
        "platforms": None,            # zuletzt gewählte Plattformen (None = alle verbundenen)
        "late_limit_hours": 6,        # verpasste TikTok-/Instagram-/Facebook-Termine nur so lange nachholen
    },
}


def secret_path(name: str) -> Path:
    SECRETS_DIR.mkdir(parents=True, exist_ok=True)
    return SECRETS_DIR / name


def read_json(path: Path, default=None):
    with _lock:
        if not path.exists():
            return deepcopy(default)
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return deepcopy(default)


def write_json(path: Path, data) -> None:
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)


def load_settings() -> dict:
    stored = read_json(SETTINGS_FILE, {}) or {}
    merged = deepcopy(DEFAULT_SETTINGS)
    for section, values in stored.items():
        if section in merged and isinstance(values, dict):
            if section == "shorts" and "socials" not in values:
                values = {k: v for k, v in values.items() if k != "animation"}  # alte Voreinstellung → neue „jump“
            merged[section].update({k: v for k, v in values.items() if k in merged[section]})
    return merged


def save_settings(patch: dict) -> dict:
    current = load_settings()
    for section, values in (patch or {}).items():
        if section in current and isinstance(values, dict):
            current[section].update({k: v for k, v in values.items() if k in current[section]})
    write_json(SETTINGS_FILE, current)
    return current
