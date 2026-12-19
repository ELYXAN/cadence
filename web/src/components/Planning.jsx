import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarPlus, Clock, ExternalLink, MoveRight, Send, X } from "lucide-react";
import { api, toLocalInput } from "../api.js";
import { toast } from "../toast.js";
import { PostBadge, PlatformIcon } from "./Status.jsx";

const dayKey = (iso) => new Date(iso).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });

export default function Planning({ jobs }) {
  const [posts, setPosts] = useState([]);
  const [accounts, setAccounts] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [auto, setAuto] = useState({ youtube: true, tiktok: false, times: "18:00", start: toLocalInput(new Date()).slice(0, 10), job: "" });
  const [editing, setEditing] = useState(null);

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

  const act = async (fn, okText) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      if (okText) toast(typeof okText === "function" ? okText(res) : okText);
      await load();
    } catch (e) {
      setError(e.message);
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

  const platforms = ["youtube", "tiktok"].filter((p) => auto[p]);
  const notConnected = platforms.filter((p) => accounts && !accounts[p].connected);

  const runAuto = () =>
    act(
      () =>
        api.autoSchedule({
          job_id: auto.job || null,
          platforms,
          times: auto.times.split(/[,\s]+/).filter(Boolean),
          start: auto.start,
        }),
      (res) => `${res.length} Termin(e) eingeplant.`,
    );

  return (
    <div className="page">
      <header className="page-head">
        <h1>Planung</h1>
        <p className="muted">Freigegebene Clips einplanen und den Stand aller Uploads verfolgen.</p>
      </header>
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      <section className="card">
        <div className="form-section-head"><span className="step-num"><CalendarPlus size={14} /></span><h2>Freigegebene Clips automatisch verteilen</h2></div>
        <div className="auto-row">
          <label className="check-inline"><input type="checkbox" checked={auto.youtube} onChange={(e) => setAuto({ ...auto, youtube: e.target.checked })} /> <PlatformIcon platform="youtube" /> YouTube</label>
          <label className="check-inline"><input type="checkbox" checked={auto.tiktok} onChange={(e) => setAuto({ ...auto, tiktok: e.target.checked })} /> <PlatformIcon platform="tiktok" /> TikTok</label>
          <label className="field">
            <span>Ab</span>
            <input type="date" value={auto.start} onChange={(e) => setAuto({ ...auto, start: e.target.value })} />
          </label>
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
          {notConnected.length > 0 && <span className="warn-text"> Noch nicht verbunden: {notConnected.map((p) => (p === "youtube" ? "YouTube" : "TikTok")).join(", ")}. Die Termine werden angelegt, schlagen aber fehl, bis du unter „Konten“ verbindest.</span>}
        </div>
      </section>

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
                    <input type="datetime-local" defaultValue={toLocalInput(p.scheduled_at)} id={`re-${p.id}`} />
                    <button className="btn sm primary" onClick={() => act(async () => { await api.reschedulePost(p.id, document.getElementById(`re-${p.id}`).value); setEditing(null); }, "Termin geändert.")}>Speichern</button>
                    <button className="btn sm ghost" onClick={() => setEditing(null)}>Abbrechen</button>
                  </div>
                )}
              </div>
              <PostBadge post={p} />
              <div className="post-actions">
                {p.url && <a className="btn ghost sm" href={p.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Öffnen</a>}
                {["geplant", "fehler", "verpasst"].includes(p.status) && (
                  <>
                    <button className="btn ghost sm" onClick={() => setEditing(p.id)}><Clock size={14} />Verschieben</button>
                    <button className="btn sm" onClick={() => act(() => api.retryPost(p.id, true), "Wird jetzt hochgeladen.")}><Send size={14} />Jetzt</button>
                    <button className="icon-btn danger" title="Abbrechen" onClick={() => act(() => api.cancelPost(p.id), "Termin abgebrochen")}><X size={14} /></button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
      <div className="muted small footnote">Zeiten in deiner lokalen Zeitzone. YouTube-Termine werden sofort hochgeladen und von YouTube selbst veröffentlicht. TikTok-Termine lädt Cadence zum Termin hoch.</div>
    </div>
  );
}
