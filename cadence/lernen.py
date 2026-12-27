"""Analyse: aus allem lernen, was auf dem eigenen YouTube-Kanal ist (Menü „Analyse“). Shorts und normale Videos, keine Livestreams.

Kreislauf: Zahlen holen (`sync`) → vergleichen (`compare`) → KI-Auswertung (kanalcheck.analyse) → der User übernimmt eine
Regel → sie steht in jedem KI-Prompt für Shorts (`prompt_block`) → Wirkung nachprüfen (`rule_result`).

Erfolg = Aufrufe + Zuschauerbindung. Verglichen wird fair: Aufrufe der ersten 7 Tage jedes Shorts, nur „reife“ Shorts
(ab MATURE_DAYS), gewertet nach Rang im Kanal (ein Ausreißer verzerrt nichts). Wie belastbar ein Unterschied ist, rechnet
`compare` aus (Permutationstest) – nie die KI. Die KI formuliert nur Regeln und muss sich auf Merkmale daraus beziehen.

Shorts liegen in `videos`, normale Videos in `kanalcheck.lang`: Beide werden nur untereinander verglichen. Zuschauerdaten und die
Zahlen fürs Dashboard holt kanalcheck.py.

Gespeichert pro Kanal unter data/lernen/<kanal>.json (Testkanal und echter Kanal vermischen sich nicht).
"""
from __future__ import annotations

import functools
import json
import re
import statistics
import threading
import time
import traceback
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import accounts, config, llm, speicher, youtube

DIR = config.DATA_DIR / "lernen"
POSTS_FILE = config.DATA_DIR / "posts.json"
FIRST_DAYS = 7          # Vergleichszeitraum: Aufrufe der ersten 7 Tage
MATURE_DAYS = 10        # 7 Tage + bis zu 3 Tage, bis YouTube Analytics vollständig ist
CURVE_DAYS = 90         # Zuschauerkurve aus den ersten 90 Tagen: für alle Videos gleich
SHORT_MAX_SEC = 180
MAX_SHORTS = 500        # so viele (neueste) Shorts und normale Videos werden ausgewertet
MAX_VIDEOS = 300
MIN_ANALYSE = 5         # darunter gibt es nichts zu vergleichen
SOLID = 20              # ab hier sind Aussagen über den Kanal halbwegs belastbar
AUTO_NEW = 5            # so viele neue reife Shorts → KI-Auswertung läuft von selbst wieder
SYNC_HOURS = 20

BEREICHE = {"auswahl": "Clip-Auswahl", "caption": "Caption", "titel": "Titel", "schnitt": "Anfang, Ende & Länge",
            "look": "Look im Clip-Studio", "posten": "Posten"}
MANUELL = {"look", "posten"}  # stellt der User selbst ein – die Text-KI kann das nicht, also nur Merksatz

_lock = threading.RLock()
_busy = threading.Lock()
_state = {"running": None, "stage": "", "value": None, "schritt": 0, "seit": 0.0, "error": None}


class LernError(Exception):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


# ---------------------------------------------------------------- Speicher

def channel_id() -> str | None:
    info = accounts.read_json(accounts.secret_path(youtube.INFO_FILE), {}) or {}
    cid = info.get("id") or str(info.get("url") or "").rsplit("/", 1)[-1]
    return cid if re.fullmatch(r"[\w-]{6,40}", cid or "") else None


def _load(cid: str | None = None) -> dict:
    cid = cid or channel_id()
    data = accounts.read_json(DIR / f"{cid}.json", None) if cid else None
    return {"kanal": None, "videos": {}, "regeln": [], "vorschlaege": [], "abgelehnt": [], "analyse": None,
            "synced_at": None, "kanalcheck": None, **(data or {})}


def _save(data: dict, cid: str) -> None:
    accounts.write_json(DIR / f"{cid}.json", data)


# ---------------------------------------------------------------- YouTube

def _http(exc) -> LernError:
    text = youtube._http_error_text(exc)
    if "accessNotConfigured" in text or "has not been used in project" in text or "SERVICE_DISABLED" in text:
        return LernError("In deinem Google-Projekt ist die „YouTube Analytics API“ noch nicht aktiviert. In der Google Cloud "
                         "Console unter „APIs & Dienste → Bibliothek“ danach suchen, aktivieren und hier erneut aktualisieren.")
    return LernError(text)


def _clients():
    """(Data API, Analytics API) für den verbundenen Kanal."""
    from googleapiclient.discovery import build
    creds = youtube.credentials()
    return youtube._client(creds), build("youtubeAnalytics", "v2", credentials=creds, cache_discovery=False)


def _query(ya, **params) -> list[dict]:
    res = ya.reports().query(ids="channel==MINE", **params).execute(num_retries=2)
    names = [h["name"] for h in res.get("columnHeaders", [])]
    return [dict(zip(names, row)) for row in res.get("rows") or []]


def _first_ok(ya, what: str, *variants: dict) -> list[dict] | None:
    """Die erste Abfrage, die YouTube annimmt. Die echte API lehnt manche Kombinationen ab, die in der Doku stehen
    („The query is not supported“); das darf nie die ganze Auswertung stoppen. None = keine ging."""
    from googleapiclient.errors import HttpError
    for v in variants:
        try:
            return _query(ya, **v)
        except HttpError as exc:
            if exc.resp.status != 400:  # Kontingent, Login … betrifft alles
                raise
            print(f"Analyse: YouTube lehnt „{what}“ ab ({v.get('dimensions')} | {str(v.get('filters'))[:60]} | {v.get('metrics')})", flush=True)
    return None


