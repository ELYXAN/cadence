"""Texte je Plattform: Titel, Beschreibung, fester Schlusssatz, ganze Folge (folge.py), Links zu den eigenen Kanälen und die drei wichtigsten Hashtags, so wie sie gepostet werden.

Die Kanäle kommen aus den Socials (`shorts.socials`), welche davon verlinkt werden, steht in `texte.links`. Anklickbar sind Links nur bei Facebook,
deshalb stehen sie überall sonst kurz und lesbar da („Twitch: twitch.tv/name“). Die Plattform, auf der gepostet wird, wird nicht verlinkt.
"""
from __future__ import annotations

import re

from . import accounts, folge as folge_mod, meta, tiktok, youtube

SOCIALS = {
    "twitch": ("Twitch", "twitch.tv/{}"), "discord": ("Discord", "discord.gg/{}"), "youtube": ("YouTube", "youtube.com/@{}"), "tiktok": ("TikTok", "tiktok.com/@{}"),
    "instagram": ("Instagram", "instagram.com/{}"), "facebook": ("Facebook", "facebook.com/{}"), "x": ("X", "x.com/{}"),
    "kick": ("Kick", "kick.com/{}"), "spotify": ("Spotify", ""), "applepodcasts": ("Apple Podcasts", ""),
}
HASHTAGS = 3   # nur die wichtigsten, sie stehen vorne
LIMIT = {"tiktok": tiktok.CAPTION_MAX, "instagram": meta.TEXT_MAX, "facebook": meta.TEXT_MAX, "youtube": youtube.DESCRIPTION_MAX}


def address(key: str, settings: dict) -> str:
    """Adresse des Kanals ohne https://. Ohne passende Adresse (Podcast, Seitenname mit Leerzeichen) der Name; leer = nichts eingetragen."""
    own = (settings["texte"]["links_url"].get(key) or "").strip()
    name = own or (settings["shorts"]["socials"].get(key) or "").strip()
    if re.match(r"https?://", name, re.I) or re.match(r"(www\.)?[\w-]+(\.[\w-]+)+/", name):
        return re.sub(r"^(https?://)?(www\.)?", "", name, flags=re.I).rstrip("/")
    handle, pattern = name.lstrip("@"), SOCIALS[key][1]
    return pattern.format(handle) if handle and pattern and not re.search(r"\s", handle) else name


def links(platform: str, settings: dict, text: str = "") -> str:
    """Block mit den gewählten Kanälen. Was schon in `text` steht, kommt nicht doppelt."""
    lines = []
    for key in SOCIALS:
        where = address(key, settings) if key in settings["texte"]["links"] and key != platform else ""
        if where and where.lower() not in text.lower():
            is_url = "/" in where and " " not in where
            lines.append(f"{SOCIALS[key][0]}: {'https://' if is_url and platform == 'facebook' else ''}{where}")
    head = settings["texte"]["links_titel"].strip()
    return "\n".join(([head] if head else []) + lines) if lines else ""


def for_platform(clip: dict, platform: str, settings: dict | None = None, folge: dict | None = None) -> dict:
    """Clip, dessen Beschreibung die Links schon enthält. Zu lange Beschreibungen werden gekürzt, Links und Hashtags bleiben."""
    settings = settings or accounts.load_settings()
    desc = (clip.get("description") or "").strip()
    end = settings["texte"]["schluss"].strip()
    if end.lower() in desc.lower():
        end = ""
    if folge and folge["id"] not in desc:
        end = f"{end}\nGanze Folge: {'https://' if platform == 'facebook' else ''}{folge_mod.address(folge)}".strip()
    block, tags = links(platform, settings, f"{desc} {end}"), (clip.get("hashtags") or [])[:HASHTAGS]
    room = LIMIT[platform] - len(clip.get("title") or "") - len(" ".join(tags)) - len(end) - len(block) - 10
    return {**clip, "hashtags": tags, "tags": youtube_tags(clip, settings), "description": "\n\n".join(t for t in (desc[:max(0, room)].strip(), end, block) if t)}


def youtube_tags(clip: dict, settings: dict) -> list[str]:
    """Suchbegriffe für das Tag-Feld von YouTube: feste aus den Einstellungen, dann die des Clips (ältere Clips haben nur Hashtags)."""
    own = clip.get("tags") if clip.get("tags") is not None else [h.lstrip("#") for h in clip.get("hashtags") or []]
    out = {}
    for t in [*settings["texte"]["tags"].split(","), *own]:
        t = re.sub(r"[<>\",]", "", t).strip()
        if t:
            out.setdefault(t.lower(), t)
    return list(out.values())


def preview(clip: dict, settings: dict | None = None, folge: dict | None = None) -> dict:
    """Was auf jeder Plattform stehen wird, mit denselben Funktionen gebaut wie beim Hochladen."""
    settings = settings or accounts.load_settings()
    yt = youtube.build_metadata(for_platform(clip, "youtube", settings, folge), settings["youtube"])["snippet"]
    return {"youtube": {"titel": yt["title"], "text": yt["description"], "tags": yt["tags"]},
            "tiktok": {"text": tiktok.build_caption(for_platform(clip, "tiktok", settings, folge))},
            **{p: {"text": meta.build_text(for_platform(clip, p, settings, folge))} for p in ("instagram", "facebook")}}
