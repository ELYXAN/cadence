"""Referenz-Board: Referenz-Ordner für Shorts und Long-Form als Markdown in content/references/.

Ein Ordner (z. B. ein Creator oder ein Thema) bündelt beliebig viele Video-Links und Screenshots. Format,
Aspekte, Tags und „was ist gut“ gelten für den ganzen Ordner; pro Link gibt es eine optionale Notiz.

Eine Wahrheit: Jeder Ordner ist genau eine Datei `content/references/<id>.md`. Die Web-App und jeder Agent
lesen und schreiben dieselbe Datei. Aufbau:

    ---
    titel: "..."
    typ: "short"                     # short | long | kanal | bild | website | sonstiges
    format: "shorts"                 # shorts | long | beide | sonstiges
    creator: "..."
    links: [{"url": "https://...", "titel": "...", "format": "long", "notiz": "", "meta": {...}}]
    aspekte: ["hook", "untertitel"]  # worauf sich die Referenz bezieht (Tags)
    tags: ["gaming"]                 # freie Tags
    bilder: ["bilder/<id>-1.png"]    # Screenshots, relativ zu content/references/
    gespeichert: "2026-12-19"
    ---
    # Referenz: <Titel>

    ## Was genau ist daran gut?
    <freier Text>

    ## Bausteine
    - Hook: <was genau am Hook gut ist>
    - Untertitel: ...

    ## Notizen          (alles Weitere bleibt beim Speichern unverändert erhalten)

Fremde Videos werden nie heruntergeladen: Optik nur über Screenshots, die der User selbst hinzufügt.
"""
from __future__ import annotations

import json
import re
import threading
import unicodedata
from datetime import date
from pathlib import Path

import requests

from . import config, llm

REF_DIR = config.PROJECT_ROOT / "content" / "references"
IMG_DIR = REF_DIR / "bilder"
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

# Aspekte: Schlüssel -> Bezeichnung (wie in den Markdown-Bausteinen)
ASPECTS = {
    "hook": "Hook",
    "schnitt": "Schnitt/Tempo",
    "untertitel": "Untertitel",
    "motion": "Motion Graphics",
    "gestaltung": "Gestaltung/Farben",
    "titel": "Titel/Thumbnail",
    "story": "Story/Aufbau",
    "ton": "Ton/Musik",
    "ende": "Ende/CTA",
}
# ältere Bezeichnungen aus der Vorlage
ASPECT_ALIASES = {"untertitel/grafik": "untertitel", "schnitt": "schnitt", "tempo": "schnitt", "cta": "ende",
                  "ende": "ende", "thumbnail": "titel", "titel": "titel", "musik": "ton", "ton": "ton"}
FORMATS = ("shorts", "long", "beide", "sonstiges")
TYPES = ("short", "long", "kanal", "bild", "website", "sonstiges")

_lock = threading.RLock()
_analyzing: set[str] = set()


class ReferenceError_(RuntimeError):
    pass


# ---------------------------------------------------------------- Hilfen

def slugify(text: str) -> str:
    t = text.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    t = re.sub(r"[^a-z0-9]+", "-", t).strip("-")
    return t[:60].strip("-") or "referenz"


def _path(ref_id: str) -> Path:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", ref_id or ""):
        raise ReferenceError_("Ungültige Referenz-ID")
    return REF_DIR / f"{ref_id}.md"


def _aspect_key(label: str) -> str | None:
    l = label.strip().lower()
    for k, v in ASPECTS.items():
        if l == v.lower() or l == k:
            return k
    return ASPECT_ALIASES.get(l)


# ---------------------------------------------------------------- Markdown lesen/schreiben

def _parse_front(block: str) -> dict:
    """Frontmatter: `schluessel: <JSON-Wert>` pro Zeile (gültiges YAML). Fallback: Rohtext."""
    out = {}
    for line in block.splitlines():
        if not line.strip() or line.lstrip().startswith("#") or ":" not in line:
            continue
        k, v = line.split(":", 1)
        v = v.strip()
        try:
            out[k.strip()] = json.loads(v) if v else ""
        except json.JSONDecodeError:
            out[k.strip()] = v.strip("'\"")
    return out


