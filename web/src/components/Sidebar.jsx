import { ArrowUpCircle, CalendarClock, ChartLine, CircleHelp, Clapperboard, Clock, FlaskConical, LayoutDashboard, Library, Loader2, Palette, PanelsTopLeft, Plus, Settings, SquareDashed, Terminal } from "lucide-react";
import { isLoading, openSource, useDownloads } from "../downloads.js";
import { go } from "../router.js";
import { STILE } from "../umfang.js";
import { cancelJobs } from "../cancel.js";
import { summary, useUploads } from "../uploads.js";
import { brief } from "./JobHero.jsx";
import Logo from "./Logo.jsx";
import { PLATFORM_NAME, isRunning } from "./Status.jsx";
import { usePostWatch } from "../postwatch.js";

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

/** Downloads von YouTube und Twitch, außer der Stand ist schon auf der Seite zu sehen. */
function DownloadsState() {
  const { items, offen } = useDownloads();
  return items.filter((d) => d.status !== "fertig" && d.art !== offen).map((d) => {
    const from = d.art === "twitch" ? "Twitch" : "YouTube", part = d.progress || 0;
    return (
      <a key={d.id} className="side-upload side-job" href="#/neu" title={isLoading(d) ? "Zum Download" : d.error} onClick={(e) => { e.preventDefault(); openSource(d.art); }}>
        <strong>{d.title || `Video von ${from}`}</strong>
        {isLoading(d) ? <><span>{d.status === "zusammenführen" ? "Wird fertiggestellt" : `Lädt von ${from}`}<b>{Math.round(part * 100)} %</b></span>
          <div><i><i style={{ width: `${part * 100}%` }} /></i></div></> : <span className="warn-text">Download fehlgeschlagen</span>}
      </a>
    );
  });
}

/** Uploads zu YouTube, TikTok und Co. Fehlgeschlagene bleiben stehen, bis man sie geöffnet hat. */
function PostsState() {
  return usePostWatch().map((p) => {
    const name = PLATFORM_NAME[p.platform], part = p.progress || 0;
    return (
      <a key={p.id} className="side-upload side-job" href={`#/plan?post=${p.id}`} title={p.error || `${p.title || "Short"}: ${name}`}>
        <strong>{p.title || `Clip ${p.clip_id}`}</strong>
        {p.status === "lädt hoch" ? <><span>Lädt zu {name} hoch<b>{Math.round(part * 100)} %</b></span><div><i><i style={{ width: `${part * 100}%` }} /></i></div></>
          : p.status === "wird verarbeitet" ? <span>{name} verarbeitet<Loader2 size={12} className="spin" /></span>
            : <span className="error-text">{p.status === "verpasst" ? `${name}: Termin verpasst` : `${name}: nicht veröffentlicht`}</span>}
      </a>
    );
  });
}

const WAITING_SHOWN = 4;

/** Alles, was gerade läuft: Videos mit Schritt und Stand, KI-Arbeit an einzelnen Clips, darunter die wartenden Videos in ihrer Reihenfolge. */
function Working({ jobs, route, onChange }) {
  const running = jobs.filter((j) => isRunning(j.status));
  const active = running.filter((j) => j.status !== "wartet"), side = jobs.flatMap((j) => j.nebenbei || []);
  const waiting = running.filter((j) => j.status === "wartet").sort((a, b) => (a.queue_position ?? 999) - (b.queue_position ?? 999)), more = waiting.length - WAITING_SHOWN;
  const all = async () => { if (await cancelJobs(running, { alle: true })) onChange?.(); };
  return (
    <>
      {running.length > 1 && <div className="side-stop"><span>{running.length} Videos in Arbeit</span><button onClick={all}>Alle abbrechen</button></div>}
      {active.map((j) => {
        const { label, part, bars } = brief(j);
        return (
          <a key={j.id} className={`side-upload side-job ${route.view === "job" && route.id === j.id ? "active" : ""}`} href={`#/job/${encodeURIComponent(j.id)}`} title={`${j.name}: ${j.stage || label}`}>
            <strong>{j.name}</strong>
            <span>{label}<b>{Math.round(part * 100)} %</b></span>
            <div>{bars.map((x, i) => <i key={i}><i style={{ width: `${x * 100}%` }} /></i>)}</div>
          </a>
        );
      })}
      {side.map((s) => (
        <a key={s.nr} className="side-upload side-job" href={`#/job/${encodeURIComponent(s.job)}/clip/${s.clip}`} title={`${s.titel || "Clip"}: ${s.art}`}>
          <strong>{s.titel || `Clip ${s.clip}`}</strong>
          <span>{s.art}<Loader2 size={12} className="spin" /></span>
        </a>
      ))}
      {waiting.length > 0 && <small className="side-wait">Wartet, eins nach dem anderen</small>}
      {waiting.slice(0, WAITING_SHOWN).map((j) => (
        <a key={j.id} className={`side-waiting ${route.view === "job" && route.id === j.id ? "active" : ""}`} href={`#/job/${encodeURIComponent(j.id)}`} title={`${j.name}: wartet${j.queue_position ? `, Platz ${j.queue_position}` : ""}`}>
          <Clock size={13} /><strong>{j.name}</strong>
          <span>{j.wartet_auf === "process" ? "Suche" : j.wartet_auf === "auto" ? "Schnitt" : "Rendern"}</span>
        </a>
      ))}
      {more > 0 && <a className="side-wait" href="#/videos">{more === 1 ? "1 weiteres Video wartet" : `${more} weitere Videos warten`}</a>}
    </>
  );
}

export default function Sidebar({ jobs, route, update, patch, logOpen, onLog, onChange }) {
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
      <div className="side-work">
        {route.view !== "new" && <UploadState />}
        <DownloadsState />
        <PostsState />
        <Working jobs={jobs} route={route} onChange={onChange} />
      </div>

      <nav className="nav">
        {MAIN.map((item) => (
          <NavItem key={item.view} item={item} route={route}
            badge={item.view === "studio" ? (open > 0 && <span className="nav-badge" title={`${open} Clips warten auf Freigabe`}>{open}</span>) : null} />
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
