import { useSyncExternalStore } from "react";
import { uploadFile } from "./api.js";

// Videos auf „Neu erstellen“. Sie liegen hier und nicht in der Seite, damit das Hineinladen weiterläuft, wenn man in der App woanders hingeht.
// Fertig übernommene überstehen auch ein Neuladen der Seite (sessionStorage), laufende nicht: Den Zugriff auf die Datei hat nur diese Seite.
const KEY = "newjob:videos";
const baseName = (path) => path.split(/[\\/]/).pop();
const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { return []; } };

let items = load().map((path) => ({ id: path, path, name: baseName(path) }));
let chain = Promise.resolve(); // nacheinander, gleichzeitig würde die Festplatte nur hin- und herspringen
const listeners = new Set();

const set = (next) => {
  items = next;
  try { sessionStorage.setItem(KEY, JSON.stringify(items.filter((i) => i.path).map((i) => i.path))); } catch { /* dann eben nicht merken */ }
  listeners.forEach((fn) => fn());
};
const patch = (id, data) => set(items.map((i) => (i.id === id ? { ...i, ...data } : i)));
export const isPending = (i) => !i.path && !i.error;

export const useUploads = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => items);

export function addFiles(files) {
  const known = new Set(items.map((i) => i.key));
  const fresh = [...files].map((file) => ({ id: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`, key: `${file.name}|${file.size}`, file, name: file.name, stop: new AbortController() }))
    .filter((i) => !known.has(i.key) && known.add(i.key));
  set([...items, ...fresh]);
  for (const i of fresh) {
    chain = chain.then(async () => {
      if (i.stop.signal.aborted) return;
      const since = Date.now();
      patch(i.id, { progress: 0 });
      try {
        const { path } = await uploadFile(i.file, (progress) => {
          const sec = (Date.now() - since) / 1000;
          patch(i.id, { progress, rest: sec > 2 && progress > 0.01 ? (sec / progress) * (1 - progress) : null });
        }, i.stop.signal);
        patch(i.id, { path, progress: null });
      } catch (e) { patch(i.id, { error: e.message, progress: null }); }
    });
  }
}
export const addPath = (path) => { if (!items.some((i) => i.path === path)) set([...items, { id: path, path, name: baseName(path) }]); };
export const remove = (ids) => { items.filter((i) => ids.includes(i.id)).forEach((i) => isPending(i) && i.stop?.abort()); set(items.filter((i) => !ids.includes(i.id))); };

/** Gesamtstand für die Seitenleiste, nach Dateigröße gewichtet. */
export function summary(list) {
  const open = list.filter(isPending), files = list.filter((i) => i.file && !i.error);
  const all = files.reduce((n, i) => n + i.file.size, 0);
  return { open: open.length, ready: list.filter((i) => i.path).length, share: all ? files.reduce((n, i) => n + i.file.size * (i.path ? 1 : i.progress || 0), 0) / all : 0 };
}

window.addEventListener("beforeunload", (e) => { if (items.some(isPending)) e.preventDefault(); }); // Neuladen oder Schließen bricht das Hineinladen ab