def _sections(body: str) -> tuple[str, list[tuple[str, str]]]:
    """Titelzeile und Liste (Überschrift, Inhalt) der ##-Abschnitte."""
    title, secs, cur, buf = "", [], None, []
    for line in body.splitlines():
        if line.startswith("# ") and not title and cur is None:
            title = line[2:].strip()
            continue
        if line.startswith("## "):
            if cur is not None:
                secs.append((cur, "\n".join(buf).strip()))
            cur, buf = line[3:].strip(), []
            continue
        if cur is not None:
            buf.append(line)
        elif line.strip():
            buf.append(line)
            cur = cur or ""
    if cur is not None:
        secs.append((cur, "\n".join(buf).strip()))
    return title, secs


def parse(text: str, ref_id: str) -> dict:
    front = {}
    body = text
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n?", text, re.S)
    if m:
        front = _parse_front(m.group(1))
        body = text[m.end():]
    title, secs = _sections(body)
    title = re.sub(r"^Referenz:\s*", "", title)
    ref = {
        "id": ref_id, "titel": front.get("titel") or title or ref_id, "typ": front.get("typ") or "sonstiges",
        "format": front.get("format") or "sonstiges", "creator": front.get("creator") or "",
        "links": [_norm_link(l) for l in (front.get("links") or []) if isinstance(l, dict) and l.get("url")],
        "aspekte": list(front.get("aspekte") or []), "tags": list(front.get("tags") or []),
        "bilder": list(front.get("bilder") or []),
        "gespeichert": front.get("gespeichert") or "", "gut": "", "bausteine": {}, "bausteine_extra": [], "rest": [],
    }
    for head, content in secs:
        h = head.lower()
        if h.startswith("was genau"):
            ref["gut"] = "" if re.fullmatch(r"_?offen_?|_offen[^_]*_", content.strip()) else content
        elif h.startswith("bausteine"):
            for line in content.splitlines():
                mm = re.match(r"^\s*-\s*(?:\*\*)?([^:*]+?)(?:\*\*)?\s*:\s*(.*)$", line)
                key = _aspect_key(mm.group(1)) if mm else None
                if not key:
                    if line.strip():
                        ref["bausteine_extra"].append(line.rstrip())  # eigene Zeilen bleiben erhalten
                    continue
                val = mm.group(2).strip().lstrip("* ").strip()
                if key and val and not re.fullmatch(r"_?offen_?", val):
                    ref["bausteine"][key] = val
        else:
            ref["rest"].append([head, content])
    if front.get("link") and not ref["links"]:  # erstes Format: ein Link + meta pro Datei
        meta = front.get("meta") or {}
        ref["links"].append(_norm_link({"url": front["link"], "titel": "", "format": ref["format"], "meta": meta}))
    if not m:
        # Altformat (Vorlage ohne Kopfdaten): Felder aus „- **Feld:** Wert“ lesen
        meta_lines = dict(re.findall(r"^-\s*\*\*([^:*]+):\*\*\s*(.*)$", body, re.M))
        typ = (meta_lines.get("Typ") or "").lower()
        link = (meta_lines.get("Link oder Datei") or "").strip("_` ")
        if link.startswith("content/references/bilder/"):
            ref["bilder"].append(link.replace("content/references/", "", 1))
        elif re.match(r"https?://", link):
            ref["links"].append(_norm_link({"url": link}))
        ref["creator"] = meta_lines.get("Creator/Kanal", "")
        ref["gespeichert"] = meta_lines.get("Gespeichert am", "")
        if "long" in typ:
            ref["format"], ref["typ"] = "long", "long"
        elif "short" in typ:
            ref["format"], ref["typ"] = "shorts", "short"
        elif "website" in typ or "ui" in typ:
            ref["typ"] = "website"
        elif "kanal" in typ:
            ref["typ"] = "kanal"
        # Kopf-Liste nicht als „Notiz“ doppeln
        ref["rest"] = [r for r in ref["rest"] if r[0]]
    for k in ref["bausteine"]:
        if k not in ref["aspekte"]:
            ref["aspekte"].append(k)
    ref["aspekte"] = [a for a in ASPECTS if a in ref["aspekte"]]
    return ref


