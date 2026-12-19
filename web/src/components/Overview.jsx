import { useEffect, useState } from "react";
import { ArrowRight, CalendarClock, CheckCircle2, Clapperboard, Film, Plus, Send, Sparkles } from "lucide-react";
import { api } from "../api.js";
import { go } from "../router.js";
import { thumbUrl } from "./Sidebar.jsx";
import { JobBadge, PlatformIcon, PostBadge, Progress, isRunning } from "./Status.jsx";

const greeting = () => {
  const h = new Date().getHours();
  return h < 11 ? "Guten Morgen" : h < 18 ? "Hallo" : "Guten Abend";
};

export default function Overview({ jobs }) {
  const [posts, setPosts] = useState([]);
  const [accounts, setAccounts] = useState(null);

  useEffect(() => {
    const load = () => {
      api.posts().then(setPosts).catch(() => {});
      api.accounts().then(setAccounts).catch(() => {});
    };
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const clips = jobs.reduce((n, j) => n + (j.clip_count || 0), 0);
  const approved = jobs.reduce((n, j) => n + (j.approved_count || 0), 0);
  const upcoming = posts.filter((p) => ["geplant", "bei youtube geplant", "lädt hoch"].includes(p.status));
  const published = posts.filter((p) => p.status === "veröffentlicht").length;
  const running = jobs.filter((j) => isRunning(j.status));
  const notConnected = accounts && ["youtube", "tiktok"].filter((p) => !accounts[p].connected);

  const stats = [
    { label: "Videos verarbeitet", value: jobs.length, icon: Film, tone: "violet" },
    { label: "Clips erstellt", value: clips, icon: Clapperboard, tone: "blue" },
    { label: "Freigegeben", value: approved, icon: CheckCircle2, tone: "green" },
    { label: "Geplant · veröffentlicht", value: `${upcoming.length} · ${published}`, icon: Send, tone: "orange" },
  ];

  return (
    <div className="page">
      <header className="hero">
        <div>
          <div className="eyebrow"><Sparkles size={14} /> Cadence</div>
          <h1>{greeting()}! Was machen wir heute draus?</h1>
          <p className="muted">Langes Video rein, fertige Shorts raus – transkribiert, geschnitten, untertitelt und geplant.</p>
        </div>
        <button className="btn primary lg" onClick={() => go("/neu")}>
          <Plus size={18} /> Neues Video
        </button>
      </header>

      <div className="stats">
        {stats.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="stat">
            <span className={`stat-icon ${tone}`}><Icon size={18} /></span>
            <div>
              <div className="stat-value">{value}</div>
              <div className="stat-label">{label}</div>
            </div>
          </div>
        ))}
      </div>

      {notConnected?.length > 0 && (
        <a className="callout" href="#/konten">
          <span>
            <strong>{notConnected.map((p) => (p === "youtube" ? "YouTube" : "TikTok")).join(" und ")} noch nicht verbunden.</strong>{" "}
            Verbinde deine Konten, damit freigegebene Clips automatisch hochgeladen werden.
          </span>
          <ArrowRight size={16} />
        </a>
      )}

      {running.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>Läuft gerade</h2></div>
          <div className="running-list">
            {running.map((j) => (
              <a key={j.id} className="running-item card" href={`#/job/${encodeURIComponent(j.id)}`}>
                <img src={thumbUrl(j.id)} alt="" />
                <div className="running-text">
                  <div className="row-between"><strong className="ellipsis">{j.name}</strong><JobBadge status={j.status} /></div>
                  <div className="muted small">{j.stage}</div>
                  <Progress value={j.progress} />
                </div>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="split">
        <section className="section">
          <div className="section-head">
            <h2>Letzte Videos</h2>
          </div>
          {jobs.length === 0 ? (
            <div className="empty">
              <Film size={28} />
              <div>Noch keine Videos verarbeitet.</div>
              <button className="btn primary" onClick={() => go("/neu")}><Plus size={16} /> Erstes Video starten</button>
            </div>
          ) : (
            <div className="tiles">
              {jobs.slice(0, 6).map((j) => (
                <a key={j.id} className="tile" href={`#/job/${encodeURIComponent(j.id)}`}>
                  <div className="tile-media">
                    <img src={thumbUrl(j.id)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                    <span className="tile-badge"><JobBadge status={j.status} /></span>
                  </div>
                  <div className="tile-body">
                    <div className="tile-title">{j.name}</div>
                    <div className="tile-meta">
                      {j.clip_count || 0} Clips <span className="sep" /> <span className={j.approved_count ? "ok-text" : ""}>{j.approved_count || 0} freigegeben</span>
                    </div>
                  </div>
                </a>
              ))}
            </div>
          )}
        </section>

        <section className="section">
          <div className="section-head">
            <h2>Nächste Veröffentlichungen</h2>
            <a href="#/plan" className="link">Planung <ArrowRight size={14} /></a>
          </div>
          <div className="card list-card">
            {upcoming.length === 0 ? (
              <div className="empty-inline">
                <CalendarClock size={20} />
                <span>Nichts geplant. Gib Clips frei und plane sie ein.</span>
              </div>
            ) : (
              upcoming.slice(0, 6).map((p) => (
                <a key={p.id} className="mini-post" href={`#/job/${encodeURIComponent(p.job_id)}`}>
                  <PlatformIcon platform={p.platform} size={26} />
                  <div className="mini-post-text">
                    <div className="ellipsis">{p.title}</div>
                    <div className="muted small">
                      {new Date(p.scheduled_at).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                  <PostBadge post={p} />
                </a>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
