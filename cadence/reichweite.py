"""Impressionen und Klickrate der Vorschaubilder (YouTube Reporting API, Bericht `channel_reach_basic_a1`).

Anders als die Analytics API antwortet sie nicht sofort: Man legt einmal einen Auftrag an, danach legt YouTube jeden Tag eine CSV-Datei bereit
(30 Tage rückwirkend, die erste nach ein bis zwei Tagen, abrufbar 60 Tage lang). Cadence sammelt die Tage in `data/lernen/<kanal>-reichweite.json`.
Direkt über HTTP, weil die Beschreibung dieser API im Installer fehlt. Impressionen im Shorts-Feed zählt YouTube hier nicht.
"""
from __future__ import annotations

import csv
import gzip
import io
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, timedelta

from . import accounts, lernen, youtube

API = "https://youtubereporting.googleapis.com/v1"
BERICHT = "channel_reach_basic_a1"
MIN_IMPRESSIONEN = 100   # darunter sagt eine Klickrate nichts


def _file(cid: str):
    return lernen.DIR / f"{cid}-reichweite.json"


def _load(cid: str | None) -> dict:
    data = accounts.read_json(_file(cid), None) if cid else None
    return {"stand": None, "projekt": None, "job": None, "gelesen": [], "tage": {}, **(data or {})}


def _http(url: str, body: dict | None = None) -> bytes:
    host = urllib.parse.urlsplit(url)
    if host.scheme != "https" or not (host.hostname or "").endswith(".googleapis.com"):   # der Login geht nur an Google
        raise ValueError(f"Unerwartete Adresse: {host.hostname}")
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {youtube.credentials().token}", "Accept-Encoding": "gzip", **({"Content-Type": "application/json"} if body else {})})
    with urllib.request.urlopen(req, timeout=60) as res:
        return _unzip(res.read())


def _unzip(raw: bytes) -> bytes:
    return gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw


def _pages(path: str, key: str) -> list[dict]:
    out, token = [], ""
    while True:
        page = json.loads(_http(f"{API}/{path}" + (f"?pageToken={urllib.parse.quote(token)}" if token else "")))
        out += page.get(key, [])
        token = page.get("nextPageToken")
        if not token:
            return out


def _job() -> str:
    find = lambda: next((j["id"] for j in _pages("jobs", "jobs") if j.get("reportTypeId") == BERICHT), None)  # noqa: E731
    if got := find():
        return got
    try:
        return json.loads(_http(f"{API}/jobs", {"reportTypeId": BERICHT, "name": "Cadence"}))["id"]
    except urllib.error.HTTPError as exc:
        if exc.code == 409 and (got := find()):   # gibt es inzwischen
            return got
        raise


def holen(cid: str, known: set[str]) -> None:
    """Neue Tagesberichte einlesen, beim ersten Mal den Auftrag anlegen. Ein Fehler hier hält die Auswertung nie auf."""
    data = _load(cid)
    try:
        data["job"] = _job()
        seen = set(data["gelesen"])
        reports = _pages(f"jobs/{data['job']}/reports", "reports")
        for r in sorted(reports, key=lambda r: r["createTime"]):   # Nachgebesserte Tage kommen später und ersetzen die alten
            if r["id"] in seen:
                continue
            days = defaultdict(dict)
            for row in csv.DictReader(io.StringIO(_http(r["downloadUrl"]).decode("utf-8"))):
                if row["video_id"] in known and (n := int(float(row["video_thumbnail_impressions"] or 0))):
                    d = row["date"]
                    days[f"{d[:4]}-{d[4:6]}-{d[6:8]}" if "-" not in d else d][row["video_id"]] = [n, float(row["video_thumbnail_impressions_ctr"] or 0)]
            data["tage"].update(days)
            seen.add(r["id"])
        data["gelesen"] = [r["id"] for r in reports if r["id"] in seen]
        data["stand"] = "da" if data["tage"] else "wartet"
    except urllib.error.HTTPError as exc:
        text = _unzip(exc.read()).decode("utf-8", "replace")   # auch Fehler kommen gepackt
        off = "SERVICE_DISABLED" in text or "has not been used in project" in text
        data.update(stand="da" if data["tage"] and not off else "aus" if off else "fehler")
        if off and (m := re.search(r"project[= ](\d+)", text)):
            data["projekt"] = m[1]
        print("Analyse: YouTube Reporting API ist im Google-Projekt nicht aktiviert, Klickraten fehlen." if off else f"Analyse: Klickraten nicht geladen ({exc.code}): {text[:300]}")
    except (OSError, ValueError, KeyError) as exc:
        data["stand"] = "da" if data["tage"] else "fehler"
        print(f"Analyse: Klickraten nicht geladen: {type(exc).__name__}: {exc}")
    accounts.write_json(_file(cid), data)


def _scale(tage: dict) -> float:
    """Die Doku nennt die Klickrate „percentage“, aber keine Skala. Ein Anteil kann nie über 1 liegen, also verrät der größte Wert die Einheit."""
    return 100.0 if any(c > 1 for vids in tage.values() for _, c in vids.values()) else 1.0


def je_video(cid: str | None, tage: int = 90) -> dict[str, dict]:
    """{video: {imp, ctr}} über die letzten `tage` Tage."""
    all_days = _load(cid)["tage"]
    if not all_days:
        return {}
    first, scale, out = str(date.fromisoformat(max(all_days)) - timedelta(days=tage - 1)), _scale(all_days), defaultdict(lambda: [0, 0.0])
    for d, vids in all_days.items():
        if d >= first:
            for v, (n, c) in vids.items():
                out[v][0] += n
                out[v][1] += n * c / scale
    return {v: {"imp": n, "ctr": round(k / n, 4)} for v, (n, k) in out.items()}


def uebersicht(cid: str | None, shorts: set[str]) -> dict:
    """Fürs Dashboard: Stand und je Art [Tag, Impressionen, Klicks]."""
    data = _load(cid)
    scale, out = _scale(data["tage"]), {"video": [], "shorts": []}
    for d, vids in sorted(data["tage"].items()):
        for art in out:
            mine = [x for v, x in vids.items() if (v in shorts) == (art == "shorts")]
            if mine:
                out[art].append([d, sum(n for n, _ in mine), round(sum(n * c for n, c in mine) / scale)])
    return {"stand": data["stand"], "projekt": data["projekt"], "ab": min(data["tage"], default=None), "tage": out}