def _run(request) -> dict:
    """Data-API-Abfrage mit Wiederholung: Beim Blättern meldet YouTube ab und zu grundlos 404."""
    from googleapiclient.errors import HttpError
    for wait in (1, 3, None):
        try:
            return request.execute(num_retries=2)
        except HttpError as exc:
            if exc.resp.status != 404 or wait is None:
                raise
            time.sleep(wait)


def _fetch_uploads(yt) -> tuple[dict, list[dict]]:
    items = _run(yt.channels().list(part="snippet,contentDetails,statistics", mine=True)).get("items", [])
    if not items:
        raise LernError("Zu diesem Google-Konto gehört kein YouTube-Kanal.")
    ch = items[0]
    kanal = {"id": ch["id"], "title": ch["snippet"]["title"], "abos": int(ch.get("statistics", {}).get("subscriberCount", 0) or 0)}
    uploads, ids, token = ch["contentDetails"]["relatedPlaylists"]["uploads"], [], None
    while len(ids) < 2000:
        page = _run(yt.playlistItems().list(part="contentDetails", playlistId=uploads, maxResults=50, pageToken=token))
        ids += [i["contentDetails"]["videoId"] for i in page.get("items", [])]
        token = page.get("nextPageToken")
        _stage(f"{len(ids)} Uploads gefunden", 0.5 * min(1, len(ids) / max(1, page.get("pageInfo", {}).get("totalResults", 1))))
        if not token:
            break
    from .styles import _parse_duration
    out = []
    for i in range(0, len(ids), 50):
        _stage(f"{len(ids)} Uploads gefunden", 0.5 + 0.5 * i / len(ids))
        for v in _run(yt.videos().list(part="snippet,contentDetails,statistics,status,liveStreamingDetails", id=",".join(ids[i:i + 50]))).get("items", []):
            if v.get("status", {}).get("privacyStatus") != "public" or v["snippet"].get("liveBroadcastContent") not in (None, "none"):
                continue
            s = v.get("statistics", {})
            out.append({"id": v["id"], "title": v["snippet"]["title"], "published": v["snippet"]["publishedAt"],
                        "duration": _parse_duration(v["contentDetails"].get("duration")),
                        "views": int(s.get("viewCount", 0) or 0), "likes": int(s.get("likeCount", 0) or 0),
                        "comments": int(s.get("commentCount", 0) or 0), "live": "liveStreamingDetails" in v})
    return kanal, out


TOTALS = "averageViewDuration,averageViewPercentage,shares,subscribersGained,estimatedMinutesWatched"


def _totals(ya, ids: list[str], start: str, end: str) -> dict[str, dict]:
    """Gesamtzahlen je Video. Bevorzugt gezielt nach IDs, sonst die 200 meistgesehenen."""
    base, out = {"startDate": start, "endDate": end, "dimensions": "video", "sort": "-views", "maxResults": 200}, {}
    for i in range(0, len(ids), 200):
        rows = _first_ok(ya, "Zahlen je Video", {**base, "filters": "video==" + ",".join(ids[i:i + 200]), "metrics": f"views,engagedViews,{TOTALS}"})
        if rows is None:
            break
        out.update({r["video"]: r for r in rows})
    if not out:
        recent = max(start, str((_now() - timedelta(days=90)).date()))
        for s in dict.fromkeys((recent, start)):  # erst die letzten 90 Tage, dann alles
            rows = _first_ok(ya, "meistgesehene Videos", *({**base, "startDate": s, "metrics": m} for m in (f"views,engagedViews,{TOTALS}", f"views,{TOTALS}")))
            out.update({r["video"]: r for r in rows or []})
    return out


def _without_streams(ya, uploads: list[dict], start: str, end: str) -> list[dict]:
    """Livestreams fliegen raus. Premieren sehen in der Data API genauso aus, YouTube zählt ihre Aufrufe aber als normales Video."""
    if any(v["live"] for v in uploads):
        views = {}
        for kind in ("videoOnDemand", "liveStream"):
            rows = _first_ok(ya, f"Aufrufe {kind}", {"startDate": start, "endDate": end, "dimensions": "video", "metrics": "views", "sort": "-views",
                                                     "maxResults": 200, "filters": f"creatorContentType=={kind}"}) or []
            views[kind] = {r["video"]: int(r["views"]) for r in rows}
        uploads = [v for v in uploads if not v["live"] or views["videoOnDemand"].get(v["id"], 0) > views["liveStream"].get(v["id"], 0)]
    return [{k: x for k, x in v.items() if k != "live"} for v in uploads]


def _short_ids(ya, ids: list[str], start: str, end: str, known: dict[str, bool]) -> dict[str, bool]:
    """Welche Videos zählt YouTube selbst als Short? (kurze Querformat-Videos nicht)
    Als Filter, nicht als Dimension: „video,creatorContentType“ lehnt die API trotz Doku ab."""
    out = {i: known[i] for i in ids if i in known}
    if len(out) == len(ids):
        return out
    base = {"startDate": start, "endDate": end, "dimensions": "video", "sort": "-views", "maxResults": 200, "metrics": "views"}
    rows = _first_ok(ya, "Shorts erkennen", {**base, "filters": "creatorContentType==shorts"}, {**base, "filters": "creatorContentType==SHORTS"})
    out.update({r["video"]: True for r in rows or [] if r["video"] in set(ids)})
    rest = [i for i in ids if i not in out]
    with ThreadPoolExecutor(4) as pool:
        out.update({i: x for i, x in zip(rest, pool.map(_short_page, rest)) if x is not None})
    return out


