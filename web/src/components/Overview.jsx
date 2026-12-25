import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CalendarClock, CheckCircle2, Clapperboard, Film, Plus, Send, Sparkles } from "lucide-react";
import { api } from "../api.js";
import { go } from "../router.js";
import { ErsteSchritte } from "./Einstieg.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { PLATFORM_IDS, PLATFORM_NAME, JobBadge, PlatformIcon, PostBadge, Progress, isRunning } from "./Status.jsx";

// ---------------------------------------------------------------- Begrüßung
// Je nach Tageszeit/Wochentag eine zufällige Begrüßung (pro Besuch fest), darunter wechselnde Zeilen:
// erst was gerade ansteht (offene Clips, laufende Jobs, nächster Post), dann lockere Sprüche.

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(([, v]) => v);

const HELLO = [
  { to: 5, words: ["Noch wach?", "Nachtschicht?", "Späte Stunde, gute Ideen.", "Die besten Schnitte entstehen nachts."] },
  { to: 11, words: ["Guten Morgen!", "Moin!", "Morgen! Kaffee steht?", "Frisch in den Tag."] },
  { to: 14, words: ["Mahlzeit!", "Hallo!", "Schön, dass du da bist.", "Mittagspause = Schnittpause?"] },
  { to: 18, words: ["Hallo!", "Schönen Nachmittag!", "Na, wie läuft’s?", "Willkommen zurück!"] },
  { to: 22, words: ["Guten Abend!", "’n Abend!", "Feierabend-Schnitt?", "Willkommen zurück!"] },
  { to: 24, words: ["Späte Schicht?", "Noch eine Runde?", "Guten Abend!", "Einer geht noch."] },
];
const WEEKDAY = { 1: ["Neue Woche, neue Shorts."], 5: ["Endlich Freitag!"], 6: ["Schönes Wochenende!"], 0: ["Entspannten Sonntag!"] };
const ASK = ["Was machen wir heute draus?", "Was schneiden wir heute?", "Bereit für ein paar neue Clips?", "Welches Video wird heute zum Highlight?"];
const LINES = [
  "Langes Video rein, fertige Shorts raus – transkribiert, geschnitten, untertitelt und geplant.",
  "Jeder gute Short ist eine Einladung in den nächsten Stream.",
  "Tipp: Im Clip-Studio gehst du mit „Freigeben & weiter“ alle Clips am Stück durch.",
  "Die erste Sekunde entscheidet – ein starker Einstieg schlägt jeden Effekt.",
  "Tipp: B-Roll zeigt, wovon gerade die Rede ist – direkt im Studio auf YouTube suchen.",
  "Heute schon eine Platin geholt? Dann ab in den Short damit.",
  "Regelmäßig posten schlägt perfekt posten.",
];

function useGreeting({ open, running, next }) {
  const hello = useMemo(() => {
    const now = new Date();
    const slot = HELLO.find((x) => now.getHours() < x.to);
    const words = [...slot.words, ...(WEEKDAY[now.getDay()] || [])];
    return { title: pick(words), ask: pick(ASK) };
  }, []);
  const lines = useMemo(() => {
    const facts = [];
    if (open > 0) facts.push(open === 1 ? "Ein Clip wartet auf deine Freigabe." : `${open} Clips warten auf deine Freigabe.`);
    if (running > 0) facts.push(running === 1 ? "Ein Video wird gerade verarbeitet." : `${running} Videos werden gerade verarbeitet.`);
    if (next) facts.push(`Als Nächstes geht „${next.title}“ ${new Date(next.scheduled_at).toLocaleString("de-DE", { weekday: "long", hour: "2-digit", minute: "2-digit" })} Uhr raus.`);
    return [...facts, ...shuffle(LINES)];
  }, [open, running, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  useEffect(() => {
    setI(0);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const t = setInterval(() => setI((n) => n + 1), 7000);
    return () => clearInterval(t);
  }, [lines]);
  return { ...hello, line: lines[i % lines.length], lineKey: i };
}

export default function Overview({ jobs, steps, onHideSteps }) {
  const [posts, setPosts] = useState([]);
  const [accounts, setAccounts] = useState(null);
  const [gpu, setGpu] = useState(null);
  const [ki, setKi] = useState(null);

  useEffect(() => {
    const load = () => {
      api.posts().then(setPosts).catch(() => {});
      api.accounts().then(setAccounts).catch(() => {});
    };
    api.gpu().then(setGpu).catch(() => {});
    api.kiReady().then((d) => setKi(d.bereit)).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const clips = jobs.reduce((n, j) => n + (j.clip_count || 0), 0);
  const approved = jobs.reduce((n, j) => n + (j.approved_count || 0), 0);
  const upcoming = posts.filter((p) => ["geplant", "bei youtube geplant", "lädt hoch"].includes(p.status));
  const published = posts.filter((p) => p.status === "veröffentlicht").length;
  const running = jobs.filter((j) => isRunning(j.status));
  const notConnected = accounts && PLATFORM_IDS.filter((p) => !accounts[p]?.connected);
  const openClips = jobs.reduce((n, j) => n + (isRunning(j.status) ? 0 : j.open_count || 0), 0);
  const nextPost = [...upcoming].sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))[0];
  const g = useGreeting({ open: openClips, running: running.length, next: nextPost });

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
          <div className="eyebrow"><Sparkles size={14} /> {new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1>{g.title} <span className="hero-ask">{g.ask}</span></h1>
          <p key={g.lineKey} className="muted hero-line">{g.line}</p>
        </div>
        <div className="hero-actions">
          {openClips > 0 && <button className="btn lg" onClick={() => go("/studio?naechster=1")} title="Nächsten offenen Clip im Clip-Studio öffnen"><Clapperboard size={17} /> {openClips} zu prüfen</button>}
          <button className="btn primary lg" onClick={() => go("/neu")}>
            <Plus size={18} /> Neu erstellen
          </button>
        </div>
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

      {steps && accounts && ki !== null && <ErsteSchritte jobs={jobs} posts={posts} accounts={accounts} ki={ki} onHide={onHideSteps} />}

      {gpu?.offer && gpu.download.status !== "läuft" && (
        <a className="callout" href="#/einstellungen?bereich=grafikkarte">
          <span>
            <strong>Schneller transkribieren mit deiner {gpu.card}.</strong>{" "}
            Dafür braucht Cadence einmalig {(gpu.size / 1e9).toFixed(1).replace(".", ",")} GB Zusatzdateien.
          </span>
          <ArrowRight size={16} />
        </a>
      )}

      {!steps && notConnected?.length > 0 && (
        <a className="callout" href={`#/einstellungen?bereich=${notConnected[0]}`}>
          <span>
            <strong>{new Intl.ListFormat("de").format(notConnected.map((p) => PLATFORM_NAME[p]))} noch nicht verbunden.</strong>{" "}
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