def _norm_link(l: dict) -> dict:
    return {"url": str(l.get("url", "")).strip(), "titel": l.get("titel") or "", "creator": l.get("creator") or "",
            "format": l.get("format") if l.get("format") in FORMATS else "", "notiz": l.get("notiz") or "",
            "meta": l.get("meta") or {}}


def render(ref: dict) -> str:
    def j(v):
        return json.dumps(v, ensure_ascii=False)

    front = ["---"]
    for k in ("titel", "typ", "format", "creator", "aspekte", "tags", "links", "bilder", "gespeichert"):
        front.append(f"{k}: {j(ref.get(k) if ref.get(k) is not None else '')}")
    front.append("---")
    out = front + ["", f"# Referenz: {ref['titel']}", "", "## Was genau ist daran gut?",
                   ref.get("gut", "").strip() or "_offen_", "", "## Bausteine"]
    for k, label in ASPECTS.items():
        val = (ref.get("bausteine") or {}).get(k, "").strip()
        if val or k in ref.get("aspekte", []):
            out.append(f"- {label}: {val or '_offen_'}")
    out += ref.get("bausteine_extra", [])
    for head, content in ref.get("rest", []):
        out += ["", f"## {head}", content]
    return "\n".join(out).rstrip() + "\n"


# ---------------------------------------------------------------- CRUD

def list_refs() -> list[dict]:
    if not REF_DIR.exists():
        return []
    out = []
    for p in REF_DIR.glob("*.md"):
        try:
            r = parse(p.read_text(encoding="utf-8"), p.stem)
        except Exception as exc:  # kaputte Datei nicht die ganze Liste sprengen lassen
            r = {"id": p.stem, "titel": p.stem, "fehler": str(exc), "aspekte": [], "tags": [], "bilder": [], "format": "sonstiges"}
        r["analysiert"] = p.stem in _analyzing
        r["geaendert"] = p.stat().st_mtime
        out.append(r)
    return sorted(out, key=lambda r: -r["geaendert"])


def load(ref_id: str) -> dict:
    p = _path(ref_id)
    if not p.exists():
        raise ReferenceError_(f"Referenz '{ref_id}' nicht gefunden")
    r = parse(p.read_text(encoding="utf-8"), ref_id)
    r["analysiert"] = ref_id in _analyzing
    return r


def save(ref: dict) -> dict:
    with _lock:
        REF_DIR.mkdir(parents=True, exist_ok=True)
        _path(ref["id"]).write_text(render(ref), encoding="utf-8", newline="\n")
    return load(ref["id"])


def _new_id(titel: str) -> str:
    base = slugify(titel)
    ref_id, n = base, 2
    while _path(ref_id).exists():
        ref_id, n = f"{base}-{n}", n + 1
    return ref_id


def _split_urls(urls) -> list[str]:
    if isinstance(urls, str):
        urls = re.split(r"[\s,]+", urls)
    out = []
    for u in urls or []:
        u = str(u).strip()
        if re.match(r"https?://\S+$", u) and u not in out:
            out.append(u)
    return out


def create(data: dict) -> dict:
    """Neuer Ordner – optional gleich mit Links (mehrere möglich)."""
    urls = _split_urls(data.get("links") or data.get("link") or [])
    links = fetch_many(urls)
    creators = {l["creator"] for l in links if l["creator"]}
    creator = (data.get("creator") or "").strip() or (creators.pop() if len(creators) == 1 else "")
    titel = (data.get("titel") or "").strip() or creator or (links[0]["titel"] if len(links) == 1 else "") or "Neuer Ordner"
    fmts = {l["format"] for l in links if l["format"]}
    fmt = data.get("format") if data.get("format") in FORMATS else (fmts.pop() if len(fmts) == 1 else ("beide" if fmts else "shorts"))
    ref = {
        "id": _new_id(titel), "titel": titel, "typ": data.get("typ") if data.get("typ") in TYPES else ("kanal" if creator else "sonstiges"),
        "format": fmt, "creator": creator, "links": links,
        "aspekte": [a for a in data.get("aspekte", []) if a in ASPECTS], "tags": [t for t in data.get("tags", []) if t],
        "bilder": [], "gespeichert": date.today().isoformat(),
        "gut": (data.get("gut") or "").strip(), "bausteine": {}, "bausteine_extra": [], "rest": [],
    }
    return save(ref)