def _short_page(vid: str) -> bool | None:
    """youtube.com/shorts/<id> gibt es nur für Shorts, sonst leitet YouTube auf die normale Videoseite um."""
    try:
        req = urllib.request.Request(f"https://www.youtube.com/shorts/{vid}", method="HEAD", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as res:
            return True if "/shorts/" in res.url else False if "youtube.com/watch" in res.url and "consent." not in res.url else None
    except OSError:
        return None


def _first_days(ya, video: dict) -> dict | None:
    day = _dt(video["published"]).date()
    last = str(day + timedelta(days=FIRST_DAYS))
    base = {"startDate": str(day), "endDate": last, "dimensions": "day", "sort": "day", "filters": f"video=={video['id']}"}
    rows = _first_ok(ya, "erste 7 Tage", {**base, "metrics": "views,engagedViews"}, {**base, "metrics": "views"})
    if rows is None:
        return None
    rows = [r for r in rows if r["day"] <= last]
    return {"views": sum(int(r["views"]) for r in rows), "engaged": sum(int(r.get("engagedViews") or 0) for r in rows)}


def _retention(ya, video: dict, end: str) -> dict | None:
    start = _dt(video["published"]).date()
    rows = _first_ok(ya, "Zuschauerkurve", {  # über Jahre gerechnet braucht YouTube bis zu 15 Sekunden je Video, so 0,2
        "startDate": str(start), "endDate": min(end, str(start + timedelta(days=CURVE_DAYS))), "dimensions": "elapsedVideoTimeRatio",
        "filters": f"video=={video['id']}", "metrics": "audienceWatchRatio,relativeRetentionPerformance"}) or []
    rows.sort(key=lambda r: r["elapsedVideoTimeRatio"])
    if len(rows) < 50:  # zu wenig Aufrufe: YouTube liefert keine (vollständige) Kurve
        return None
    return {"kurve": [round(float(r["audienceWatchRatio"]), 4) for r in rows],
            "relativ": round(statistics.mean(float(r["relativeRetentionPerformance"] or 0) for r in rows), 3)}


def _per_thread():
    """Eigener Analytics-Client je Thread (der Google-Client ist nicht threadsicher)."""
    local = threading.local()

    def get():
        if not hasattr(local, "ya"):
            local.ya = _clients()[1]
        return local.ya
    return get


def _measure(videos: list[dict], old: dict[str, dict], totals: dict[str, dict], today: str) -> dict[str, dict]:
    """Je Video Gesamtzahlen, die ersten 7 Tage und die Zuschauerkurve. Abgeschlossenes wird nicht erneut abgefragt."""
    client, done = _per_thread(), []

    def one(v: dict) -> dict:
        known, age, t = old.get(v["id"]) or {}, _age(v), totals.get(v["id"])
        n = {**known, **v}
        if not t and "avg_pct" not in known:  # nicht in der Sammelabfrage: einzeln
            rows = _first_ok(client(), "Zahlen eines Videos", {"startDate": str(_dt(v["published"]).date()), "endDate": today,
                                                              "filters": f"video=={v['id']}", "metrics": f"views,engagedViews,{TOTALS}"})
            t = next((r for r in rows or [] if r.get("views")), None)
        if t:
            n.update(avg_sec=round(float(t["averageViewDuration"]), 1), avg_pct=round(float(t["averageViewPercentage"]), 1),
                     shares=int(t["shares"]), abos=int(t["subscribersGained"]), minuten=int(t["estimatedMinutesWatched"]), engaged=int(t.get("engagedViews") or 0))
        if not known.get("d7_fertig") and (first := _first_days(client(), v)):
            n.update(d7=first, d7_fertig=age >= MATURE_DAYS)
        if not known.get("kurve_fertig"):
            n.update(_retention(client(), v, today) or {})
            n["kurve_fertig"] = age >= CURVE_DAYS + 3
        done.append(1)
        _stage(f"Video {len(done)} von {len(videos)}", len(done) / len(videos))
        return n

    with ThreadPoolExecutor(6) as pool:
        futures = [pool.submit(one, v) for v in videos]
        try:
            return {v["id"]: f.result() for v, f in zip(videos, futures)}
        except BaseException:
            pool.shutdown(cancel_futures=True)
            raise


def sync() -> dict:
    """Zahlen des ganzen Kanals holen und speichern. Bekannte, abgeschlossene Werte werden nicht erneut abgefragt."""
    from googleapiclient.errors import HttpError

    from . import kanalcheck, reichweite, signale

    if not youtube.can_analyze():
        raise LernError("Cadence darf deine YouTube-Statistiken noch nicht lesen. Bitte unter „Einstellungen → YouTube“ einmal neu verbinden.")
    try:
        yt, ya = _clients()
        _stage("Videos suchen", schritt=0)
        kanal, uploads = _fetch_uploads(yt)
        cid, today = kanal["id"], str(_now().date())
        before = _load(cid)
        old, videos, lang, zahlen, shorts, streams = before["kanalcheck"] or {}, {}, {}, None, {}, 0
        if uploads:
            first, total = min(v["published"] for v in uploads)[:10], len(uploads)
            uploads = sorted(_without_streams(ya, uploads, first, today), key=lambda v: v["published"], reverse=True)
            streams = total - len(uploads)
            shorts = _short_ids(ya, [v["id"] for v in uploads if 0 < v["duration"] <= SHORT_MAX_SEC], first, today, before.get("ist_short") or {})
            is_short = lambda v: v["duration"] <= SHORT_MAX_SEC and shorts.get(v["id"], True)  # noqa: E731
            uploads = [v for v in uploads if v["duration"] > 0]
            a, b = [v for v in uploads if is_short(v)][:MAX_SHORTS], [v for v in uploads if not is_short(v)][:MAX_VIDEOS]
            _stage("Zahlen je Video", schritt=1)
            totals = _totals(ya, [v["id"] for v in a + b], first, today) if a + b else {}
            both = _measure(a + b, {**(old.get("lang") or {}), **before["videos"]}, totals, today)
            videos, lang = {v["id"]: both[v["id"]] for v in a}, {v["id"]: both[v["id"]] for v in b}
            _stage("Zuschauer und Herkunft", schritt=2)
            for vid, src in signale.herkunft(_per_thread(), list(both), first, today).items():
                both[vid]["herkunft"] = src
            reichweite.holen(cid, set(both))
            zahlen = kanalcheck.audience(_per_thread(), set(both), first)
    except HttpError as exc:
        raise _http(exc)
    except youtube.YouTubeError as exc:
        raise LernError(str(exc))
    _link(videos)
    with _lock:
        data = _load(cid)  # Regeln können sich inzwischen geändert haben
        data.update(kanal=kanal, videos=videos, synced_at=_iso(_now()), ist_short=shorts, streams=streams)
        data["kanalcheck"] = {**(data["kanalcheck"] or {}), "lang": lang, "zahlen": zahlen}
        _save(data, cid)
    return data


def _age(v: dict) -> float:
    return (_now() - _dt(v["published"])).total_seconds() / 86400


# ---------------------------------------------------------------- Verbindung zum Clip in Cadence

def build_info(job: Path, clip: dict) -> dict:
    """Bauplan eines Clips beim Hochladen festhalten: Merkmale zum Vergleichen und der gesprochene Text mit Zeiten
    (auf der Zeitachse des fertigen Shorts) – so bleibt er erhalten, auch wenn der Clip später geändert oder gelöscht wird."""
    from . import pipeline, preview
    from .transcribe import all_words

    meta = json.loads((job / "job.json").read_text(encoding="utf-8"))
    words = pipeline.mark_loud_words(all_words(json.loads((job / "transcript.json").read_text(encoding="utf-8"))), job / "audio.json")
    p = preview.build(job, meta, clip, words)
    lk, cap = p["look"], (clip.get("hook_text") or "").strip() if p["caption"] else ""
    return {
        "caption": cap, "caption_stil": lk["caption"].get("style") if cap else None,
        "caption_sek": p["caption"]["until"] if cap else 0,
        "einstieg": any(x["src"] == "teaser" for x in p["pieces"]),
        "untertitel": lk["subtitles"].get("animation"), "layout": (lk["mask"] or {}).get("name"),
        "jumpcuts": bool(lk["opts"].get("jumpcuts")) and lk["cut"].get("jumpcuts") != "aus",
        "zooms": any(x["zooms"] for x in p["pieces"]), "broll": sum(bool(b["file"]) for b in p["broll"]), "socials": bool(p["socials"]),
        "energie": (clip.get("ton") or {}).get("energie"), "score": clip.get("score"),
        "regeln": clip.get("regeln") or [], "sek": round(p["total"] + p["outro"], 1),
        "worte": [[w["start"], w["word"].strip()] for w in p["words"]],
    }


def remember(job: Path, clip: dict) -> dict | None:
    """build_info, die einen Upload nie scheitern lässt."""
    try:
        return build_info(job, clip)
    except Exception:
        traceback.print_exc()
        return None


def _link(videos: dict[str, dict]) -> None:
    for p in accounts.read_json(POSTS_FILE, []) or []:
        v = videos.get(p.get("remote_id") or "")
        if v and p.get("platform") == "youtube":
            v.update(job_id=p["job_id"], clip_id=p["clip_id"])
            if p.get("bau"):
                v["bau"] = p["bau"]


# ---------------------------------------------------------------- Auswerten

_EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")
_QUESTION = re.compile(r"\?|^(wer|wie|was|warum|wieso|weshalb|wann|wo|welche[rs]?)\b", re.I)

# Merkmal → (Bereich, was die Gruppe „ja“ bedeutet, Gegengruppe)
MERKMALE = {
    "kurz": ("schnitt", "Bis 30 Sekunden lang", "länger"),
    "lang": ("schnitt", "Über 50 Sekunden lang", "kürzer"),
    "titel_frage": ("titel", "Titel ist eine Frage", "keine Frage"),
    "titel_zahl": ("titel", "Titel mit Zahl", "ohne Zahl"),
    "titel_emoji": ("titel", "Titel mit Emoji", "ohne Emoji"),
    "titel_gross": ("titel", "Titel mit GROSSGESCHRIEBENEM Wort", "ohne"),
    "titel_kurz": ("titel", "Titel bis 45 Zeichen", "länger"),
    "abends": ("posten", "Ab 17 Uhr veröffentlicht", "früher am Tag"),
    "wochenende": ("posten", "Am Wochenende veröffentlicht", "unter der Woche"),
    "caption": ("caption", "Mit Caption", "ohne Caption"),
    "caption_frage": ("caption", "Caption ist eine Frage", "keine Frage"),
    "caption_kurz": ("caption", "Caption mit höchstens 6 Wörtern", "mehr Wörter"),
    "caption_bleibt": ("look", "Caption den ganzen Clip sichtbar", "nur am Anfang"),
    "caption_kasten": ("look", "Caption im weißen Kasten", "farbige Wörter"),
    "einstieg": ("look", "Mit Einstieg vorneweg", "ohne Einstieg"),
    "jumpcuts": ("look", "Mit Jump-Cuts", "ohne Jump-Cuts"),
    "zooms": ("look", "Mit Punch-in-Zooms", "ohne Zooms"),
    "broll": ("look", "Mit B-Roll", "ohne B-Roll"),
    "energie": ("auswahl", "Lauter, energiereicher Clip", "ruhiger Clip"),
}


# Bei normalen Videos heißt „kurz“ und „lang“ etwas anderes
MERKMALE_VIDEO = {"kurz": ("schnitt", "Bis 5 Minuten lang", "länger"), "lang": ("schnitt", "Über 15 Minuten lang", "kürzer")}


def features(v: dict, video: bool = False) -> dict[str, bool]:
    """Merkmale eines Shorts (oder normalen Videos). Fehlt eins (z. B. nicht mit Cadence gebaut), zählt der Short dort nicht mit."""
    title = re.sub(r"#\w+", "", v["title"]).strip()
    when = _dt(v["published"]).astimezone()
    f = {
        "kurz": v["duration"] <= (300 if video else 30), "lang": v["duration"] > (900 if video else 50),
        "titel_frage": bool(_QUESTION.search(title)), "titel_zahl": bool(re.search(r"\d", title)),
        "titel_emoji": bool(_EMOJI.search(title)), "titel_gross": bool(re.search(r"\b[A-ZÄÖÜ]{4,}\b", title)),
        "titel_kurz": len(title) <= 45, "abends": when.hour >= 17, "wochenende": when.weekday() >= 5,
    }
    b = v.get("bau")
    if b:
        cap = b["caption"].replace("*", "")
        f["caption"] = bool(cap)
        if cap:
            f.update(caption_frage=bool(_QUESTION.search(cap)), caption_kurz=len(re.findall(r"\w+", cap)) <= 6,
                     caption_bleibt=b["caption_sek"] >= b["sek"] * 0.9, caption_kasten=b["caption_stil"] == "kasten")
        f.update({k: bool(b[k]) for k in ("einstieg", "jumpcuts", "zooms", "broll")})
        if b.get("energie") is not None:
            f["energie"] = b["energie"] >= 45
    return f


def d7(v: dict) -> int:
    x = v.get("d7") or {}
    return x.get("engaged") or x.get("views") or 0  # „engaged“: Zählweise blieb 2025/26 gleich, „views“ nicht


def _rank(values: list[float]) -> list[float]:
    """Rang 0..1, gleiche Werte gleicher Rang."""
    n = len(values)
    return [(sum(x < v for x in values) + 0.5 * (sum(x == v for x in values) - 1)) / max(n - 1, 1) for v in values]


def mature(videos: dict[str, dict]) -> list[dict]:
    """Reife Shorts mit Wertung 0–100: 60 % Aufrufe der ersten 7 Tage, 40 % Zuschauerbindung (jeweils Rang im Kanal)."""
    vs = [dict(v) for v in videos.values() if v.get("d7") and _age(v) >= MATURE_DAYS]
    if not vs:
        return []
    views = _rank([d7(v) for v in vs])
    with_ret = [v for v in vs if _binding(v) is not None]
    ret = dict(zip([v["id"] for v in with_ret], _rank([_binding(v) for v in with_ret])))
    for v, r in zip(vs, views):
        b = ret.get(v["id"])
        v["wertung"] = round(100 * (r if b is None else 0.6 * r + 0.4 * b))
    return sorted(vs, key=lambda v: -v["wertung"])


def _binding(v: dict) -> float | None:
    """Bindung im Vergleich zu ähnlich langen Videos auf YouTube (0..1); ohne Kurve gar nicht werten, denn
    „% angesehen“ bevorzugt automatisch kurze Clips."""
    return v.get("relativ")


@functools.lru_cache(maxsize=4)
def _shuffles(n: int, rounds: int):
    import numpy as np
    return np.random.default_rng(7).random((rounds, n)).argsort(axis=1)


def _p_value(a: list[float], b: list[float], rounds: int = 2000) -> float:
    """Wie oft entsteht so ein Unterschied der Mittelwerte durch reinen Zufall? (Permutationstest, fester Startwert)"""
    import numpy as np
    diff, pool, n = abs(statistics.mean(a) - statistics.mean(b)), np.array(a + b, dtype=float), len(a)
    s = pool[_shuffles(len(pool), rounds)[:, :n]].sum(axis=1)
    hits = int((np.abs(s / n - (pool.sum() - s) / len(b)) >= diff - 1e-9).sum())
    return (hits + 1) / (rounds + 1)


def _level(a: list, b: list, p: float) -> str:
    """Bewusst streng: Es werden viele Merkmale gleichzeitig geprüft, da ist immer eins zufällig auffällig."""
    n = min(len(a), len(b))
    if n >= 8 and p < 0.01:
        return "deutlich"
    if n >= 5 and p < 0.05:
        return "tendenz"
    return "offen"


def _contrast(yes: list[dict], no: list[dict]) -> dict:
    p = _p_value([v["wertung"] for v in yes], [v["wertung"] for v in no])
    my, mn = statistics.median(d7(v) for v in yes), statistics.median(d7(v) for v in no)
    pct = lambda vs: [v["avg_pct"] for v in vs if v.get("avg_pct") is not None]  # noqa: E731
    return {"n": len(yes), "n_rest": len(no), "aufrufe": int(my), "aufrufe_rest": int(mn),
            "faktor": round(my / mn, 2) if mn else None,
            "gesehen": round(statistics.median(pct(yes))) if pct(yes) else None,
            "gesehen_rest": round(statistics.median(pct(no))) if pct(no) else None,
            "wertung": round(statistics.mean(v["wertung"] for v in yes)), "wertung_rest": round(statistics.mean(v["wertung"] for v in no)),
            "stufe": _level(yes, no, p), "p": round(p, 3)}


def compare(vs: list[dict], video: bool = False) -> list[dict]:
    feats = [(v, features(v, video)) for v in vs]
    out = []
    for key, (bereich, ja, nein) in {**MERKMALE, **(MERKMALE_VIDEO if video else {})}.items():
        yes, no = [v for v, f in feats if f.get(key) is True], [v for v, f in feats if f.get(key) is False]
        if min(len(yes), len(no)) < 3:
            continue
        out.append({"merkmal": key, "bereich": bereich, "ja": ja, "nein": nein, **_contrast(yes, no)})
    order = {"deutlich": 0, "tendenz": 1, "offen": 2}
    return sorted(out, key=lambda c: (order[c["stufe"]], c["p"]))


def drops(v: dict, n: int = 3) -> list[dict]:
    """Stellen, an denen die meisten abspringen – mit dem Satz, der dort gesprochen wird."""
    k, dur = v.get("kurve"), v["duration"]
    if not k:
        return []
    w = max(2, round(len(k) * 2 / dur))  # Fenster von rund 2 Sekunden
    cands = sorted(((k[i] - k[i + w], i) for i in range(len(k) - w)), reverse=True)
    out = []
    for loss, i in cands:
        if loss < 0.04 or len(out) >= n:
            break
        if any(abs(i - o["_i"]) < w * 1.5 for o in out):
            continue
        a, b = (i + 1) / len(k) * dur, (i + 1 + w) / len(k) * dur
        out.append({"_i": i, "von": round(a, 1), "bis": round(b, 1), "verlust": round(loss * 100), "text": spoken(v, a - 1, b + 0.5)})
    return [{x: y for x, y in o.items() if x != "_i"} for o in sorted(out, key=lambda o: o["von"])]


def spoken(v: dict, a: float, b: float) -> str:
    return " ".join(w for t, w in (v.get("bau") or {}).get("worte", []) if a <= t < b)


def at_second(v: dict, sec: float) -> float | None:
    k = v.get("kurve")
    return k[min(len(k) - 1, max(0, round(sec / v["duration"] * len(k)) - 1))] if k else None


# ---------------------------------------------------------------- Regeln

def active_rules(data: dict | None = None) -> list[dict]:
    return [r for r in (data or _load())["regeln"] if r["aktiv"]]


def prompt_block() -> str:
    """Übernommene Regeln für jeden Shorts-Prompt (Clip-Auswahl, Captions, Titel)."""
    try:
        rules = [r for r in active_rules() if r["bereich"] not in MANUELL]
    except Exception:  # Lernen darf die Produktion nie aufhalten
        traceback.print_exc()
        return ""
    if not rules:
        return ""
    lines = [f"- {BEREICHE[r['bereich']]}: " + ("Zum Vergleichen nur bei etwa der Hälfte der Clips: " if r.get("test") else "") + r["text"]
             for r in rules]
    return ("\nAus den Zahlen des eigenen Kanals gelernt (vom Kanalbetreiber übernommen; gilt, soweit es zum Clip passt, "
            "nie auf Kosten der Wahrheit):\n" + "\n".join(lines) + "\n")


def rule_result(rule: dict, vs: list[dict]) -> dict:
    """Hilft die Regel? Tests und Merksätze am Merkmal gemessen (nur Shorts seit der Übernahme), sonst Clips mit der
    Regel gegen alle davor/ohne. rule["ja"]: Will die Regel das Merkmal (True) oder gerade nicht (False)?"""
    if rule.get("test") or rule["bereich"] in MANUELL:
        since = [(features(v).get(rule.get("merkmal")), v) for v in vs if _dt(v["published"]) >= _dt(rule["seit"])]
        yes = [v for f, v in since if f is rule.get("ja", True)]
        no = [v for f, v in since if f is (not rule.get("ja", True))]
    else:
        yes = [v for v in vs if rule["id"] in ((v.get("bau") or {}).get("regeln") or [])]
        no = [v for v in vs if rule["id"] not in ((v.get("bau") or {}).get("regeln") or [])]
    if min(len(yes), len(no)) < 5:
        return {"stand": "sammelt", "n": len(yes), "n_rest": len(no)}
    c = _contrast(yes, no)
    better = c["wertung"] > c["wertung_rest"]
    stand = "unklar" if c["stufe"] == "offen" else "hilft" if better else "schadet"
    return {"stand": stand, **c}


# ---------------------------------------------------------------- KI-Auswertung

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["vorschlaege"],
    "properties": {
        "vorschlaege": {"type": "array", "description": "3-6 Vorschläge, der wichtigste zuerst", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["titel", "regel", "warum", "bereich", "merkmal", "videos", "test"],
            "properties": {
                "titel": {"type": "string", "description": "max. 8 Wörter"},
                "regel": {"type": "string", "description": "Eine konkrete Anweisung im Imperativ, wie sie der Clip-Auswahl-KI gegeben wird"},
                "warum": {"type": "string", "description": "1-3 Sätze mit Zahlen aus den Daten, einfache Sprache"},
                "bereich": {"type": "string", "enum": list(BEREICHE)},
                "merkmal": {"type": "string", "enum": ["", *MERKMALE], "description": "Merkmal, auf dem der Vorschlag beruht, sonst leer"},
                "videos": {"type": "array", "items": {"type": "string"}, "description": "Kürzel der Videos, die das zeigen (S1, V2 …), 1 bis 4, nie leer"},
                "test": {"type": "boolean", "description": "true = erst an der Hälfte der Clips ausprobieren (nur mit merkmal)"},
            }}},
    },
}

