import { ArrowUpCircle, CalendarClock, ChartLine, CircleHelp, Clapperboard, FlaskConical, LayoutDashboard, Library, Palette, PanelsTopLeft, Plus, Settings, SquareDashed, Terminal } from "lucide-react";
import { go } from "../router.js";
import { STILE } from "../umfang.js";
import { summary, useUploads } from "../uploads.js";
import Logo from "./Logo.jsx";
import { isRunning } from "./Status.jsx";

export const thumbUrl = (jobId, clipId) =>
  `/api/jobs/${encodeURIComponent(jobId)}/thumb${clipId != null ? `?clip=${clipId}` : ""}`;

// Navigation nach Arbeitsablauf (decisions/2026-12-19-app-struktur-studio):
// Produktion oben, Gestaltung (Look-Bausteine) darunter, Einstellungen unten.
const MAIN = [
  { view: "home", href: "#/", label: "Übersicht", icon: LayoutDashboard },
  { view: "videos", href: "#/videos", label: "Videos", icon: Clapperboard, also: ["job", "project", "long-studio"] },
  { view: "studio", href: "#/studio", label: "Clip-Studio", icon: PanelsTopLeft, also: ["studio-entry"] },
  { view: "plan", href: "#/plan", label: "Planung", icon: CalendarClock },
  { view: "lernen", href: "#/analyse", label: "Analyse", icon: ChartLine },
];
const DESIGN = [
  ...(STILE ? [{ view: "styles", href: "#/stil", label: "Stile", icon: Palette }] : []),
  { view: "masks", href: "#/masken", label: "Masken", icon: SquareDashed },
  ...(STILE ? [{ view: "references", href: "#/referenzen", label: "Referenzen", icon: Library, also: ["reference"] }] : []),
];

function NavItem({ item, route, badge }) {
  const { view, href, label, icon: Icon, also = [] } = item;
  return (
    <a href={href} className={`nav-item ${route.view === view || also.includes(route.view) ? "active" : ""}`}>
      <Icon size={17} />
      {label}
      {badge}
    </a>
  );
}

/** Videos auf „Neu erstellen“, während man woanders ist: wie weit sie sind und dass sie noch warten. */
function UploadState() {
  const { open, ready, share } = summary(useUploads());
  if (!open && !ready) return null;
  const videos = (n) => (n === 1 ? "1 Video" : `${n} Videos`);
  return (
    <a className="side-upload" href="#/neu" title="Zu „Neu erstellen“">
      <span>{open ? `${videos(open)} wird kopiert`.replace("Videos wird", "Videos werden") : `${videos(ready)} bereit zum Starten`}{open > 0 && <b>{Math.round(share * 100)} %</b>}</span>
      {open > 0 && <i><i style={{ width: `${share * 100}%` }} /></i>}
    </a>
  );
}

export default function Sidebar({ jobs, route, update, patch, logOpen, onLog }) {
  const running = jobs.filter((j) => isRunning(j.status)).length;
  const open = jobs.reduce((n, j) => n + (isRunning(j.status) ? 0 : j.open_count || 0), 0);
  return (
    <aside className="sidebar">
      <a className="brand" href="#/">
        <Logo size={28} animated />
        <span>
          Cadence
          <small>Workspace Kilodawe</small>
        </span>
      </a>

      <button className={`btn block side-cta ${route.view === "new" ? "active" : ""}`} onClick={() => go("/neu")}>
        <Plus size={15} /> Neu erstellen
      </button>
      {route.view !== "new" && <UploadState />}

      <nav className="nav">
        {MAIN.map((item) => (
          <NavItem key={item.view} item={item} route={route}
            badge={item.view === "videos" ? (running > 0 && <span className="nav-badge busy" title={`${running} in Arbeit`}>{running}</span>)
              : item.view === "studio" ? (open > 0 && <span className="nav-badge" title={`${open} Clips warten auf Freigabe`}>{open}</span>) : null} />
        ))}
      </nav>

      <div className="side-label">Gestaltung</div>
      <nav className="nav">
        {DESIGN.map((item) => <NavItem key={item.view} item={item} route={route} />)}
      </nav>

      <nav className="nav side-bottom">
        {update && <a href="#/einstellungen?bereich=updates" className="nav-item update"><ArrowUpCircle size={17} />Update {update.version}</a>}
        {patch?.neu ? <a href="#/einstellungen?bereich=updates" className="nav-item update"><ArrowUpCircle size={17} />Testversion {patch.neu.nr}</a>
          : patch?.aktiv && <a href="#/einstellungen?bereich=updates" className="nav-item"><FlaskConical size={17} />Testversion {patch.aktiv} läuft</a>}
        <button className={`nav-item ${logOpen ? "active" : ""}`} onClick={onLog}><Terminal size={17} />Live-Log</button>
        <a href="#/?einfuehrung=1" className="nav-item"><CircleHelp size={17} />Einführung</a>
        <NavItem item={{ view: "settings", href: "#/einstellungen", label: "Einstellungen", icon: Settings }} route={route} />
      </nav>
    </aside>
  );
}
