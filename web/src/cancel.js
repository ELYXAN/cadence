import { api } from "./api.js";
import { ask } from "./ask.js";
import { isRunning } from "./components/Status.jsx";
import { toast } from "./toast.js";

/** Videos abbrechen, mit Rückfrage. `jobs`: nur diese (was davon gerade läuft oder wartet), `alle`: wirklich alles. → true, wenn abgebrochen */
export async function cancelJobs(jobs, { alle = false } = {}) {
  const list = jobs.filter((j) => isRunning(j.status)), one = list.length === 1;
  if (!list.length) return false;
  const works = list.some((j) => j.status !== "wartet");
  const ok = await ask({
    title: one ? "Dieses Video abbrechen?" : `Alle ${list.length} Videos abbrechen?`,
    text: `${works ? "Was gerade läuft, stoppt sofort, auch die Anfrage an die KI. " : ""}Fertige Schritte bleiben erhalten, und du kannst später fortsetzen.`,
    ok: one ? "Abbrechen" : "Alle abbrechen", cancel: "Weiterlaufen lassen", danger: true,
  });
  if (!ok) return false;
  try {
    await api.cancelJobs(alle ? null : list.map((j) => j.id));
    toast(one ? "Abgebrochen" : `${list.length} Videos abgebrochen`);
    return true;
  } catch (e) { toast(e.message, "bad"); return false; }
}