def _describe(v: dict, video: bool = False) -> str:
    b, start = v.get("bau") or {}, 30 if video else 3
    parts = [f"[{v['id']}] Wertung {v['wertung']} · {d7(v)} Aufrufe/7 T · {v['published'][:10]} · {v['duration']} s · {v.get('avg_pct', '?')} % angesehen",
             f"Titel: {v['title']}"]
    if v.get("kurve"):
        parts.append(f"noch dabei: nach {start} s {at_second(v, start):.0%}, Mitte {at_second(v, v['duration'] / 2):.0%}, Ende {v['kurve'][-3]:.0%}"
                     f" · Bindung zu ähnlich langen Videos {v['relativ']:.2f} (0,5 = Durchschnitt)")
    parts.append(f"{v['likes']} Likes, {v['comments']} Kommentare, {v.get('shares', 0)} geteilt, {v.get('abos', 0)} neue Abos")
    if b:
        parts.append(f"Caption: {b['caption'] or 'keine'} · Anfang: „{spoken(v, 0, 5)}“")
    for d in drops(v):
        parts.append(f"Absprung {d['von']:.0f}-{d['bis']:.0f} s: -{d['verlust']} Punkte" + (f" bei „{d['text']}“" if d["text"] else ""))
    return "\n  ".join(parts)


