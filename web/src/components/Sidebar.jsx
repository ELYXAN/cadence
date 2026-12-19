import { CalendarClock, Clapperboard, LayoutDashboard, Link2, Palette, Plus } from "lucide-react";
import { go } from "../router.js";
import Logo from "./Logo.jsx";
import { Progress, isRunning, jobTone } from "./Status.jsx";

export const thumbUrl = (jobId, clipId) =>
  `/api/jobs/${encodeURIComponent(jobId)}/thumb${clipId != null ? `?clip=${clipId}` : ""}`;

const NAV = [
  { view: "home", href: "#/", label: "Übersicht", icon: LayoutDashboard },
  { view: "projects", href: "#/longform", label: "Long-Form", icon: Clapperboard, also: ["project"] },
  { view: "styles", href: "#/stil", label: "Stil", icon: Palette },
  { view: "plan", href: "#/plan", label: "Planung", icon: CalendarClock },
  { view: "accounts", href: "#/konten", label: "Konten", icon: Link2 },
];

export default function Sidebar({ jobs, route }) {
  const activeId = route.view === "job" ? route.id : null;
  return (
    <aside className="sidebar">
      <a className="brand" href="#/">
        <Logo size={32} animated />
        <span>
          Cadence
          <small>Content im Takt</small>
        </span>
      </a>

      <button className="btn primary block" onClick={() => go("/neu")}>
        <Plus size={16} /> Neues Video
      </button>

      <nav className="nav">
        {NAV.map(({ view, href, label, icon: Icon, also = [] }) => (
          <a key={view} href={href} className={`nav-item ${route.view === view || also.includes(route.view) ? "active" : ""}`}>
            <Icon size={17} />
            {label}
          </a>
        ))}
      </nav>

      <div className="side-label">
        Shorts-Jobs <span className="count">{jobs.length}</span>
      </div>
      <nav className="job-list">
        {jobs.length === 0 && <div className="empty-small">Noch keine Jobs. Starte mit „Neues Video“.</div>}
        {jobs.map((j) => (
          <a key={j.id} href={`#/job/${encodeURIComponent(j.id)}`} className={`job-item ${j.id === activeId ? "active" : ""}`} title={j.name}>
            <span className="job-thumb">
              <img src={thumbUrl(j.id)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
              <span className={`status-dot ${jobTone(j.status)} ${isRunning(j.status) ? "pulse" : ""}`} />
            </span>
            <span className="job-item-text">
              <span className="job-item-name">{j.name}</span>
              <span className="job-item-meta">
                {isRunning(j.status) ? (
                  <Progress value={j.progress} slim />
                ) : j.clip_count > 0 ? (
                  <>
                    {j.clip_count} Clips · <span className={j.approved_count ? "ok-text" : ""}>{j.approved_count} frei</span>
                  </>
                ) : (
                  j.status
                )}
              </span>
            </span>
          </a>
        ))}
      </nav>
    </aside>
  );
}
