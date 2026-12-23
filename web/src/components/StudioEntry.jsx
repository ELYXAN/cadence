import { useEffect, useState } from "react";
import { Clapperboard, Loader2, Plus } from "lucide-react";
import { api } from "../api.js";
import { go } from "../router.js";
import { isRunning } from "./Status.jsx";

// Einstieg „Clip-Studio“ aus der Seitenleiste (#/studio): springt zum zuletzt geöffneten Clip,
// sonst zum ersten offenen Clip des neuesten Jobs. #/studio?naechster=1 nimmt immer den nächsten offenen Clip.

const KEY = "cadence.lastClip";
export const rememberClip = (jobId, clipId) => {
  try { localStorage.setItem(KEY, JSON.stringify({ job: jobId, clip: clipId })); } catch { /* privat-Modus */ }
};
const lastClip = () => {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
};
const isOpen = (c) => c.status === "gerendert" || c.status === "vorgeschlagen";

/** Erster offener Clip über alle Jobs (neueste zuerst) → {job, clip} oder null. */
export async function nextOpenClip(jobs) {
  for (const j of jobs.filter((x) => !isRunning(x.status) && (x.open_count || 0) > 0)) {
    try {
      const full = await api.job(j.id);
      const c = (full.clips || []).find(isOpen);
      if (c) return { job: j.id, clip: c.id };
    } catch { /* Job weg – nächster */ }
  }
  return null;
}

export default function StudioEntry({ jobs, query }) {
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      const last = lastClip();
      let target = !query?.naechster && last && jobs.some((j) => j.id === last.job) ? last : null;
      if (!target) target = await nextOpenClip(jobs);
      if (!target && jobs[0]) {
        const full = await api.job(jobs[0].id).catch(() => null);
        if (full?.clips?.length) target = { job: jobs[0].id, clip: full.clips[0].id };
      }
      if (!alive) return;
      if (target) window.location.replace(`#/job/${encodeURIComponent(target.job)}/clip/${target.clip}`);
      else setEmpty(true);
    })();
    return () => { alive = false; };
  }, [jobs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!empty) return <div className="page"><div className="sb-loading"><Loader2 size={18} className="spin" />Öffne das Clip-Studio …</div></div>;
  return (
    <div className="page narrow">
      <div className="empty">
        <Clapperboard size={28} />
        <div><strong>Noch keine Clips im Studio.</strong></div>
        <div className="muted small">Importiere ein langes Video – sobald die KI Clips vorgeschlagen hat, bearbeitest du sie hier.</div>
        <button className="btn primary" onClick={() => go("/neu")}><Plus size={16} />Neu erstellen</button>
      </div>
    </div>
  );
}