def _table(comp: list[dict], what: str = "Shorts") -> str:
    return "\n".join(f"- {c['merkmal']} ({c['ja']}): {c['n']} {what}, {c['aufrufe']} Aufrufe, {c['gesehen']} % | {c['nein']}: "
                     f"{c['n_rest']} {what}, {c['aufrufe_rest']} Aufrufe, {c['gesehen_rest']} % | mittlere Wertung {c['wertung']} zu {c['wertung_rest']} | Beleg: {c['stufe']}" for c in comp) or "zu wenig Daten"


def suggestions(raw: list[dict], comp: list[dict], ids: set[str]) -> list[dict]:
    """Vorschläge der KI prüfen: Wie sicher sie sind, kommt aus dem Vergleich, nie von der KI."""
    by_key = {c["merkmal"]: c for c in comp}
    found = []
    for s in raw[:6]:
        c = by_key.get(s["merkmal"])
        area = s["bereich"] if s["bereich"] in BEREICHE else "auswahl"
        if c and c["bereich"] in MANUELL:
            area = c["bereich"]
        found.append({
            "id": uuid.uuid4().hex[:8], "titel": s["titel"][:90], "text": s["regel"][:400], "warum": s["warum"][:600],
            "bereich": area, "manuell": area in MANUELL,
            "merkmal": s["merkmal"] if c else None, "ja": c["wertung"] >= c["wertung_rest"] if c else True, "test": bool(s["test"] and c), "videos": [i for i in s["videos"] if i in ids][:6],
            "stufe": c["stufe"] if c else "vermutung", "n": c["n"] if c else len([i for i in s["videos"] if i in ids]),
            "n_rest": c["n_rest"] if c else None,
        })
    return found


