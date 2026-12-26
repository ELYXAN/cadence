"""„Was ist neu“ oben in der Analyse: Auffälliges der letzten Tage, gerechnet aus den gespeicherten Zahlen (ohne KI, ohne neue Abfragen).

Verglichen wird immer mit dem eigenen Kanal und nur innerhalb derselben Art. Mindestmengen verhindern Meldungen aus Zufall bei wenigen Aufrufen.
"""
from __future__ import annotations

import statistics
from datetime import date, timedelta

from . import lernen

MIN_AUFRUFE = 50     # darunter ist jede Schwankung Zufall
MIN_VERGLEICH = 5    # so viele ältere Videos braucht „wie üblich“
GUT, SCHWACH = 2.0, 0.4
WOCHE = 0.3          # ab dieser Abweichung ist eine Woche auffällig
NEU_TAGE = lernen.MATURE_DAYS + 14   # so lange gilt ein Video hier als neu
ALT_TAGE = 100
WORT = {"video": "Videos", "shorts": "Shorts"}


def _mal(x: float) -> str:
    return f"{x:.1f}".replace(".", ",").removesuffix(",0") + "-mal"


def _zahl(n: float) -> str:
    return f"{round(n):,}".replace(",", ".")


def _videos(videos: list[dict], art: str) -> list[dict]:
    """Neue Videos, die in der ersten Woche deutlich besser oder schwächer liefen als die 20 davor."""
    out, vs = [], sorted((v for v in videos if v.get("d7")), key=lambda v: v["published"])
    for i, v in enumerate(vs):
        age = lernen._age(v)
        before = [lernen.d7(x) for x in vs[:i] if lernen._age(x) >= lernen.MATURE_DAYS][-20:]
        if age > NEU_TAGE or len(before) < MIN_VERGLEICH:
            continue
        usual, n = statistics.median(before), lernen.d7(v)
        x, done = n / max(usual, 1), age >= lernen.MATURE_DAYS
        text = f"{_zahl(n)} Aufrufe {'in den ersten 7 Tagen' if done else 'bisher'}, üblich sind {_zahl(usual)} in der ersten Woche."
        if n >= MIN_AUFRUFE and x >= GUT:
            out.append({"ton": "gut", "titel": f"{'Lief' if done else 'Läuft schon jetzt'} {_mal(x)} so gut wie deine {WORT[art]} sonst", "text": text, "video": v["id"], "stark": x})
        elif done and usual >= MIN_AUFRUFE and x <= SCHWACH:
            out.append({"ton": "schlecht", "titel": "Lief deutlich schwächer als üblich", "text": text, "video": v["id"], "stark": 1 / max(x, 0.1)})
    return out


def _wieder_da(videos: dict[str, dict], top: dict, art: str) -> list[dict]:
    """Alte Videos, die in den letzten 28 Tagen viel öfter liefen als in den zwei Monaten davor."""
    lang, out = {x["id"]: x["aufrufe"] for x in top["90"]["top"][art]}, []
    for x in top["28"]["top"][art]:
        v, now = videos.get(x["id"]), x["aufrufe"]
        if not v or x["id"] not in lang or now < MIN_AUFRUFE or lernen._age(v) < ALT_TAGE:
            continue
        before = max(0, lang[x["id"]] - now) / 62 * 28
        if now >= GUT * max(before, 1):
            out.append({"ton": "gut", "titel": "Älteres Video zieht wieder an", "video": x["id"], "stark": now / max(before, 1),
                        "text": f"{_zahl(now)} Aufrufe in den letzten 28 Tagen, davor " + (f"waren es rund {_zahl(before)} in derselben Zeit." if before >= 5 else "fast keine.")})
    return out


def _woche(z: dict) -> list[dict]:
    """Letzte 7 Tage gegen den Schnitt der 4 Wochen davor."""
    last = date.fromisoformat(z["bis"])
    if (last - date.fromisoformat(z["von"])).days < 34:
        return []
    days = {a: {d[0]: d for d in z["tage"][a]} for a in WORT}

    def total(a: str, k: int, field: int) -> int:   # Woche k (0 = letzte)
        return sum(days[a].get(str(last - timedelta(days=7 * k + i)), [0] * 5)[field] for i in range(7))

    out = []
    now, usual = {a: total(a, 0, 1) for a in WORT}, {a: sum(total(a, k, 1) for k in range(1, 5)) / 4 for a in WORT}
    n, u = sum(now.values()), sum(usual.values())
    if max(n, u) >= MIN_AUFRUFE and abs(n - u) >= WOCHE * max(u, 1):
        main = max(WORT, key=lambda a: abs(now[a] - usual[a]))
        share = f" Das liegt vor allem an deinen {WORT[main]}." if min(usual.values()) >= MIN_AUFRUFE / 2 else ""
        up, much = n > u, n / max(u, 1)
        out.append({"ton": "gut" if up else "schlecht", "stark": 99,
                    "titel": f"{_mal(much)} so viele Aufrufe wie üblich" if much >= 2 else f"Aufrufe {abs(round((much - 1) * 100))} % {'höher' if up else 'niedriger'} als üblich",
                    "text": f"{_zahl(n)} in den letzten 7 Tagen, sonst rund {_zahl(u)} pro Woche.{share}"})
    abos, before = sum(total(a, 0, 3) for a in WORT), sum(total(a, k, 3) for a in WORT for k in range(1, 5)) / 4
    if abs(abos - before) >= max(5, abs(before)):
        out.append({"ton": "gut" if abos > before else "schlecht", "stark": 50,
                    "titel": f"{_zahl(abos)} neue Abos in einer Woche" if abos > 0 else f"{_zahl(-abos)} Abos verloren" if abos < 0 else "Keine neuen Abos",
                    "text": f"Unterm Strich in den letzten 7 Tagen, sonst rund {'+' if round(before) > 0 else ''}{_zahl(before)} pro Woche."})
    return out


def liste(shorts: dict[str, dict], lang: dict[str, dict], zahlen: dict | None, regeln: list[dict]) -> list[dict]:
    """Höchstens 4 Meldungen (eine Reihe): erst der ganze Kanal, dann einzelne Videos (die auffälligsten), dann Regeln, die schaden."""
    week, single = [], []
    for art, videos in (("shorts", shorts), ("video", lang)):
        single += _videos(list(videos.values()), art)
        if zahlen:
            single += _wieder_da(videos, zahlen["zeitraum"], art)
    if zahlen:
        week = _woche(zahlen)
    single.sort(key=lambda x: -x["stark"])
    good, bad = [x for x in single if x["ton"] == "gut"][:3 - len(week)], [x for x in single if x["ton"] == "schlecht"][:1]
    rules = [{"ton": "schlecht", "titel": "Eine übernommene Regel schadet eher", "text": r["titel"], "regel": r["id"]}
             for r in regeln if r.get("aktiv") and r["wirkung"]["stand"] == "schadet"][:1]
    return [{k: v for k, v in x.items() if k != "stark"} for x in (week + good + bad + rules)[:4]]