def add_links(ref_id: str, urls) -> dict:
    ref = load(ref_id)
    known = {l["url"] for l in ref["links"]}
    new = [u for u in _split_urls(urls) if u not in known]
    if not new:
        raise ReferenceError_("Keine neuen Links gefunden (schon im Ordner oder keine gültige Adresse).")
    ref["links"] += fetch_many(new)
    if not ref["creator"]:
        creators = {l["creator"] for l in ref["links"] if l["creator"]}
        if len(creators) == 1:
            ref["creator"] = creators.pop()
    return save(ref)


def update(ref_id: str, patch: dict) -> dict:
    ref = load(ref_id)
    for k in ("titel", "creator", "gut"):
        if k in patch:
            ref[k] = str(patch[k] or "").strip()
    if patch.get("format") in FORMATS:
        ref["format"] = patch["format"]
    if patch.get("typ") in TYPES:
        ref["typ"] = patch["typ"]
    if isinstance(patch.get("aspekte"), list):
        ref["aspekte"] = [a for a in ASPECTS if a in patch["aspekte"]]
    if isinstance(patch.get("tags"), list):
        ref["tags"] = sorted({str(t).strip().lower() for t in patch["tags"] if str(t).strip()})
    if isinstance(patch.get("bausteine"), dict):
        b = dict(ref["bausteine"])
        for k, v in patch["bausteine"].items():
            if k in ASPECTS:
                v = str(v or "").strip()
                if v:
                    b[k] = v
                else:
                    b.pop(k, None)
        ref["bausteine"] = b
    if isinstance(patch.get("bilder"), list):  # Reihenfolge/Entfernen (nur bekannte Bilder)
        removed = [b for b in ref["bilder"] if b not in patch["bilder"]]
        ref["bilder"] = [b for b in patch["bilder"] if b in ref["bilder"]]
        for b in removed:
            _unlink_image(b)
    if isinstance(patch.get("links"), list):  # Reihenfolge, Entfernen, Notiz/Format pro Link
        by_url = {l["url"]: l for l in ref["links"]}
        out = []
        for l in patch["links"]:
            url = l.get("url") if isinstance(l, dict) else l
            if url in by_url:
                item = dict(by_url[url])
                if isinstance(l, dict):
                    if "notiz" in l:
                        item["notiz"] = str(l["notiz"] or "").strip()
                    if l.get("format") in FORMATS or l.get("format") == "":
                        item["format"] = l["format"]
                out.append(item)
        ref["links"] = out
    if not ref["titel"]:
        ref["titel"] = ref_id
    return save(ref)


def merge(target_id: str, source_ids: list[str]) -> dict:
    """Ordner zusammenführen: Links, Bilder, Aspekte, Tags und Texte wandern in den Ziel-Ordner, die Quellen werden gelöscht."""
    target = load(target_id)
    sources = [load(s) for s in source_ids if s != target_id]
    if not sources:
        raise ReferenceError_("Bitte mindestens einen weiteren Ordner zum Zusammenführen wählen.")
    for src in sources:
        known = {l["url"] for l in target["links"]}
        target["links"] += [l for l in src["links"] if l["url"] not in known]
        target["bilder"] += [b for b in src["bilder"] if b not in target["bilder"]]
        target["aspekte"] = [a for a in ASPECTS if a in set(target["aspekte"]) | set(src["aspekte"])]
        target["tags"] = sorted(set(target["tags"]) | set(src["tags"]))
        for k, v in src["bausteine"].items():
            cur = target["bausteine"].get(k, "")
            target["bausteine"][k] = v if not cur else (cur if v in cur else f"{cur} / {v}")
        if src["gut"] and src["gut"] not in target["gut"]:
            target["gut"] = (target["gut"] + "\n" + src["gut"]).strip()
        target["bausteine_extra"] += [x for x in src["bausteine_extra"] if x not in target["bausteine_extra"]]
        target["rest"] += [r for r in src["rest"] if r not in target["rest"]]
        if not target["creator"]:
            target["creator"] = src["creator"]
        if src["links"] and target["format"] != src["format"] and "sonstiges" not in (target["format"], src["format"]):
            target["format"] = "beide"
    saved = save(target)
    for src in sources:
        _path(src["id"]).unlink(missing_ok=True)  # Bilder gehören jetzt dem Ziel-Ordner
    return saved


