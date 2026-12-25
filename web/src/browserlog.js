// Fehler, die nur im Browser passieren, für die Details im Live-Log melden (cadence/livelog.py).
const seen = new Map();
let sent = 0;

export function report(text) {
  const now = Date.now();
  if (sent >= 200 || now - (seen.get(text) || 0) < 10_000) return; // nie den Server mit Wiederholungen fluten
  seen.set(text, now);
  if (!sent++) text += `\n(${navigator.userAgent})`;
  fetch("/api/log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: text.slice(0, 4800) }) }).catch(() => {});
}

const describe = (e) => (e instanceof Error ? `${e.name}: ${e.message}\n${(e.stack || "").split("\n").slice(0, 6).join("\n")}` : typeof e === "string" ? e : JSON.stringify(e) ?? String(e));
const file = (el) => decodeURIComponent((el.currentSrc || el.src || el.href || "?").replace(location.origin, "").split("?")[0]);
const page = () => location.hash.split("?")[0] || "#/";

export function watchBrowser() {
  const error = console.error;
  console.error = (...args) => {
    error(...args);
    try { report(`${args.map(describe).join(" ")} [${page()}]`); } catch { /* Melden darf nie stören */ }
  };
  window.addEventListener("unhandledrejection", (e) => report(`${describe(e.reason)} [${page()}]`));
  window.addEventListener("error", (e) => {
    if (e.target === window || !e.target?.tagName) report(`${e.error ? describe(e.error) : e.message} [${page()}]`);
    else if (e.target.getAttribute("src") !== "") report(`${e.target.tagName.toLowerCase()} lädt nicht: ${file(e.target)}${e.target.error ? ` (Code ${e.target.error.code}: ${e.target.error.message})` : ""} [${page()}]`);
  }, true);
  // Vorschau hängt: Video wartet länger als 5 s auf Daten
  const timers = new WeakMap();
  const clear = (e) => { clearTimeout(timers.get(e.target)); timers.delete(e.target); };
  const wait = (e) => {
    const v = e.target;
    if (timers.has(v)) return;
    timers.set(v, setTimeout(() => {
      timers.delete(v);
      if (v.isConnected && v.readyState < 3 && (e.type !== "loadstart" || v.networkState === 2)) report(`Video wartet seit 5 s auf Daten: ${file(v)} bei ${v.currentTime.toFixed(1)} s (readyState ${v.readyState}, networkState ${v.networkState}) [${page()}]`);
    }, 5000));
  };
  ["waiting", "seeking", "loadstart"].forEach((n) => document.addEventListener(n, wait, true));
  ["playing", "canplay", "seeked", "emptied", "error"].forEach((n) => document.addEventListener(n, clear, true));
}