# ---------------------------------------------------------------- Aktionen aus der Oberfläche

def _need_channel() -> str:
    cid = channel_id()
    if not cid:
        raise LernError("YouTube ist nicht verbunden.")
    return cid


def decide(sid: str, accept: bool, text: str | None = None) -> None:
    with _lock:
        cid = _need_channel()
        data = _load(cid)
        s = next((x for x in data["vorschlaege"] if x["id"] == sid), None)
        if not s:
            raise LernError("Vorschlag nicht gefunden")
        data["vorschlaege"].remove(s)
        if accept:
            text = " ".join((text or s["text"]).split())[:400]
            data["regeln"].insert(0, {**{k: s[k] for k in ("id", "titel", "bereich", "manuell", "merkmal", "ja", "test", "warum", "stufe")},
                                      "text": text, "aktiv": True, "seit": _iso(_now())})
        else:
            data["abgelehnt"].append(s["text"])
        _save(data, cid)


def set_rule(rid: str, active: bool | None = None, text: str | None = None, delete: bool = False) -> None:
    with _lock:
        cid = _need_channel()
        data = _load(cid)
        r = next((x for x in data["regeln"] if x["id"] == rid), None)
        if not r:
            raise LernError("Regel nicht gefunden")
        if delete:
            data["regeln"].remove(r)
        if active is not None:
            r["aktiv"] = active
        if text and text.strip():
            r["text"] = " ".join(text.split())[:400]
        _save(data, cid)