def _unlink_image(b: str) -> None:
    f = (REF_DIR / b).resolve()
    if f.parent == IMG_DIR.resolve():
        f.unlink(missing_ok=True)


def delete(ref_id: str) -> None:
    ref = load(ref_id)
    for b in ref["bilder"]:
        _unlink_image(b)
    _path(ref_id).unlink(missing_ok=True)


def add_image(ref_id: str, data: bytes, filename: str) -> dict:
    ref = load(ref_id)
    ext = Path(filename or "bild.png").suffix.lower()
    if ext not in IMG_EXT:
        raise ReferenceError_("Nur Bilder (PNG, JPG, WEBP, GIF) – fremde Videos werden nicht gespeichert.")
    if len(data) > 15 * 1024 * 1024:
        raise ReferenceError_("Bild ist zu groß (max. 15 MB).")
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    n = 1
    while (IMG_DIR / f"{ref_id}-{n}{ext}").exists():
        n += 1
    (IMG_DIR / f"{ref_id}-{n}{ext}").write_bytes(data)
    ref["bilder"].append(f"bilder/{ref_id}-{n}{ext}")
    return save(ref)


def image_path(name: str) -> Path:
    f = (IMG_DIR / name).resolve()
    if f.parent != IMG_DIR.resolve() or not f.exists():
        raise ReferenceError_("Bild nicht gefunden")
    return f


# ---------------------------------------------------------------- Metadaten (nur API/oEmbed, kein Download)

def _yt_id(url: str) -> str | None:
    m = re.search(r"(?:v=|youtu\.be/|shorts/|embed/|live/)([A-Za-z0-9_-]{11})", url)
    return m.group(1) if m else None


def fetch_many(urls: list[str]) -> list[dict]:
    """Links mit Metadaten. YouTube gesammelt (bis 50 pro Anfrage), sonst einzeln."""
    from . import styles

    yt = {u: _yt_id(u) for u in urls if "youtu" in u and _yt_id(u)}
    batch = {}
    if yt and styles.has_api_key():
        ids = list(dict.fromkeys(yt.values()))
        for i in range(0, len(ids), 50):
            try:
                data = styles._get("videos", part="snippet,statistics,contentDetails", id=",".join(ids[i:i + 50]))
                for it in data.get("items", []):
                    batch[it["id"]] = it
            except Exception:
                pass
    out = []
    for u in urls:
        vid = yt.get(u)
        if vid and vid in batch:
            it = batch[vid]
            dur = styles._parse_duration(it["contentDetails"]["duration"])
            short = dur <= 180 or "/shorts/" in u
            out.append(_norm_link({
                "url": u, "titel": it["snippet"]["title"], "creator": it["snippet"]["channelTitle"],
                "format": "shorts" if short else "long",
                "meta": {"plattform": "youtube", "vorschau": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                         "aufrufe": int(it["statistics"].get("viewCount", 0)), "laenge_s": dur,
                         "veroeffentlicht": it["snippet"]["publishedAt"][:10]},
            }))
        else:
            m = fetch_meta(u)
            out.append(_norm_link({"url": u, "titel": m.get("titel") or "", "creator": m.get("creator") or "",
                                   "format": m.get("format") if m.get("format") in ("shorts", "long") else "",
                                   "meta": m.get("meta") or {}}))
    return out


