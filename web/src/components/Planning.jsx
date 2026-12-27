import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CalendarPlus, Clock, ExternalLink, List, Send, Sparkles, X } from "lucide-react";
import { ask } from "../ask.js";
import { api, toLocalInput } from "../api.js";
import { toast } from "../toast.js";
import { PLATFORM_IDS, PLATFORM_NAME, PostBadge, PlatformIcon } from "./Status.jsx";
import PcPosten from "./PcPosten.jsx";
import { FolgenListe } from "./Folge.jsx";
import ContentCalendar, { canPostHere } from "./Calendar.jsx";
import { AlsEntwurf, TextKopieren } from "./TikTokEntwurf.jsx";
import { DatePicker, DateTimePicker } from "./Pickers.jsx";

const dayKey = (iso) => new Date(iso).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });

export default function Planning({ jobs, query }) {
  const [posts, setPosts] = useState([]);
  const [accounts, setAccounts] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [auto, setAuto] = useState({ youtube: true, tiktok: false, instagram: false, facebook: false, times: "18:00", start: toLocalInput(new Date()).slice(0, 10), job: "" });
  const [editing, setEditing] = useState(null);
  const [editWhen, setEditWhen] = useState("");
  const [view, setView] = useState(() => localStorage.getItem("cadence.plan.view") || "kalender");
  const [showAuto, setShowAuto] = useState(false);
  const [clips, setClips] = useState([]);
  useEffect(() => { if (query?.post) setView("kalender"); }, [query]); // aus der Seitenleiste: der Termin öffnet sich im Kalender
  const setViewSaved = (v) => { setView(v); localStorage.setItem("cadence.plan.view", v); };

  // Freigegebene, gerenderte Clips aller Jobs (für „Nicht eingeplant“)
  const approvedSig = jobs.map((j) => `${j.id}:${j.approved_count}`).join("|");
  useEffect(() => {
    let alive = true;
    const withApproved = jobs.filter((j) => j.approved_count > 0);
    Promise.all(withApproved.map((j) => api.job(j.id).catch(() => null))).then((list) => {
      if (!alive) return;
      const out = [];
      for (const job of list.filter(Boolean))
        for (const c of job.clips || [])
          if (c.status === "freigegeben" && c.datei)
            out.push({ job_id: job.id, clip_id: c.id, title: c.title, duration: c.rendered_duration ?? c.end - c.start, score: c.score });
      setClips(out);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvedSig]);

  // Plattformen vorbelegen: zuletzt gewählte, sonst alle verbundenen
  const preset = useRef(false);
  useEffect(() => {
    if (!accounts || preset.current) return;
    preset.current = true;
    const last = accounts.settings.schedule.platforms;
    setAuto((a) => ({ ...a, ...Object.fromEntries(PLATFORM_IDS.map((p) => [p, !!accounts[p]?.connected && (last ? last.includes(p) : true)])) }));
  }, [accounts]);

  const load = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([api.posts(), api.accounts()]);
      setPosts(p);
      setAccounts(a);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  // quiet: Fehler zeigt der offene Dialog selbst. Ergebnis: Fehlertext oder null
  const act = async (fn, okText, quiet = false) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      if (okText) toast(typeof okText === "function" ? okText(res) : okText);
      await load();
      return null;
    } catch (e) {
      if (!quiet) setError(e.message);
      return e.message;
    }
  };

  const jobName = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j.name])), [jobs]);
  const approvedTotal = jobs.reduce((n, j) => n + (j.approved_count || 0), 0);
  const done = (p) => ["veröffentlicht", "abgebrochen"].includes(p.status);
  const visible = posts.filter((p) => showDone || !done(p));
  const groups = useMemo(() => {
    const g = [];
    for (const p of visible) {
      const k = dayKey(p.scheduled_at);
      if (!g.length || g[g.length - 1].day !== k) g.push({ day: k, items: [] });
      g[g.length - 1].items.push(p);
    }
    return g;
  }, [visible]);

  // Freigegebene Clips mit den Plattformen, auf denen sie schon geplant oder veröffentlicht sind (Fehlgeschlagenes zählt nicht)
  const ready = useMemo(() => {
    const on = {};
    for (const p of posts) if (!["abgebrochen", "fehler", "verpasst"].includes(p.status)) (on[`${p.job_id}#${p.clip_id}`] ||= []).push(p.platform);
    return clips.map((c) => ({ ...c, taken: on[`${c.job_id}#${c.clip_id}`] || [] })).sort((a, b) => (b.score || 0) - (a.score || 0));
  }, [clips, posts]);
  const upcomingCount = posts.filter((p) => ["geplant", "bei youtube geplant", "bei tiktok geplant", "lädt hoch", "wird verarbeitet"].includes(p.status)).length;
  const defaultTime = (auto.times.split(/[,\s]+/).find((t) => /^\d{1,2}:\d{2}$/.test(t)) || "18:00").padStart(5, "0");

  const platforms = PLATFORM_IDS.filter((p) => auto[p] && accounts?.[p]?.connected);

  const runAuto = () =>
    act(
      async () => {
        await api.saveSettings({ schedule: { platforms } });
        return api.autoSchedule({
          job_id: auto.job || null,
          platforms,
          times: auto.times.split(/[,\s]+/).filter(Boolean),
          start: auto.start,
        });
      },
      (res) => `${res.length} Termin(e) eingeplant.`,
    );

  return (
    <div className="page">
      <header className="page-head plan-head">
        <div className="plan-title">
          <h1>Planung</h1>
          <span className="chip-soft">{upcomingCount} geplant</span>
        </div>
        <div className="plan-actions">
          <button className={`btn ${showAuto ? "" : "ghost"}`} onClick={() => setShowAuto(!showAuto)}><Sparkles size={15} />Automatisch verteilen</button>
          <div className="segmented">
            <button className={view === "kalender" ? "active" : ""} onClick={() => setViewSaved("kalender")}><CalendarDays size={14} />Kalender</button>
            <button className={view === "liste" ? "active" : ""} onClick={() => setViewSaved("liste")}><List size={14} />Liste</button>
          </div>
        </div>
      </header>
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      {showAuto && <section className="card auto-card">
        <div className="form-section-head"><span className="step-num"><CalendarPlus size={14} /></span><h2>Freigegebene Clips automatisch verteilen</h2></div>
        <div className="auto-row">
          {PLATFORM_IDS.map((p) => (
            <label key={p} className="check-inline"><input type="checkbox" checked={!!auto[p]} disabled={!accounts?.[p]?.connected} onChange={(e) => setAuto({ ...auto, [p]: e.target.checked })} /> <PlatformIcon platform={p} /> {PLATFORM_NAME[p]}</label>
          ))}
          <div className="field">
            <span>Ab</span>
            <DatePicker value={auto.start} min={new Date().toLocaleDateString("sv-SE")} onChange={(start) => setAuto({ ...auto, start })} />
          </div>
          <label className="field">
            <span>Uhrzeiten pro Tag</span>
            <input value={auto.times} onChange={(e) => setAuto({ ...auto, times: e.target.value })} placeholder="12:00, 18:00" />
          </label>
          <label className="field">
            <span>Aus Job</span>
            <select value={auto.job} onChange={(e) => setAuto({ ...auto, job: e.target.value })}>
              <option value="">Alle Jobs</option>
              {jobs.filter((j) => j.approved_count > 0).map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          </label>
          <button className="btn primary" disabled={!platforms.length || approvedTotal === 0} onClick={runAuto}><CalendarPlus size={16} />Einplanen</button>
        </div>
        <div className="muted small">
          Jeder freigegebene, noch nicht geplante Clip bekommt den nächsten freien Termin. {approvedTotal} Clip(s) sind insgesamt freigegeben.
          {auto.facebook && " Clips über 90 Sekunden werden bei Facebook ausgelassen."}
        </div>
      </section>}

      <FolgenListe posts={posts} act={act} />

      {view === "kalender" && (
        <ContentCalendar posts={posts} clips={ready} jobName={jobName} accounts={accounts} defaultTime={defaultTime} act={act} query={query} />
      )}

      {view === "liste" && <>
      <div className="filter-row">
        <label className="check-inline"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Erledigte anzeigen</label>
      </div>

      {groups.length === 0 && <div className="empty">Noch nichts geplant. Clips in einem Job freigeben und dann hier oder direkt am Clip einplanen.</div>}

      {groups.map((g) => (
        <section key={g.day} className="day-group">
          <h3>{g.day}</h3>
          {g.items.map((p) => (
            <div key={p.id} className={`post-row ${p.status === "fehler" || p.status === "verpasst" ? "has-error" : ""}`}>
              <span className="post-time">{new Date(p.scheduled_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</span>
              <PlatformIcon platform={p.platform} />
              <div className="post-main">
                <a href={`#/job/${encodeURIComponent(p.job_id)}`} className="post-title">{p.title || `Clip ${p.clip_id}`}</a>
                <div className="muted small">{jobName[p.job_id] || p.job_id}</div>
                {p.error && <div className="error-text small">{p.error}</div>}
                {editing === p.id && (
                  <div className="inline-form">
                    <DateTimePicker value={editWhen} onChange={setEditWhen} min={new Date().toLocaleDateString("sv-SE")} />
                    <button className="btn sm primary" onClick={() => act(async () => { await api.reschedulePost(p.id, editWhen); setEditing(null); }, "Termin geändert.")}>Speichern</button>
                    <button className="btn sm ghost" onClick={() => setEditing(null)}>Abbrechen</button>
                  </div>
                )}
              </div>
              <PostBadge post={p} />
              <div className="post-actions">
                <AlsEntwurf post={p} run={act} sm />
                <TextKopieren post={p} sm />
                {canPostHere(p) && <PcPosten jobId={p.job_id} clipId={p.clip_id} title={p.title} onDone={load} className="btn sm" />}
                {p.url && <a className="btn ghost sm" href={p.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Öffnen</a>}
                {p.status === "bei youtube geplant" && accounts?.youtube?.can_manage && new Date(p.scheduled_at) > new Date() && (
                  <button className="btn ghost sm danger" onClick={async () => { if (await ask({ title: "Termin bei YouTube zurücknehmen?", text: "Das Video bleibt privat in YouTube Studio.", ok: "Termin entfernen", danger: true })) act(() => api.cancelPost(p.id), "Termin entfernt."); }}><X size={14} />Entfernen</button>
                )}
                {["geplant", "fehler", "verpasst"].includes(p.status) && (
                  <>
                    <button className="btn ghost sm" onClick={() => { setEditing(p.id); setEditWhen(toLocalInput(p.scheduled_at)); }}><Clock size={14} />Verschieben</button>
                    <button className="btn sm" onClick={() => act(() => api.retryPost(p.id, true), "Wird jetzt hochgeladen.")}><Send size={14} />Jetzt</button>
                    <button className="icon-btn danger" title="Abbrechen" onClick={() => act(() => api.cancelPost(p.id), "Termin abgebrochen")}><X size={14} /></button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
      </>}
      <div className="muted small footnote">Zeiten in deiner lokalen Zeitzone. YouTube-Termine werden sofort hochgeladen und von YouTube selbst veröffentlicht. TikTok, Instagram und Facebook lädt Cadence zum Termin hoch.</div>
    </div>
  );
}