def overview() -> dict:
    from . import kanalcheck, neuigkeiten, reichweite

    data = _load(channel_id())
    check = data["kanalcheck"] or {}
    vs, lang = mature(data["videos"]), mature(check.get("lang") or {})
    score = {v["id"]: v["wertung"] for v in vs + lang}
    reach = reichweite.je_video(channel_id())
    now, posts = _now(), accounts.read_json(POSTS_FILE, []) or []

    def rows(videos: dict, video: bool) -> list[dict]:
        return [{**{k: v.get(k) for k in ("id", "title", "published", "duration", "views", "likes", "comments", "shares", "abos",
                                          "avg_pct", "avg_sec", "minuten", "herkunft", "relativ", "kurve", "job_id", "clip_id")},
                 **reach.get(v["id"], {}), "art": "video" if video else "shorts", "d7": d7(v), "wertung": score.get(v["id"]), "alter": round(_age(v), 1),
                 "caption": (v.get("bau") or {}).get("caption"), "worte": (v.get("bau") or {}).get("worte"), "absprung": drops(v),
                 "dabei": at_second(v, 30 if video else 3), "stellen": kanalcheck.highlights(v) if video else []} for v in videos.values()]

    def curve(group: list[dict]) -> list[float] | None:
        full = [v["kurve"] for v in group if v.get("kurve") and len(v["kurve"]) == 100]
        return [round(statistics.median(k[i] for k in full), 3) for i in range(100)] if len(full) >= 3 else None

    regeln = [{**r, "wirkung": rule_result(r, vs)} for r in data["regeln"]]
    videos = sorted(rows(data["videos"], False) + rows(check.get("lang") or {}, True), key=lambda v: v["published"], reverse=True)
    return {
        "verbunden": youtube.status()["connected"], "erlaubt": youtube.can_analyze(), "kanal": data["kanal"],
        "synced_at": data["synced_at"], "status": status(), "einstellungen": accounts.load_settings()["lernen"],
        "reif": len(vs) + len(lang), "min": MIN_ANALYSE, "reif_tage": MATURE_DAYS, "streams": data.get("streams") or 0,
        "woche": sum(_age(v) <= 7 for v in data["videos"].values()),
        "geplant": sum(p["platform"] == "youtube" and p["status"] in ("geplant", "bei youtube geplant")
                       and now <= _dt(p["scheduled_at"]) <= now + timedelta(days=7) for p in posts),
        "kurven": {"shorts": curve(vs), "video": curve(lang)},
        "videos": videos, "vergleich": {"shorts": compare(vs), "video": compare(lang, video=True)},
        "vorschlaege": data["vorschlaege"], "bericht": check.get("bericht"),
        "neues": neuigkeiten.liste(data["videos"], check.get("lang") or {}, check.get("zahlen"), regeln) if data["synced_at"] else [],
        "regeln": regeln, "bereiche": BEREICHE,
    }


