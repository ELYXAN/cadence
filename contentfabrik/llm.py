"""Umschaltbare KI-Anbindung: Claude Code (Abo) oder OpenAI API.

Beide Backends bekommen einen Prompt plus JSON-Schema und liefern ein geparstes dict zurück.
"""
from __future__ import annotations

import json
import os
import re
import subprocess

from . import config


class LLMError(RuntimeError):
    pass


def _extract_json(text: str) -> dict:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fence:
        text = fence.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise LLMError(f"Keine JSON-Antwort erhalten: {text[:300]}")
    return json.loads(text[start:end + 1])


def ask_claude_code(prompt: str, schema: dict, model: str | None = None, timeout: int = 900,
                    tools: str = "", add_dir: str | None = None) -> dict:
    """Ruft Claude Code ohne Oberfläche auf. Nutzt den Login (Abo) von `claude`.

    tools: Standard keine Werkzeuge (reine Textaufgabe). "Read" erlaubt z. B. das Lesen von Bildern;
    add_dir begrenzt das auf einen Ordner (dort läuft der Aufruf dann auch).
    """
    model = model or os.environ.get("CF_CLAUDE_MODEL", "opus")
    cmd = [
        config.claude_bin(), "-p",
        "--output-format", "json",
        "--json-schema", json.dumps(schema),
        "--tools", tools,
        "--no-session-persistence",
        "--model", model,
    ]
    if tools:
        cmd += ["--allowedTools", tools]
    if add_dir:
        cmd += ["--add-dir", add_dir]
    proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True,
                          encoding="utf-8", timeout=timeout, cwd=add_dir or config.PROJECT_ROOT)
    try:
        envelope = json.loads(proc.stdout)
    except json.JSONDecodeError:
        if proc.returncode != 0:
            raise LLMError(f"Claude Code fehlgeschlagen ({proc.returncode}): {(proc.stderr or proc.stdout)[:800]}")
        return _extract_json(proc.stdout)
    if envelope.get("is_error") or proc.returncode != 0:
        msg = str(envelope.get("result") or proc.stderr)[:800]
        if "not logged in" in msg.lower() or "/login" in msg:
            raise LLMError("Claude Code ist nicht angemeldet. Einmalig in einem Terminal `claude` starten, "
                           "`/login` eingeben und mit deinem Claude-Abo anmelden. Danach erneut versuchen.")
        raise LLMError(f"Claude Code meldet Fehler: {msg}")
    if isinstance(envelope.get("structured_output"), dict):
        return envelope["structured_output"]
    return _extract_json(str(envelope.get("result", "")))


def ask_openai(prompt: str, schema: dict, model: str | None = None) -> dict:
    """OpenAI API mit strukturierter Ausgabe. Braucht OPENAI_API_KEY."""
    from openai import OpenAI

    if not os.environ.get("OPENAI_API_KEY"):
        raise LLMError("OPENAI_API_KEY ist nicht gesetzt.")
    model = model or os.environ.get("CF_OPENAI_MODEL", "gpt-5")
    client = OpenAI()
    resp = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        response_format={"type": "json_schema",
                         "json_schema": {"name": "result", "schema": schema, "strict": True}},
    )
    return _extract_json(resp.choices[0].message.content or "")


BACKENDS = {"claude": ask_claude_code, "openai": ask_openai}


def ask(backend: str, prompt: str, schema: dict, model: str | None = None) -> dict:
    try:
        fn = BACKENDS[backend]
    except KeyError:
        raise LLMError(f"Unbekanntes Backend '{backend}'. Möglich: {', '.join(BACKENDS)}")
    return fn(prompt, schema, model=model)
