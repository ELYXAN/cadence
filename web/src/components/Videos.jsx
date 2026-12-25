import { useState } from "react";
import { Clapperboard, Film, PanelsTopLeft, Plus, Search, Smartphone } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import { go } from "../router.js";
import { LONGFORM } from "../umfang.js";
import { ProjectList } from "./Projects.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { JobBadge, Progress, isRunning } from "./Status.jsx";

// „Videos“: alles, woran produziert wird – Shorts-Jobs und Long-Form-Projekte unter einer Kategorie.
// Ersetzt die Job-Liste der Seitenleiste und die frühere Seite „Long-Form“.

const SHORT_FILTERS = [
  { id: "alle", label: "Alle", match: () => true },
  { id: "pruefen", label: "Zu prüfen", match: (j) => !isRunning(j.status) && (j.open_count || 0) > 0 },
  { id: "laeuft", label: "In Arbeit", match: (j) => isRunning(j.status) },
  { id: "frei", label: "Mit freigegebenen Clips", match: (j) => (j.approved_count || 0) > 0 },
];

const when = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86400000);
  return days < 1 ? `heute ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : days < 2 ? "gestern" : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
};

async function openStudio(jobId) {
  try {
    const job = await api.job(jobId);
    const c = (job.clips || []).find((x) => x.status === "gerendert" || x.status === "vorgeschlagen") || job.clips?.[0];
    if (c) go(`/job/${encodeURIComponent(jobId)}/clip/${c.id}`);
  } catch (e) {
    toast(e.message, "bad");
  }
}

export default function Videos({ jobs, query }) {
  const [tab, setTab] = useState(LONGFORM && query?.tab === "long" ? "long" : "shorts");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("alle");
  const switchTab = (t) => { setTab(t); window.history.replaceState(null, "", `#/videos?tab=${t}`); };

  const needle = q.trim().toLowerCase();
  const f = SHORT_FILTERS.find((x) => x.id === filter);
  const shown = jobs.filter((j) => f.match(j) && (!needle || j.name.toLowerCase().includes(needle)));

  return (
    <div className="page">
      <header className="page-head row-between videos-head">
        <div>
          <h1>Videos</h1>
          <p className="muted">{LONGFORM ? "Alles in Produktion: Shorts aus langen Videos und Long-Form-Videos." : "Deine importierten Videos und die Shorts daraus."} Öffnen, bearbeiten, freigeben – geplant wird unter „Planung“.</p>
        </div>
        <button className="btn primary" onClick={() => go(`/neu?art=${tab === "long" ? "long" : "shorts"}`)}><Plus size={16} />{tab === "long" ? "Neues Long-Form-Video" : "Neue Shorts"}</button>
      </header>

      <div className="toolbar">
        {LONGFORM && <div className="segmented">
          <button className={tab === "shorts" ? "active" : ""} onClick={() => switchTab("shorts")}><Smartphone size={14} />Shorts <span className="count">{jobs.length}</span></button>
          <button className={tab === "long" ? "active" : ""} onClick={() => switchTab("long")}><Film size={14} />Long-Form</button>
        </div>}
        <div className="search-box"><Search size={14} /><input placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      {LONGFORM && tab === "long" ? <ProjectList query={q} /> : (
        <>
          <div className="segmented videos-filter">
            {SHORT_FILTERS.map((x) => (
              <button key={x.id} className={filter === x.id ? "active" : ""} onClick={() => setFilter(x.id)}>
                {x.label} <span className="count">{jobs.filter(x.match).length}</span>
              </button>
            ))}
          </div>
          {jobs.length === 0 ? (
            <div className="empty"><Clapperboard size={26} /><div>Noch keine Shorts-Jobs.</div>
              <button className="btn primary" onClick={() => go("/neu")}><Plus size={16} />Erstes Video importieren</button></div>
          ) : shown.length === 0 ? <div className="empty-small">Nichts in dieser Ansicht.</div> : (
            <div className="video-rows">
              {shown.map((j) => {
                const open = isRunning(j.status) ? 0 : j.open_count || 0;
                return (
                  <a key={j.id} className="video-row card" href={`#/job/${encodeURIComponent(j.id)}`}>
                    <span className="video-row-thumb"><img src={thumbUrl(j.id)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /></span>
                    <span className="video-row-text">
                      <strong className="ellipsis" title={j.name}>{j.name}</strong>
                      <span className="muted small">{when(j.created)}{j.duration ? ` · ${Math.round(j.duration / 60)} min Material` : ""}</span>
                      {isRunning(j.status) && <><span className="muted small ellipsis">{j.stage}</span><Progress value={j.progress} slim /></>}
                    </span>
                    <span className="video-row-stats">
                      <span><strong>{j.clip_count || 0}</strong> Clips</span>
                      <span className={j.approved_count ? "ok-text" : "muted"}><strong>{j.approved_count || 0}</strong> frei</span>
                      {open > 0 && <span className="warn-text"><strong>{open}</strong> offen</span>}
                    </span>
                    <span className="video-row-end">
                      <JobBadge status={j.status} />
                      {j.clip_count > 0 && (
                        <button className="btn sm" title="Clips dieses Videos im Clip-Studio bearbeiten" onClick={(e) => { e.preventDefault(); e.stopPropagation(); openStudio(j.id); }}>
                          <PanelsTopLeft size={14} />Studio
                        </button>
                      )}
                    </span>
                  </a>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
