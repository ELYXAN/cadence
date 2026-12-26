"""Umschaltbare KI-Anbindung: Claude Code (Claude-Abo) oder Codex (ChatGPT-Abo). Bezahlte APIs nutzt Cadence dafür nicht.

Welches Abo gilt, steht unter Einstellungen → KI (`provider()`); "abo" als Backend meint genau das.

Beide Backends bekommen einen Prompt plus JSON-Schema und liefern ein geparstes dict zurück.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from functools import wraps
from pathlib import Path

from . import abbruch, accounts, config


class LLMError(RuntimeError):
    pass


def _logged(name: str):
    """Jede KI-Abfrage im Live-Log mit Dauer zeigen."""
    def deco(fn):
        @wraps(fn)
        def run(prompt, *args, **kw):
            abbruch.pruefen()
            t = time.monotonic()
            print(f"KI: {name} arbeitet … ({len(prompt)} Zeichen{', mit Bildern' if kw.get('images') or kw.get('tools') else ''})")
            try:
                out = fn(prompt, *args, **kw)
            except abbruch.Abgebrochen:
                print(f"KI: {name} abgebrochen nach {time.monotonic() - t:.0f} s")
                raise
            except Exception as e:
                print(f"Fehler: {name} nach {time.monotonic() - t:.0f} s: {str(e)[:500]}")
                raise
            print(f"KI: {name} fertig nach {time.monotonic() - t:.0f} s")
            return out
        return run
    return deco


def _extract_json(text: str) -> dict:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fence:
        text = fence.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise LLMError(f"Keine JSON-Antwort erhalten: {text[:300]}")
    return json.loads(text[start:end + 1])


@_logged("Claude")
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
    proc = abbruch.run(cmd, input=prompt, capture_output=True, text=True,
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
            raise LLMError("Claude Code ist nicht angemeldet. Bitte unter „Einstellungen → KI“ anmelden "
                           "und danach erneut versuchen.")
        raise LLMError(f"Claude Code meldet Fehler: {msg}")
    if isinstance(envelope.get("structured_output"), dict):
        return envelope["structured_output"]
    return _extract_json(str(envelope.get("result", "")))


# ---------------------------------------------------------------- Codex (ChatGPT-Abo)

def _strict(schema: dict) -> dict:
    """OpenAI verlangt jedes Feld als Pflichtfeld; freiwillige dürfen dafür null sein (`_drop_null` nimmt sie wieder heraus)."""
    s = dict(schema)
    if "properties" in s:
        need = set(s.get("required", []))
        props = {}
        for k, v in s["properties"].items():
            v = _strict(v)
            if k not in need:
                v = {"anyOf": [v, {"type": "null"}]}
            props[k] = v
        s.update(properties=props, required=list(props), additionalProperties=False)
    if isinstance(s.get("items"), dict):
        s["items"] = _strict(s["items"])
    return s


def _drop_null(value):
    if isinstance(value, dict):
        return {k: _drop_null(v) for k, v in value.items() if v is not None}
    return [_drop_null(v) for v in value] if isinstance(value, list) else value


def _codex_env() -> dict:
    """Ohne API-Schlüssel aus der Umgebung: Es soll das Abo genutzt werden, nicht die bezahlte API."""
    return {k: v for k, v in os.environ.items() if k not in ("OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN")}


def _codex_error(stdout: str, stderr: str) -> str:
    msg = ""
    for line in stdout.splitlines():
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(e, dict) and e.get("type") in ("error", "turn.failed"):
            err = e.get("error")
            msg = str((err.get("message") if isinstance(err, dict) else err) or e.get("message") or msg)
    msg = msg or "\n".join(x for x in stderr.splitlines() if not x.startswith("WARNING"))
    low = msg.lower()
    if "not logged in" in low or "401" in low or "log in again" in low or "refresh token" in low:
        return "ChatGPT ist nicht angemeldet. Bitte unter „Einstellungen → KI“ anmelden und danach erneut versuchen."
    if "usage limit" in low or "rate limit" in low or "429" in low:
        return f"Das Limit deines ChatGPT-Abos ist gerade erreicht. Bitte später noch einmal versuchen. ({msg[:200]})"
    return f"ChatGPT (Codex) meldet Fehler: {msg[-600:].strip() or 'keine Angabe'}"


@_logged("ChatGPT")
def ask_codex(prompt: str, schema: dict, model: str | None = None, timeout: int = 900, images: list | None = None) -> dict:
    """Codex ohne Oberfläche, angemeldet mit dem ChatGPT-Abo. Reine Textaufgabe in einem leeren Ordner ohne Shell und Websuche."""
    with tempfile.TemporaryDirectory(prefix="cadence-ki-", ignore_cleanup_errors=True) as tmp:
        d, work = Path(tmp), Path(tmp) / "leer"
        work.mkdir()
        (d / "schema.json").write_text(json.dumps(_strict(schema)), encoding="utf-8")
        cmd = [config.codex_bin(), "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
               "--sandbox", "read-only", "--web-search", "disabled", "--no-subagents", "--cd", str(work),
               "--output-schema", str(d / "schema.json"), "--output-last-message", str(d / "antwort.json")]
        for feature in ("shell_tool", "apps", "plugins", "image_generation"):
            cmd += ["--disable", feature]
        if model := model or os.environ.get("CF_CODEX_MODEL"):
            cmd += ["--model", model]
        if images:
            for i, f in enumerate(images):   # eigene Namen: Codex trennt an Kommas
                shutil.copyfile(f, d / f"bild{i}{Path(f).suffix.lower()}")
                cmd.append(f"--image={d / f'bild{i}{Path(f).suffix.lower()}'}")
            prompt = ("Die Bilder hängen schon an dieser Nachricht, du brauchst kein Werkzeug zum Lesen. Reihenfolge:\n"
                      + "\n".join(f"{i + 1}. {f}" for i, f in enumerate(images)) + "\n\n" + prompt)
        try:
            proc = abbruch.run([*cmd, "-"], input=prompt, capture_output=True, text=True, encoding="utf-8", errors="replace",
                               timeout=timeout, cwd=work, env=_codex_env())
        except subprocess.TimeoutExpired:
            raise LLMError("ChatGPT hat zu lange nicht geantwortet. Bitte noch einmal versuchen.")
        answer = d / "antwort.json"
        text = answer.read_text(encoding="utf-8") if answer.exists() else ""
    if proc.returncode or not text.strip():
        raise LLMError(_codex_error(proc.stdout, proc.stderr))
    return _drop_null(_extract_json(text))


# ---------------------------------------------------------------- Auswahl

BACKENDS = {"claude": ask_claude_code, "codex": ask_codex}
NAMES = {"claude": "Claude", "codex": "ChatGPT"}


def installed(name: str) -> bool:
    try:
        return bool(config.claude_bin() if name == "claude" else config.codex_bin())
    except FileNotFoundError:
        return False


def provider() -> str:
    """Das Abo für alle KI-Aufgaben: laut Einstellung, sonst was installiert ist."""
    chosen = accounts.load_settings()["ki"]["anbieter"]
    if chosen in ("claude", "codex"):
        return chosen
    return "codex" if installed("codex") and not installed("claude") else "claude"


def resolve(backend: str) -> str:
    """Alle Jobs folgen der Einstellung, auch ältere, in denen noch "claude" oder "openai" steht."""
    return provider()


def ask(backend: str, prompt: str, schema: dict, model: str | None = None) -> dict:
    fn = BACKENDS.get(resolve(backend))
    if not fn:
        raise LLMError(f"Unbekanntes Backend '{backend}'. Möglich: {', '.join(BACKENDS)}")
    try:
        return fn(prompt, schema, model=model)
    except FileNotFoundError as e:
        raise LLMError(str(e))


def ask_images(prompt: str, schema: dict, images: list, folder: str | Path, timeout: int = 900) -> dict:
    """Frage zu Bildern an das eingestellte Abo. `folder`: Ordner, in dem Claude lesen darf (Codex bekommt die Bilder angehängt)."""
    try:
        if provider() == "codex":
            return ask_codex(prompt, schema, images=images, timeout=timeout)
        return ask_claude_code(prompt, schema, tools="Read", add_dir=str(folder), timeout=timeout)
    except FileNotFoundError as e:
        raise LLMError(str(e))


# ---------------------------------------------------------------- Einrichten

def status() -> list[dict]:
    out = []
    for name, args in (("claude", ["auth", "status"]), ("codex", ["login", "status"])):
        ok, there = False, installed(name)
        if there:
            exe = config.claude_bin() if name == "claude" else config.codex_bin()
            try:
                p = subprocess.run([exe, *args], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=20,
                                   stdin=subprocess.DEVNULL, env=_codex_env() if name == "codex" else None)
                ok = p.returncode == 0 and (name == "codex" or '"loggedIn": true' in p.stdout)
                if name == "codex" and "api key" in (p.stdout + p.stderr).lower():
                    ok = False   # mit API-Schlüssel angemeldet: würde pro Abfrage kosten statt übers Abo zu laufen
            except (OSError, subprocess.TimeoutExpired):
                pass
        out.append({"id": name, "name": NAMES[name], "installed": there, "logged_in": ok})
    return out


# OpenAIs Installer fragt [RuntimeInformation]::OSArchitecture ab. In Windows PowerShell 5.1 fehlt die Eigenschaft je nach geladenen Modulen,
# dann bricht er ab. Deshalb die Architektur vorher selbst bestimmen und einsetzen. Ändert OpenAI die Stelle, läuft das Skript unverändert.
CODEX_WIN = ("$env:CODEX_NON_INTERACTIVE = '1'; "
             "$cadArch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'Arm64' } else { 'X64' }; "
             "$cadSrc = [string](irm https://chatgpt.com/codex/install.ps1); "
             # Letzter Schritt sind Verknüpfungen; sperrt Windows sie, ist Codex trotzdem vollständig da (config._codex_releases)
             "$cadHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { \"$env:USERPROFILE\\.codex\" }; "
             "function cadCodex { $v = \"$env:LOCALAPPDATA\\Programs\\OpenAI\\Codex\\bin\\codex.exe\"; "
             "if (Test-Path -LiteralPath $v -ErrorAction SilentlyContinue) { $v } else { "
             "Get-ChildItem \"$cadHome\\packages\\standalone\\releases\\[0-9]*\\bin\\codex.exe\" -ErrorAction SilentlyContinue | "
             "Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName } }; "
             "try { iex $cadSrc.Replace('[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture', \"'$cadArch'\") } "
             "catch { if (-not (cadCodex)) { throw }; Write-Host 'Codex ist geladen, Cadence nutzt es direkt (ohne Verknuepfung).' }; "
             "Set-StrictMode -Off; $ErrorActionPreference = 'Continue'")

SETUP = {  # offizielle Installer; danach Anmeldung im Browser
    "claude": {"win": "irm https://claude.ai/install.ps1 | iex", "sh": "curl -fsSL https://claude.ai/install.sh | bash", "login": "auth login"},
    "codex": {"win": CODEX_WIN,
              "sh": "curl -fsSL https://chatgpt.com/codex/install.sh | sh", "login": "login"},
}


def setup(name: str) -> dict:
    """Unter Windows ein Fenster öffnen, das installiert (falls nötig) und anmeldet. Sonst: Befehl zum Selbstausführen."""
    s, there = SETUP[name], installed(name)
    if os.name != "nt":
        cmd = f"{name} {s['login']}"
        return {"command": cmd if there else f"{s['sh']} && {cmd}"}
    import base64

    def q(text: str) -> str:
        return "'" + text.replace("'", "''") + "'"

    if there:
        find = f"$c = {q(config.claude_bin() if name == 'claude' else config.codex_bin())}; "
    else:
        path = "$env:USERPROFILE\\.local\\bin\\claude.exe" if name == "claude" else "$(cadCodex)"
        find = f"Write-Host '{NAMES[name]} wird installiert ...'; {s['win']}; $c = \"{path}\"; "
    script = (find + f"Write-Host 'Jetzt im Browser mit deinem {NAMES[name]}-Konto anmelden ...'; & $c {s['login']}; "
              "Write-Host ''; Write-Host 'Fertig. Dieses Fenster kannst du schliessen, weiter geht es in Cadence.'")
    subprocess.Popen(["powershell.exe", "-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
                      base64.b64encode(script.encode("utf-16-le")).decode()], creationflags=subprocess.CREATE_NEW_CONSOLE, env=_codex_env())
    return {"command": None}