def dashboard() -> dict | None:
    """Tägliche Zahlen und Zuschauer je Zeitraum (groß, deshalb eigener Abruf)."""
    from . import reichweite
    data = _load(channel_id())
    z = (data["kanalcheck"] or {}).get("zahlen")
    return z and {**z, "reichweite": reichweite.uebersicht(channel_id(), set(data["videos"]))}


def video(vid: str) -> dict:
    """Suchbegriffe und empfehlende Videos zu einem Video, beim Aufklappen geholt."""
    from googleapiclient.errors import HttpError

    from . import signale
    data = _load(channel_id())
    if vid not in data["videos"] and vid not in ((data["kanalcheck"] or {}).get("lang") or {}):
        raise LernError("Dieses Video kennt die Analyse nicht.")
    try:
        return signale.details([vid])[vid]
    except HttpError as exc:
        raise _http(exc)
    except youtube.YouTubeError as exc:
        raise LernError(str(exc))


def status() -> dict:
    return {**_state, "sekunden": round(time.time() - _state["seit"]) if _state["running"] else 0}


# ---------------------------------------------------------------- Hintergrund

def _stage(text: str, value: float | None = None, schritt: int | None = None) -> None:
    """Schritte: 0 Videos suchen, 1 Zahlen je Video, 2 Zuschauer, 3 KI."""
    _state.update(stage=text, value=value)
    if schritt is not None:
        _state.update(schritt=schritt, seit=time.time())


def run(what: str, wait: bool = False) -> None:
    """„sync“ = Zahlen holen (und bei genug neuen Videos auswerten), „kanal“ = Zahlen holen und die KI auswerten lassen."""
    from . import kanalcheck
    if not _busy.acquire(blocking=False):
        return
    _state.update(running=what, stage="", value=None, schritt=0, seit=time.time(), error=None)

    def work():
        try:
            data = sync()
            n = len(mature(data["videos"])) + len(mature(data["kanalcheck"]["lang"]))
            new = n - (data["analyse"] or {}).get("shorts", 0)
            if what == "kanal" or (data["analyse"] and accounts.load_settings()["lernen"]["auto"] and new >= AUTO_NEW):
                kanalcheck.analyse()
        except (LernError, llm.LLMError) as exc:
            _state["error"] = str(exc)
        except Exception as exc:
            traceback.print_exc()
            _state["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            _state.update(running=None, stage="", value=None)
            _busy.release()

    if wait:
        work()
    else:
        threading.Thread(target=work, daemon=True, name="cadence-lernen").start()


def start_background() -> None:
    """Einmal am Tag von selbst aktualisieren, solange Cadence läuft."""
    def loop():
        time.sleep(60)  # Start der App nicht ausbremsen
        tried = None
        while True:
            try:
                if speicher.gesperrt():
                    time.sleep(60)
                    continue
                last = _load()["synced_at"]
                due = not last or _now() - _dt(last) > timedelta(hours=SYNC_HOURS)
                fresh = tried is None or _now() - tried > timedelta(hours=6)  # nach einem Fehler nicht ständig neu versuchen
                if youtube.can_analyze() and due and fresh:
                    tried = _now()
                    run("sync", wait=True)
            except Exception:
                traceback.print_exc()
            time.sleep(1800)
    threading.Thread(target=loop, daemon=True, name="cadence-lernen-takt").start()