def fetch_meta(link: str) -> dict:
    """Titel, Creator, Aufrufe, Länge, Vorschaubild. Schlägt still fehl (Referenz geht trotzdem)."""
    try:
        if "youtu" in link:
            vid = _yt_id(link)
            out = {"typ": "short" if "/shorts/" in link else "long", "format": "shorts" if "/shorts/" in link else "long",
                   "meta": {"plattform": "youtube", "vorschau": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else ""}}
            from . import styles
            if vid and styles.has_api_key():
                data = styles._get("videos", part="snippet,statistics,contentDetails", id=vid)
                if data.get("items"):
                    it = data["items"][0]
                    dur = styles._parse_duration(it["contentDetails"]["duration"])
                    out["titel"] = it["snippet"]["title"]
                    out["creator"] = it["snippet"]["channelTitle"]
                    out["meta"].update(aufrufe=int(it["statistics"].get("viewCount", 0)), laenge_s=dur,
                                       veroeffentlicht=it["snippet"]["publishedAt"][:10])
                    if dur <= 180:
                        out["typ"], out["format"] = "short", "shorts"
            if "titel" not in out:
                o = requests.get("https://www.youtube.com/oembed", params={"url": link, "format": "json"}, timeout=8)
                if o.ok:
                    out["titel"], out["creator"] = o.json().get("title"), o.json().get("author_name")
            return out
        if "tiktok.com" in link:
            o = requests.get("https://www.tiktok.com/oembed", params={"url": link}, timeout=8)
            out = {"typ": "short", "format": "shorts", "meta": {"plattform": "tiktok"}}
            if o.ok:
                d = o.json()
                out["titel"] = (d.get("title") or "")[:90] or None
                out["creator"] = d.get("author_name")
                out["meta"]["vorschau"] = d.get("thumbnail_url", "")
            return out
        if "instagram.com" in link:
            return {"typ": "short", "format": "shorts", "meta": {"plattform": "instagram"}}
        return {"typ": "website", "format": "sonstiges", "meta": {}}
    except Exception:
        return {}


# ---------------------------------------------------------------- KI-Vorschlag pro Aspekt

SUGGEST_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["gut", "aspekte", "bausteine", "tags"],
    "properties": {
        "gut": {"type": "string", "description": "2-4 Sätze: Was an dieser Referenz übertragbar gut ist"},
        "aspekte": {"type": "array", "items": {"type": "string", "enum": list(ASPECTS)}},
        "bausteine": {
            "type": "object", "additionalProperties": False, "required": list(ASPECTS),
            "properties": {k: {"type": "string", "description": f"{v}: konkrete, übertragbare Beobachtung oder leer"} for k, v in ASPECTS.items()},
        },
        "tags": {"type": "array", "items": {"type": "string"}, "description": "2-5 kurze freie Tags, kleingeschrieben"},
    },
}


