import { useSyncExternalStore } from "react";
import { api } from "./api.js";
import { toast } from "./toast.js";

// Uploads zu den Plattformen überall in der App verfolgen: Stand in der Seitenleiste, Meldung am Ende, Fehler bis man sie angesehen hat.
const KEY = "cadence.posts.gesehen";
const NAME = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook" };
const BAD = ["fehler", "verpasst"];
const mark = (p) => `${p.id}:${p.status}:${p.updated}`;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

let seen = load(), before = null, state = [], timer = null;
const listeners = new Set();
const saveSeen = () => { try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* dann eben nicht merken */ } };

const DONE = {
  "bei youtube geplant": () => "Bei YouTube hochgeladen und geplant",
  "im tiktok-postfach": () => "Entwurf liegt in deinem TikTok-Postfach",
  veröffentlicht: (p) => `Auf ${NAME[p.platform]} veröffentlicht`,
  fehler: (p) => `Posten auf ${NAME[p.platform]} hat nicht geklappt`,
  verpasst: (p) => `Termin auf ${NAME[p.platform]} verpasst`,
};

async function tick() {
  let posts;
  try { posts = await api.posts(); } catch { posts = null; }   // Server startet gerade neu: später weiter
  if (posts) {
    if (!seen) { seen = posts.filter((p) => BAD.includes(p.status)).map(mark); saveSeen(); }   // Altes beim ersten Mal nicht nachträglich melden
    for (const p of posts) if (before && before[p.id] !== p.status && DONE[p.status]) toast(`${DONE[p.status](p)}: ${p.title || "Short"}`, BAD.includes(p.status) ? "bad" : "ok");
    before = Object.fromEntries(posts.map((p) => [p.id, p.status]));
    const keep = seen.filter((m) => posts.some((p) => mark(p) === m));
    if (keep.length !== seen.length) { seen = keep; saveSeen(); }
    set(posts.filter((p) => ["lädt hoch", "wird verarbeitet"].includes(p.status) || (BAD.includes(p.status) && !seen.includes(mark(p)))));
  }
  timer = setTimeout(tick, state.some((p) => p.status === "lädt hoch") ? 1000 : 3000);
}
const set = (next) => { if (JSON.stringify(next) !== JSON.stringify(state)) { state = next; listeners.forEach((fn) => fn()); } };

export const usePostWatch = () => useSyncExternalStore((fn) => {
  listeners.add(fn);
  if (!timer) { timer = 1; tick(); }
  return () => listeners.delete(fn);
}, () => state);

/** Fehlgeschlagenen Post angesehen: aus der Seitenleiste nehmen. */
export function postSeen(p) {
  if (!BAD.includes(p.status) || !seen || seen.includes(mark(p))) return;
  seen = [...seen, mark(p)];
  saveSeen();
  set(state.filter((x) => x.id !== p.id));
}
