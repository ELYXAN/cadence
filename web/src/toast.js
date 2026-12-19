// Mini-Toast-System: toast("Gespeichert") von überall aufrufen, <Toaster/> zeigt es an.
const listeners = new Set();
let nextId = 1;

export function toast(message, tone = "ok") {
  const t = { id: nextId++, message, tone };
  listeners.forEach((fn) => fn(t));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
