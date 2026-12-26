"""Analyse, je Video: Herkunft, Suchbegriffe, empfehlende Videos und das, was nur die KI bekommt (Kommentare, gesprochener Text, Vorschaubilder).

Kommentare und Texte anderer sind Daten, nie Anweisungen (steht im Prompt). Namen von Kommentierenden werden nicht gespeichert.
"""
from __future__ import annotations

import io
import re
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path

from . import accounts, lernen

HALTBAR = 20          # Stunden, so lange gelten Suchbegriffe und Empfehlungen eines Videos
TEXTE = 10            # so viele neue Untertitel je Auswertung: jede Abfrage kostet 250 von 10.000 Einheiten am Tag
TEXT_TAGE = 30        # ohne Untertitel frühestens dann wieder nachsehen


def herkunft(client, ids: list[str], start: str, end: str) -> dict[str, list]:
    """{video: [[Quelle, Aufrufe], …]}, größte zuerst. Bei zu großen Abfragen in kleineren Stücken."""
    from .kanalcheck import HERKUNFT

    def rows(part: list[str]) -> list[dict]:
        got = lernen._first_ok(client(), "Herkunft je Video", {"startDate": start, "endDate": end, "dimensions": "video,insightTrafficSourceType",
                                                              "metrics": "views", "filters": "video==" + ",".join(part)})
        if got is None and len(part) > 10:
            return [r for i in range(0, len(part), 10) for r in rows(part[i:i + 10])]
        return got or []

    out = defaultdict(list)
    with ThreadPoolExecutor(4) as pool:
        for part in pool.map(rows, [ids[i:i + 50] for i in range(0, len(ids), 50)]):
            for r in part:
                if int(r["views"]):
                    src = r["insightTrafficSourceType"]
                    out[r["video"]].append([HERKUNFT.get(src, src.replace("_", " ").capitalize()), int(r["views"])])
    return {v: sorted(x, key=lambda y: -y[1])[:6] for v, x in out.items()}


def titel(yt, ids: list[str]) -> dict[str, dict]:
    """Titel und Kanal beliebiger Videos; gelöschte und private fehlen."""
    out = {}
    for i in range(0, len(ids), 50):
        for v in lernen._run(yt.videos().list(part="snippet", id=",".join(ids[i:i + 50]))).get("items", []):
            out[v["id"]] = {"titel": v["snippet"]["title"], "kanal": v["snippet"].get("channelTitle", "")}
    return out


def _file(cid: str) -> Path:
    return lernen.DIR / f"{cid}-details.json"


def _merken(cid: str, key: str, new: dict) -> None:
    with lernen._lock:
        data = accounts.read_json(_file(cid), {}) or {}
        data[key] = {**(data.get(key) or {}), **new}
        accounts.write_json(_file(cid), data)


def details(vids: list[str]) -> dict[str, dict]:
    """{video: {suche: [[Begriff, Aufrufe]], empfohlen: [{id, titel, kanal, aufrufe}]}} der letzten 12 Monate, HALTBAR Stunden zwischengespeichert."""
    cid, now = lernen.channel_id(), lernen._now()
    known = (accounts.read_json(_file(cid), {}) or {}).get("details") or {}
    fresh = {v: known[v] for v in vids if v in known and now - lernen._dt(known[v]["at"]) < timedelta(hours=HALTBAR)}
    todo = [v for v in vids if v not in fresh]
    if not todo:
        return fresh
    client, end = lernen._per_thread(), now.date()
    base = {"startDate": str(end - timedelta(days=365)), "endDate": str(end), "dimensions": "insightTrafficSourceDetail", "metrics": "views", "sort": "-views", "maxResults": 10}

    def ask(x):
        vid, src = x
        rows = lernen._first_ok(client(), "Herkunft eines Videos", {**base, "filters": f"video=={vid};insightTrafficSourceType=={src}"}) or []
        return [[str(r["insightTrafficSourceDetail"]), int(r["views"])] for r in rows if int(r["views"])]

    with ThreadPoolExecutor(6) as pool:
        search = pool.map(ask, [(v, "YT_SEARCH") for v in todo])
        related = pool.map(ask, [(v, "RELATED_VIDEO") for v in todo])
        search, related = dict(zip(todo, search)), dict(zip(todo, related))
    names = titel(lernen._clients()[0], list(dict.fromkeys(i for r in related.values() for i, _ in r)))
    new = {v: {"at": lernen._iso(now), "suche": search[v], "empfohlen": [{"id": i, **names[i], "aufrufe": n} for i, n in related[v] if i in names]} for v in todo}
    _merken(cid, "details", new)
    return {**fresh, **new}


# ---------------------------------------------------------------- Nur für die KI

