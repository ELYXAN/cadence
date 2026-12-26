import { useState } from "react";
import { ChevronRight, Clapperboard, Film, Plus, RotateCcw, Search, Smartphone, Trash2, X } from "lucide-react";
import { api } from "../api.js";
import { ask } from "../ask.js";
import { cancelJobs } from "../cancel.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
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
  { id: "frei", label: "Freigegeben", match: (j) => (j.approved_count || 0) > 0 },
  { id: "stopp", label: "Unterbrochen", match: (j) => j.status === "unterbrochen" },
];

const when = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86400000);
  return days < 1 ? `heute ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : days < 2 ? "gestern" : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
};

export default function Videos({ jobs, query, onChange }) {
  const [tab, setTab] = useState(LONGFORM && query?.tab === "long" ? "long" : "shorts");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("alle");
  const switchTab = (t) => { setTab(t); window.history.replaceState(null, "", `#/videos?tab=${t}`); };

  const needle = q.trim().toLowerCase();
  const tabs = SHORT_FILTERS.filter((x) => { const n = jobs.filter(x.match).length; return x.id === "alle" || (n > 0 && n < jobs.length); }); // nur Filter, die etwas ändern
  const f = tabs.find((x) => x.id === filter) || SHORT_FILTERS[0];
  const shown = jobs.filter((j) => f.match(j) && (!needle || j.name.toLowerCase().includes(needle)));

  // Mehrere auf einmal; eins nach dem anderen, damit die Reihenfolge der Warteschlange stimmt
  const each = async (list, fn, done) => {
    try { for (const j of list) await fn(j.id); toast(done); } catch (e) { toast(e.message, "bad"); }
    onChange?.();
  };
  const running = jobs.filter((j) => isRunning(j.status)), stopped = f.id === "stopp" ? [...shown].reverse() : [], empty = stopped.filter((j) => !j.clip_count);
  const removeEmpty = async () => {
    if (await ask({ title: empty.length === 1 ? "Dieses Video aus der Liste entfernen?" : `${empty.length} Videos aus der Liste entfernen?`, text: "Entfernt werden nur unterbrochene Videos, zu denen es noch keine Clips gibt. Die Originalvideos bleiben erhalten.", ok: "Entfernen", danger: true })) each(empty, api.deleteJob, "Entfernt");
  };

  return (
    <div className="page">
      <header className="page-head row-between videos-head">
        <div>
          <h1>Videos</h1>
        </div>
        <button className="btn primary" onClick={() => go(`/neu?art=${tab === "long" ? "long" : "shorts"}`)}><Plus size={16} />{tab === "long" ? "Neues Long-Form-Video" : "Neue Shorts"}</button>
      </header>

      {(LONGFORM || jobs.length > 5) && <div className="toolbar">
        {LONGFORM && <div className="segmented">
          <button className={tab === "shorts" ? "active" : ""} onClick={() => switchTab("shorts")}><Smartphone size={14} />Shorts <span className="count">{jobs.length}</span></button>
          <button className={tab === "long" ? "active" : ""} onClick={() => switchTab("long")}><Film size={14} />Long-Form</button>
        </div>}
        <div className="search-box"><Search size={14} /><input placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>}

      {LONGFORM && tab === "long" ? <ProjectList query={q} /> : (
        <>
          <div className="videos-bar">{tabs.length > 1 && <div className="segmented videos-filter">
            {tabs.map((x) => (
              <button key={x.id} className={f.id === x.id ? "active" : ""} onClick={() => setFilter(x.id)}>
                {x.label} <span className="count">{jobs.filter(x.match).length}</span>
              </button>
            ))}
          </div>}
          {f.id === "laeuft" && running.length > 1 && <button className="btn sm push" onClick={async () => { if (await cancelJobs(running, { alle: true })) onChange?.(); }}><X size={14} />Alle abbrechen</button>}
          {stopped.length > 0 && <div className="push">
            {empty.length > 0 && <button className="btn sm" onClick={removeEmpty}><Trash2 size={14} />{empty.length === stopped.length ? "Entfernen" : `${empty.length} ohne Clips entfernen`}</button>}
            <button className="btn sm" onClick={() => each(stopped, api.restart, "Geht weiter")}><RotateCcw size={14} />{stopped.length === 1 ? "Fortsetzen" : "Alle fortsetzen"}</button>
          </div>}</div>
          {jobs.length === 0 ? (
            <div className="empty"><Clapperboard size={26} /><div>Noch keine Videos.</div>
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
                      <span className="muted small">{when(j.created)}{j.duration ? ` · ${Math.round(j.duration / 60)} min` : ""}</span>
                      {isRunning(j.status) && <><span className="muted small ellipsis">{j.stage}</span><Progress value={j.progress} slim /></>}
                    </span>
                    <span className="video-row-end">
                      {isRunning(j.status) || ["fehler", "unterbrochen"].includes(j.status) ? <JobBadge status={j.status} /> : <>
                        {j.approved_count > 0 && <span className="ok-text small">{j.approved_count} freigegeben</span>}
                        {j.auswahl && open > 0 ? <span className="accent-text small">Stellen auswählen</span> : <span className="small">{open > 0 ? `${open} offen` : j.clip_count ? "" : <span className="muted">Keine Clips</span>}</span>}
                      </>}
                      <ChevronRight size={16} className="muted" />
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
