import { useSyncExternalStore } from "react";
import { api } from "./api.js";
import { go } from "./router.js";
import { toast } from "./toast.js";
import { addPath } from "./uploads.js";

// Downloads von YouTube und Twitch. Geladen wird im Server; verfolgt wird hier und nicht in der Seite, damit der Stand überall in der App zu sehen ist
// und es nach dem Laden weitergeht, egal wo man gerade ist. art: "youtube" | "twitch", je Quelle höchstens einer.
const KEY = "cadence:downloads";
const load = (key, empty) => { try { return JSON.parse(sessionStorage.getItem(key)) || empty; } catch { return empty; } };
const save = (key, value) => { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* dann eben nicht merken */ } };

let state = { items: load(KEY, []), offen: null }; // offen: Quelle, deren Seite gerade zu sehen ist
let timer = null, busy = false;
const listeners = new Set();
const set = (next) => { state = { ...state, ...next }; save(KEY, state.items); listeners.forEach((fn) => fn()); };
const artOf = (url) => (/twitch\.tv\//i.test(url) ? "twitch" : "youtube");

export const isLoading = (d) => !!d && !["fertig", "fehler"].includes(d.status);
export const useDownloads = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => state);

export async function startDownload(art, url, quality, rights) {
  const d = await api.ytDownload(url, quality, rights);
  set({ items: [...state.items.filter((i) => i.art !== art), { ...d, art }] });
  watch();
}
export const forget = (art) => { if (state.items.some((i) => i.art === art && !isLoading(i))) set({ items: state.items.filter((i) => i.art !== art) }); };
export const showing = (offen) => { // ein Fehler gilt als gesehen, sobald man seine Seite verlässt
  if (state.offen !== offen) set({ offen, items: state.items.filter((i) => i.art !== state.offen || i.status !== "fehler") });
};
/** Einstellungen von „Neu erstellen“, mit denen die Clip-Suche nach einem Twitch-Import von selbst startet. */
export const keepOptions = (options) => save(`${KEY}:optionen`, options);

/** Zur richtigen Quelle auf „Neu erstellen“. */
export function openSource(art) {
  save("newjob:source", art);
  window.dispatchEvent(new CustomEvent("cadence:quelle", { detail: art }));
  go("/neu");
}

async function finished(d) {
  const name = d.title || "Das Video", options = d.art === "twitch" ? load(`${KEY}:optionen`, null) : null;
  if (!options) { addPath(d.path); return toast(`Heruntergeladen: ${name}`); }
  try {
    const job = await api.createJob({ ...options, video: d.path, analysis_track: "auto", render_track: "auto" });
    forget("twitch");
    if (/^#\/neu\b/.test(window.location.hash)) go(`/job/${encodeURIComponent(job.id)}`);
    return toast(`Clip-Suche gestartet: ${name}`);
  } catch (e) { addPath(d.path); return toast(e.message, "bad"); }
}

async function tick() {
  if (busy) return;
  busy = true;
  for (const d of state.items.filter(isLoading)) {
    let next;
    try { next = await api.ytStatus(d.id); } catch (e) {
      if (!/nicht gefunden/i.test(e.message)) continue; // Server kurz nicht erreichbar: weiter versuchen
      next = { status: "fehler", error: "Cadence wurde neu gestartet, dabei ist der Download abgebrochen. Bitte noch einmal starten." };
    }
    set({ items: state.items.map((i) => (i.id === d.id ? { ...i, ...next } : i)) });
    if (next.status === "fertig") finished({ ...d, ...next });
    if (next.status === "fehler") toast(`Download fehlgeschlagen: ${d.title || next.error}`, "bad");
  }
  busy = false;
  if (!state.items.some(isLoading)) { clearInterval(timer); timer = null; }
}
function watch() { if (!timer) timer = setInterval(tick, 1000); }

if (state.items.some(isLoading)) watch();
// Tab geschlossen und neu geöffnet: laufende Downloads kennt der Server noch
api.downloads().then((list) => {
  const fresh = list.map((d) => ({ ...d, art: artOf(d.url) })).filter((d, n, all) => !state.items.some((i) => i.id === d.id || (i.art === d.art && isLoading(i))) && all.findIndex((x) => x.art === d.art) === n);
  if (!fresh.length) return;
  set({ items: [...state.items.filter((i) => !fresh.some((f) => f.art === i.art)), ...fresh] });
  watch();
}).catch(() => {});