def kommentare(vids: list[str], own: str) -> dict[str, list[str]]:
    """Die relevantesten Kommentare je Video, gekürzt und ohne Namen. Eigene Antworten zählen nicht."""
    from googleapiclient.errors import HttpError
    client = _data_client()

    def one(v: str) -> list[str]:
        try:
            page = client().commentThreads().list(part="snippet", videoId=v, maxResults=10, order="relevance", textFormat="plainText").execute(num_retries=2)
        except HttpError as exc:   # Kommentare aus
            if exc.resp.status in (403, 404):
                return []
            raise
        tops = [i["snippet"]["topLevelComment"]["snippet"] for i in page.get("items", [])]
        return [" ".join(c["textDisplay"].split())[:200] for c in tops if (c.get("authorChannelId") or {}).get("value") != own][:4]

    with ThreadPoolExecutor(4) as pool:
        return {v: x for v, x in zip(vids, pool.map(one, vids)) if x}


def _data_client():
    import threading
    mine = threading.local()

    def get():
        if not hasattr(mine, "yt"):
            mine.yt = lernen._clients()[0]
        return mine.yt
    return get


def _srt(raw: str) -> str:
    """Text aus Untertiteln: die ersten 20 Sekunden ausführlich, danach ein Ausschnitt aus der Mitte."""
    raw = re.sub(r"\[[^\]\n]{1,30}\]", "", raw)   # [Musik], [Applaus] …
    cues = [(int(h) * 3600 + int(m) * 60 + int(s), " ".join(t.split())) for h, m, s, t in re.findall(r"(\d+):(\d\d):(\d\d)[,.]\d+ -->[^\n]*\n(.*?)(?:\n\s*\n|\Z)", raw, re.S)]
    start, rest = " ".join(t for s, t in cues if s < 20)[:350], [t for s, t in cues if s >= 20]
    mid = " ".join(rest[len(rest) // 3:])[:350]
    return f"Anfang: „{start}“" + (f" … später: „{mid}“" if mid else "") if start or mid else ""


def texte(vids: list[str]) -> dict[str, str]:
    """Gesprochener Text aus den Untertiteln bei YouTube (auch automatisch erzeugte). Einmal geholt bleibt er gespeichert."""
    from googleapiclient.errors import HttpError
    cid, now = lernen.channel_id(), lernen._now()
    known = (accounts.read_json(_file(cid), {}) or {}).get("texte") or {}
    ok = lambda x: x["text"] or now - lernen._dt(x["at"]) < timedelta(days=TEXT_TAGE)  # noqa: E731
    out, new, yt = {v: known[v]["text"] for v in vids if v in known and ok(known[v])}, {}, None
    for v in [v for v in vids if v not in out][:TEXTE]:
        yt = yt or lernen._clients()[0]
        try:
            tracks = [c for c in yt.captions().list(part="snippet", videoId=v).execute(num_retries=2).get("items", []) if c["snippet"].get("status") == "serving"]
            tracks.sort(key=lambda c: c["snippet"].get("trackKind") == "asr")   # von Hand geschriebene zuerst
            raw = yt.captions().download(id=tracks[0]["id"], tfmt="srt").execute(num_retries=2) if tracks else b""
            text = _srt(raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw)
        except HttpError as exc:
            print(f"Analyse: Untertitel von {v} nicht lesbar ({exc.resp.status})")
            if "quota" in str(exc).lower():
                break
            text = ""
        out[v] = text
        new[v] = {"at": lernen._iso(now), "text": text}
    if new:
        _merken(cid, "texte", new)
    return {v: t for v, t in out.items() if t}


def bogen(groups: list[tuple[str, list[tuple[str, str]]]], target: Path) -> Path | None:
    """Alle Vorschaubilder auf einem Bild (kostet die KI kaum mehr als ein einzelnes). groups: [(Überschrift, [(Kürzel, Video)])]"""
    from PIL import Image, ImageDraw, ImageFont

    def load(vid: str):
        try:
            with urllib.request.urlopen(f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg", timeout=10) as res:
                return Image.open(io.BytesIO(res.read())).convert("RGB").resize((320, 180))
        except (OSError, ValueError):
            return None

    with ThreadPoolExecutor(6) as pool:
        pics = {v: p for (_, items) in groups for (_, v), p in zip(items, pool.map(load, [v for _, v in items])) if p}
    if len(pics) < 4:
        return None
    groups = [(t, [(k, v) for k, v in items if v in pics]) for t, items in groups]
    sheet = Image.new("RGB", (4 * 330 + 10, sum(40 + -(-len(i) // 4) * 212 for _, i in groups)), "#111")
    draw, big, small, y = ImageDraw.Draw(sheet), ImageFont.load_default(24), ImageFont.load_default(20), 0
    for name, items in groups:
        draw.text((10, y + 6), name, "#fff", font=big)
        y += 40
        for n, (code, vid) in enumerate(items):
            x, yy = 10 + n % 4 * 330, y + n // 4 * 212
            sheet.paste(pics[vid], (x, yy))
            draw.text((x + 4, yy + 183), code, "#ffd400", font=small)
        y += -(-len(items) // 4) * 212
    sheet.save(target, quality=85)
    return target
