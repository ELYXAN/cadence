"""Text für die Sprachausgabe aufbereiten: Zahlen ausschreiben, Abkürzungen auflösen, Aussprache-Wörterbuch.

Lokale Stimmen (Chatterbox) lesen Ziffern, Abkürzungen und englische Begriffe oft falsch
(„Xbox 360“ → „Xbox 36“, „Grind“ → „Grint“). ElevenLabs normalisiert Zahlen selbst; das
Wörterbuch hilft aber beiden.
"""
from __future__ import annotations

import re

from num2words import num2words

# Vorbelegtes Aussprache-Wörterbuch (Gaming/Creator-Begriffe). In der Oberfläche erweiterbar.
DEFAULT_LEXICON = [
    ("Trophy Hunting", "Trofi Hanting"), ("Trophy Hunter", "Trofi Hanter"), ("Trophy", "Trofi"),
    ("Trophies", "Trofis"), ("Grind", "Greind"), ("grinden", "greinden"), ("Gamerscore", "Gehmer-Skor"),
    ("Gamer", "Gehmer"), ("Gameplay", "Gehm-Plei"), ("Xbox", "Ex-Box"), ("PlayStation", "Plei-Stehschen"),
    ("Achievement", "Atschiewment"), ("Achievements", "Atschiewments"), ("Update", "Ap-deit"),
    ("Stream", "Striem"), ("Streamer", "Striemer"), ("Let's Play", "Lets Plei"), ("PSN", "P S N"), ("PS3", "P S 3"), ("PS4", "P S 4"), ("PS5", "P S 5"),
    ("Hardcore", "Hardkor"), ("Speedrun", "Spied-Ran"), ("Content", "Kontent"), ("Creator", "Kri-ehter"),
]

ABBREVIATIONS = {
    r"z\.\s?B\.": "zum Beispiel", r"u\.\s?a\.": "unter anderem", r"d\.\s?h\.": "das heißt",
    r"usw\.": "und so weiter", r"bzw\.": "beziehungsweise", r"ca\.": "circa", r"evtl\.": "eventuell",
    r"inkl\.": "inklusive", r"vs\.": "gegen", r"Nr\.": "Nummer", r"min\.": "Minuten", r"Std\.": "Stunden",
}

# Nach diesen Wörtern steht die Ordnungszahl im Dativ/Akkusativ → Endung „-ten“
_N_CASE = {"zum", "am", "im", "beim", "vom", "den", "dem", "des", "seit", "ab", "bis"}
_ORD_NOUNS = r"(?:Mal|Platz|Platin|Trophäe|Folge|Teil|Level|Stufe|Runde|Arena|Tag|Woche|Monat|Stunde|Versuch|Run|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)"


def _ordinal(n: int, prev: str) -> str:
    word = num2words(n, lang="de", to="ordinal")  # z. B. „zwanzigste“
    return word + "n" if prev.lower() in _N_CASE else word


def _card(n: int) -> str:
    w = num2words(n, lang="de")
    return "ein" if w == "eins" else w  # „ein bis zwei“, nicht „eins bis zwei“


def numbers_to_words(text: str) -> str:
    # Bereiche und Prozente: „1-2%“ → „ein bis zwei Prozent“
    text = re.sub(r"(\d+)\s?[-–]\s?(\d+)\s?%", lambda m: f"{_card(int(m.group(1)))} bis {num2words(int(m.group(2)), lang='de')} Prozent", text)
    text = re.sub(r"(\d+(?:,\d+)?)\s?%", lambda m: f"{m.group(1)} Prozent", text)
    text = re.sub(r"(\d+)\s?[-–]\s?(\d+)", lambda m: f"{_card(int(m.group(1)))} bis {m.group(2)}", text)

    # Ordnungszahlen: „zum 20. Mal“, „am 31. Mai“, „meine 1071. Platin“
    def ord_repl(m: re.Match) -> str:
        return f"{m.group(1)}{_ordinal(int(m.group(2).replace('.', '')), m.group(1).strip())} "
    text = re.sub(rf"(\b\w+\s)(\d{{1,5}})\.\s(?={_ORD_NOUNS}\b|[a-zäöü])", ord_repl, text)

    # Jahreszahlen
    text = re.sub(r"\b(1[89]\d\d|20\d\d)\b", lambda m: num2words(int(m.group(1)), lang="de", to="year"), text)
    # Dezimalzahlen „1,5“
    text = re.sub(r"\b(\d+),(\d+)\b", lambda m: num2words(float(f"{m.group(1)}.{m.group(2)}"), lang="de"), text)
    # Tausenderpunkte „20.000“
    text = re.sub(r"\b(\d{1,3}(?:\.\d{3})+)\b", lambda m: m.group(1).replace(".", ""), text)
    # Übrige Ganzzahlen
    text = re.sub(r"\b\d+\b", lambda m: num2words(int(m.group(0)), lang="de"), text)
    # Einheiten/Zeichen
    return text.replace("€", " Euro").replace("&", " und ").replace("+", " plus ")


def apply_lexicon(text: str, lexicon: list[tuple[str, str]]) -> str:
    # Längste Einträge zuerst, damit „Trophy Hunting“ vor „Trophy“ greift
    for word, spoken in sorted(lexicon, key=lambda e: -len(e[0])):
        if word.strip():
            text = re.sub(rf"(?<![\wäöüß]){re.escape(word.strip())}(?![\wäöüß])", spoken.strip(), text, flags=re.IGNORECASE)
    return text


def parse_lexicon(raw) -> list[tuple[str, str]]:
    """Aus den Einstellungen: Liste von [wort, aussprache] oder Text „Wort = Aussprache“ je Zeile."""
    if not raw:
        return []
    if isinstance(raw, str):
        out = []
        for line in raw.splitlines():
            if "=" in line:
                w, s = line.split("=", 1)
                if w.strip() and s.strip():
                    out.append((w.strip(), s.strip()))
        return out
    return [(str(w), str(s)) for w, s in raw if str(w).strip()]


def normalize(text: str, lexicon: list[tuple[str, str]] | None = None, numbers: bool = True) -> str:
    for pat, rep in ABBREVIATIONS.items():
        text = re.sub(rf"(?<!\w){pat}", rep, text)
    if lexicon:
        text = apply_lexicon(text, lexicon)
    if numbers:
        text = numbers_to_words(text)
    text = re.sub(r"[\"„“”«»]", "", text)          # Anführungszeichen stören die Betonung
    text = re.sub(r"\s*[–—]\s*", ", ", text)        # Gedankenstriche → kurze Pause
    text = re.sub(r"\.{3}|…", ".", text)
    return re.sub(r"\s+", " ", text).strip()


def split_sentences(text: str, max_len: int = 180) -> list[str]:
    """Kurze, gut sprechbare Stücke: Satzgrenzen, lange Sätze an Kommas."""
    out = []
    for s in re.split(r"(?<=[.!?])\s+", text.strip()):
        s = s.strip()
        while len(s) > max_len:
            cut = s.rfind(",", 0, max_len)
            cut = cut if cut > 50 else s.rfind(" ", 0, max_len)
            out.append(s[: cut + 1].strip().rstrip(",") + ".")
            s = s[cut + 1:].strip()
        if s:
            out.append(s)
    return out


def compare_text(text: str) -> str:
    """Vergleichsform für die Selbstkontrolle (Ziffern und Wörter gleich behandeln)."""
    t = numbers_to_words(text).lower().replace("ß", "ss")
    t = re.sub(r"[^\wäöü ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()