def suggest(ref_id: str) -> dict:
    """Claude schaut sich Screenshots + Metadaten an und schlägt Aspekte/Bausteine vor (überschreibt nichts Gefülltes)."""
    if ref_id in _analyzing:
        raise ReferenceError_("Analyse läuft bereits.")
    _analyzing.add(ref_id)
    try:
        ref = load(ref_id)
        imgs = [str((REF_DIR / b).resolve()) for b in ref["bilder"] if (REF_DIR / b).exists()][:8]
        imgs += _thumbs_for_analysis(ref, 8 - len(imgs))
        prompt = (
            "Du hilfst einem deutschen Gaming-Creator (Trophy Hunting, Ziel: neue Zuschauer für Twitch über Shorts und "
            "Long-Form), eine Stil-Referenz in übertragbare Bausteine zu zerlegen. Beschreibe Muster, die man selbst "
            "anwenden kann – nicht den Inhalt nacherzählen und nichts erfinden. Was du nicht sehen oder ableiten kannst, "
            "lässt du leer.\n\n"
            f"Referenz-Ordner: {ref['titel']}\nFormat: {ref['format']}\nCreator: {ref['creator'] or '-'}\n"
            f"Videos im Ordner (Aufrufe | Länge s | Titel | Notiz):\n{_links_text(ref)}\n"
            f"Notiz des Users (was gut ist): {ref['gut'] or '-'}\n"
            f"Bereits getaggte Aspekte: {', '.join(ASPECTS[a] for a in ref['aspekte']) or '-'}\n"
            f"Vorhandene Bausteine: {json.dumps(ref['bausteine'], ensure_ascii=False)}\n\n"
            "Aspekte: " + ", ".join(f"{k} = {v}" for k, v in ASPECTS.items()) + "\n"
        )
        if imgs:
            prompt += ("\nLies diese Screenshots mit dem Read-Werkzeug und achte auf Untertitel (Position, Farbe, Größe, "
                       "Wörter pro Einblendung), Layout, Grafiken/Overlays, Farben, Thumbnail-Gestaltung:\n" + "\n".join(imgs))
            prompt += ("\nBilder, deren Name mit „vorschau_“ beginnt, sind die Vorschaubilder (Thumbnails) der Videos – "
                       "achte dort auf Gestaltung, Text, Gesichter, Farben.") if any("vorschau_" in i for i in imgs) else ""
            res = llm.ask_claude_code(prompt + "\n\nAntworte ausschließlich im JSON-Format.", SUGGEST_SCHEMA,
                                      tools="Read", add_dir=str(REF_DIR.parent.parent), timeout=600)
        else:
            res = llm.ask("claude", prompt + "\nKeine Screenshots vorhanden – stütze dich auf Metadaten und Notiz.\n"
                          "Antworte ausschließlich im JSON-Format.", SUGGEST_SCHEMA)
        ref = load(ref_id)
        if not ref["gut"] and res.get("gut"):
            ref["gut"] = res["gut"].strip()
        for k, v in (res.get("bausteine") or {}).items():
            if k in ASPECTS and v and v.strip() and not ref["bausteine"].get(k):
                ref["bausteine"][k] = v.strip()
        ref["aspekte"] = [a for a in ASPECTS if a in set(ref["aspekte"]) | set(res.get("aspekte") or []) | set(ref["bausteine"])]
        ref["tags"] = sorted(set(ref["tags"]) | {t.strip().lower() for t in res.get("tags", []) if t.strip()})
        return save(ref)
    finally:
        _analyzing.discard(ref_id)


def _links_text(ref: dict, limit: int = 30) -> str:
    links = sorted(ref["links"], key=lambda l: -(l["meta"].get("aufrufe") or 0))[:limit]
    return "\n".join(f"- {l['meta'].get('aufrufe', '?')} | {l['meta'].get('laenge_s', '?')} | {l['titel'] or l['url']}"
                     f"{' | ' + l['notiz'] if l['notiz'] else ''}" for l in links) or "- keine"


def _thumbs_for_analysis(ref: dict, limit: int) -> list[str]:
    """Öffentliche Vorschaubilder nur für die Analyse zwischenspeichern (data/tmp, nicht im Ordner)."""
    if limit <= 0:
        return []
    tmp = config.DATA_DIR / "tmp" / "ref-thumbs" / ref["id"]
    tmp.mkdir(parents=True, exist_ok=True)
    out = []
    for i, l in enumerate(sorted(ref["links"], key=lambda l: -(l["meta"].get("aufrufe") or 0))):
        url = l["meta"].get("vorschau")
        if not url or len(out) >= limit:
            continue
        f = tmp / f"vorschau_{i:02d}.jpg"
        try:
            if not f.exists():
                r = requests.get(url, timeout=10)
                if not r.ok or not r.headers.get("content-type", "").startswith("image/"):
                    continue
                f.write_bytes(r.content)
            out.append(str(f.resolve()))
        except Exception:
            continue
    return out


# ---------------------------------------------------------------- Für Stile / Prompt

def by_ids(ids: list[str]) -> list[dict]:
    out = []
    for i in ids:
        try:
            out.append(load(i))
        except ReferenceError_:
            continue
    return out
