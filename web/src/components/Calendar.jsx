import { useEffect, useMemo, useState } from "react";
import { CalendarPlus, ChevronLeft, ChevronRight, Clock, ExternalLink, GripVertical, Send, Trash2, Undo2, X } from "lucide-react";
import { FolgeOffen } from "./Folge.jsx";
import { api, toLocalInput } from "../api.js";
import { ask } from "../ask.js";
import { thumbUrl } from "./Sidebar.jsx";
import { DatePicker, DateTimePicker, TimePicker } from "./Pickers.jsx";
import TikTokHinweis from "./TikTokHinweis.jsx";
import PcPosten from "./PcPosten.jsx";
import { AlsEntwurf, TextKopieren } from "./TikTokEntwurf.jsx";
import { postSeen } from "../postwatch.js";
import { PLATFORM_IDS, PLATFORM_NAME, PlatformIcon, PostBadge } from "./Status.jsx";

// ---------------------------------------------------------------- Datums-Helfer (lokale Zeit)
const pad = (n) => String(n).padStart(2, "0");
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const startOfWeek = (d) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const WEEKDAYS = ["Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa.", "So."];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Liegt der Termin schon hinter uns, dann die nächste volle Stunde vorschlagen. */
const futureTime = (date, time) => {
  if (new Date(`${date}T${time}`) > new Date()) return time;
  const next = new Date(Date.now() + 3600_000);
  next.setMinutes(0, 0, 0);
  return dateKey(next) === date ? timeOf(next) : time;
};

export const MOVABLE = ["geplant", "fehler", "verpasst"];
// Schon bei YouTube hochgeladen und dort geplant (privat mit Termin in der Zukunft)
const isRemoteYt = (p) => p.status === "bei youtube geplant" && p.platform === "youtube" && !!p.remote_id && new Date(p.scheduled_at) > new Date();
// Kann Cadence den Termin verschieben oder zurücknehmen?
export const editable = (p, accounts) => MOVABLE.includes(p.status) || (isRemoteYt(p) && !!accounts?.youtube?.can_manage);
/** TikTok-Post, den man stattdessen selbst in TikTok Studio hochladen kann. */
export const canPostHere = (p) => p.platform === "tiktok" && [...MOVABLE, "im tiktok-postfach"].includes(p.status);
const byHand = (p) => p.details?.mode === "hand";
const isError = (p) => p.status === "fehler" || p.status === "verpasst";

function daysFor(mode, cursor) {
  if (mode === "woche") {
    const s = startOfWeek(cursor);
    return Array.from({ length: 7 }, (_, i) => addDays(s, i));
  }
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const s = startOfWeek(first);
  const e = addDays(startOfWeek(last), 6);
  const out = [];
  for (let d = s; d <= e; d = addDays(d, 1)) out.push(d);
  return out;
}

function rangeLabel(mode, days, cursor) {
  if (mode === "monat") return cursor.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  const a = days[0], b = days[6];
  const f = (d, o) => d.toLocaleDateString("de-DE", o);
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}.–${f(b, { day: "numeric", month: "long", year: "numeric" })}`
    : `${f(a, { day: "numeric", month: "short" })} – ${f(b, { day: "numeric", month: "short", year: "numeric" })}`;
}

/**
 * Content-Kalender: Monats- und Wochenansicht aller Veröffentlichungen.
 * Geplante Posts lassen sich auf einen anderen Tag ziehen (Uhrzeit bleibt),
 * freigegebene, noch nicht eingeplante Clips aus der rechten Spalte auf einen Tag ziehen.
 */
export default function ContentCalendar({ posts, clips, jobName, accounts, defaultTime, act, query }) {
  const [mode, setMode] = useState(() => localStorage.getItem("cadence.cal.mode") || "monat");
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [filter, setFilter] = useState(() => Object.fromEntries(PLATFORM_IDS.map((p) => [p, true])));
  const [over, setOver] = useState(null);
  const [dragKind, setDragKind] = useState(null);
  const [overSide, setOverSide] = useState(false);
  const [openPost, setOpenPost] = useState(null);
  const [draft, setDraft] = useState(null);
  const [missingOn, setMissingOn] = useState(null); // null: Clips ohne jeden Termin, sonst: Clips, die auf dieser Plattform fehlen

  const opened = openPost && posts.find((p) => p.id === openPost.id);
  useEffect(() => { if (query?.post) setOpenPost({ id: query.post }); }, [query]);
  useEffect(() => { if (opened) postSeen(opened); }, [opened]);
  const closePost = () => {
    setOpenPost(null);
    if (query?.post) window.history.replaceState(null, "", "#/plan");
  };

  const connected = PLATFORM_IDS.filter((p) => accounts?.[p]?.connected);
  const unplanned = clips.filter((c) => (missingOn ? !c.taken.includes(missingOn) : !c.taken.length));
  const plan = (clip, date) => {
    const last = accounts?.settings.schedule.platforms;
    const open = connected.filter((p) => !clip.taken.includes(p));
    const usual = open.filter((p) => !last || last.includes(p));
    setDraft({ clip, date, time: futureTime(date, defaultTime), platforms: missingOn ? [missingOn] : usual.length ? usual : open });
  };

  const setModeSaved = (m) => { setMode(m); localStorage.setItem("cadence.cal.mode", m); };
  const today = startOfDay(new Date());
  const days = useMemo(() => daysFor(mode, cursor), [mode, cursor]);

  const shown = posts.filter((p) => p.status !== "abgebrochen" && filter[p.platform] !== false);
  const byDay = useMemo(() => {
    const m = {};
    for (const p of shown) (m[dateKey(new Date(p.scheduled_at))] ||= []).push(p);
    for (const k in m) m[k].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    return m;
  }, [shown]);

  const inRange = days.reduce((n, d) => n + (byDay[dateKey(d)]?.length || 0), 0);
  const step = (dir) => {
    const c = new Date(cursor);
    if (mode === "monat") c.setMonth(c.getMonth() + dir, 1);
    else c.setDate(c.getDate() + 7 * dir);
    setCursor(c);
  };

  const remove = async (post) => { if (await askRemove(post)) act(() => api.cancelPost(post.id), "Termin entfernt."); };

  // ---------------------------------------------------------------- Drag & Drop
  const onDragStart = (e, payload) => {
    e.dataTransfer.setData("application/x-cadence", JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "move";
    setTimeout(() => setDragKind(payload.type)); // erst danach: Ändert sich die Seite schon beim Start, bricht Chrome das Ziehen ab
  };
  const onDragEnd = () => { setDragKind(null); setOver(null); setOverSide(false); };
  const readDrop = (e) => { try { return JSON.parse(e.dataTransfer.getData("application/x-cadence")); } catch { return null; } };
  // Post zurück in „Nicht eingeplant“ ziehen = Termin entfernen (mit Rückfrage)
  const sideDrop = {
    onDragOver: (e) => { if (dragKind === "post") { e.preventDefault(); setOverSide(true); } },
    onDragLeave: () => setOverSide(false),
    onDrop: (e) => {
      e.preventDefault();
      onDragEnd();
      const data = readDrop(e);
      const post = data?.type === "post" && posts.find((p) => p.id === data.id);
      if (post) remove(post);
    },
  };
  const canDrop = (d) => d >= today;
  const onDrop = (e, d) => {
    e.preventDefault();
    onDragEnd();
    if (!canDrop(d)) return undefined;
    const data = readDrop(e);
    if (!data) return undefined;
    if (data.type === "post") {
      const post = posts.find((p) => p.id === data.id);
      if (!post || dateKey(new Date(post.scheduled_at)) === dateKey(d)) return undefined;
      const when = `${dateKey(d)}T${timeOf(post.scheduled_at)}`;
      if (new Date(when) <= new Date()) return setOpenPost({ id: post.id, when: `${dateKey(d)}T${futureTime(dateKey(d), timeOf(post.scheduled_at))}` }); // Uhrzeit heute schon vorbei: neue wählen lassen
      act(() => api.reschedulePost(post.id, when), `Verschoben auf ${d.toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" })}.`);
    } else if (data.type === "clip") {
      const clip = clips.find((c) => c.job_id === data.job_id && c.clip_id === data.clip_id);
      if (clip) plan(clip, dateKey(d));
    }
    return undefined;
  };

  const dropProps = (d) => ({
    onDragOver: (e) => { if (canDrop(d)) { e.preventDefault(); setOver(dateKey(d)); } },
    onDragLeave: () => setOver((k) => (k === dateKey(d) ? null : k)),
    onDrop: (e) => onDrop(e, d),
  });

  const maxItems = 4;

  return (
    <div className="cal-layout">
      <div className="cal-main">
        <div className="cal-toolbar">
          <div className="cal-nav">
            <button className="icon-btn" onClick={() => step(-1)} title="Zurück"><ChevronLeft size={16} /></button>
            <button className="btn" onClick={() => setCursor(startOfDay(new Date()))}>Heute</button>
            <button className="icon-btn" onClick={() => step(1)} title="Weiter"><ChevronRight size={16} /></button>
            <strong className="cal-range">{rangeLabel(mode, days, cursor)}</strong>
          </div>
          <div className="cal-tools">
            <div className="cal-legend">
              {PLATFORM_IDS.map((p) => (
                <button key={p} className={`legend-item ${filter[p] ? "" : "off"}`} onClick={() => setFilter({ ...filter, [p]: !filter[p] })} title={`${PLATFORM_NAME[p]} ein-/ausblenden`}>
                  <span className={`legend-dot ${p}`} />{PLATFORM_NAME[p]}
                </button>
              ))}
              <span className="legend-item static"><span className="legend-dot planned" />geplant</span>
            </div>
            <div className="segmented">
              <button className={mode === "woche" ? "active" : ""} onClick={() => setModeSaved("woche")}>Woche</button>
              <button className={mode === "monat" ? "active" : ""} onClick={() => setModeSaved("monat")}>Monat</button>
            </div>
          </div>
        </div>

        <div className={`cal-grid ${mode}`}>
          {WEEKDAYS.map((w, i) => (
            <div key={w} className="cal-weekday">
              {w}
              {mode === "woche" && <span className={dateKey(days[i]) === dateKey(today) ? "today" : ""}>{days[i].getDate()}</span>}
            </div>
          ))}
          {days.map((d) => {
            const k = dateKey(d);
            const items = byDay[k] || [];
            const outside = mode === "monat" && d.getMonth() !== cursor.getMonth();
            const past = d < today;
            const limit = mode === "monat" ? maxItems : Infinity;
            return (
              <div key={k} className={`cal-cell ${outside ? "outside" : ""} ${past ? "past" : ""} ${over === k ? "over" : ""}`} {...dropProps(d)}>
                {mode === "monat" && (
                  <div className="cal-daynum"><span className={k === dateKey(today) ? "today" : ""}>{d.getDate()}</span></div>
                )}
                <div className="cal-items">
                  {items.slice(0, limit).map((p) => (
                    <PostItem key={p.id} post={p} big={mode === "woche"} accounts={accounts} onOpen={() => setOpenPost({ id: p.id })} onRemove={() => remove(p)} onDragStart={onDragStart} onDragEnd={onDragEnd} />
                  ))}
                  {items.length > limit && (
                    <button className="cal-more" onClick={() => { setCursor(d); setModeSaved("woche"); }}>+{items.length - limit} weitere</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="cal-foot">
          <span><strong>{inRange}</strong> {inRange === 1 ? "Veröffentlichung" : "Veröffentlichungen"} {mode === "monat" ? "in diesem Monat" : "in dieser Woche"}</span>
          <span><Clock size={13} /> Zeiten in {TZ}</span>
          <span className="muted">Ziehen: auf einen anderen Tag = verschieben (Uhrzeit bleibt), nach rechts in „Nicht eingeplant“ = Termin entfernen.</span>
        </div>
      </div>

      <aside className={`cal-side card ${dragKind === "post" ? "drop-ready" : ""} ${overSide ? "drop-over" : ""}`} {...sideDrop}>
        {dragKind === "post" && (
          <div className="cal-side-drop"><Undo2 size={16} /> Hier ablegen, um den Termin zu entfernen</div>
        )}
        <div className="cal-side-head">
          <h2>Nicht eingeplant</h2>
          <span className="count">{unplanned.length}</span>
        </div>
        {connected.length > 1 && (
          <div className="segmented cal-missing">
            <button className={missingOn ? "" : "active"} onClick={() => setMissingOn(null)}>Ohne Termin</button>
            {connected.map((p) => <button key={p} className={missingOn === p ? "active" : ""} title={`Fehlt noch auf ${PLATFORM_NAME[p]}`} onClick={() => setMissingOn(p)}><PlatformIcon platform={p} size={18} /></button>)}
          </div>
        )}
        <p className="muted small">{missingOn ? `Freigegebene Clips, die auf ${PLATFORM_NAME[missingOn]} noch fehlen.` : "Freigegebene Clips ohne Termin."} Auf einen Tag im Kalender ziehen.</p>
        <div className="cal-side-list">
          {unplanned.length === 0 && <div className="empty-small">Alles eingeplant. Neue Clips in einem Job freigeben.</div>}
          {unplanned.map((c) => (
            <div
              key={`${c.job_id}-${c.clip_id}`}
              className="unplanned"
              draggable
              onDragStart={(e) => onDragStart(e, { type: "clip", job_id: c.job_id, clip_id: c.clip_id })}
              onDragEnd={onDragEnd}
              title="Auf einen Tag ziehen"
            >
              <GripVertical size={14} className="grip" />
              <img src={thumbUrl(c.job_id, c.clip_id)} alt="" loading="lazy" draggable={false} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
              <div className="unplanned-text">
                <span className="ellipsis2">{c.title || `Clip ${c.clip_id}`}</span>
                <span className="muted small ellipsis">{jobName[c.job_id] || c.job_id}{c.duration ? ` · ${Math.round(c.duration)} s` : ""}</span>
              </div>
              <button
                className="icon-btn sm"
                title="Termin wählen"
                onClick={() => plan(c, dateKey(addDays(today, 1)))}
              >
                <CalendarPlus size={14} />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {opened && (
        <PostDialog
          key={openPost.id}
          startWhen={openPost.when}
          more={((p) => { const c = p && clips.find((x) => x.job_id === p.job_id && x.clip_id === p.clip_id); return c && connected.some((x) => x !== p.platform && !c.taken.includes(x)) ? c : null; })(opened)}
          onMore={(c, date) => { closePost(); plan(c, date); }}
          post={opened}
          accounts={accounts}
          jobName={jobName}
          act={act}
          onClose={closePost}
        />
      )}
      {draft && <PlanDialog draft={draft} setDraft={setDraft} accounts={accounts} act={act} jobName={jobName} />}
    </div>
  );
}

function PostItem({ post, big, accounts, onOpen, onRemove, onDragStart, onDragEnd }) {
  const movable = editable(post, accounts);
  const cls = `cal-item ${post.platform} ${post.status === "geplant" ? "planned" : ""} ${isError(post) ? "error" : ""} ${post.status === "veröffentlicht" ? "done" : ""} ${big ? "big" : ""}`;
  return (
    <div
      role="button"
      tabIndex={0}
      className={cls}
      draggable={movable}
      onDragStart={movable ? (e) => onDragStart(e, { type: "post", id: post.id }) : undefined}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } if ((e.key === "Delete" || e.key === "Backspace") && movable) onRemove(); }}
      title={`${timeOf(post.scheduled_at)} · ${PLATFORM_NAME[post.platform]} · ${post.title || ""}${movable ? "\nZiehen zum Verschieben · Entf zum Entfernen" : ""}`}
    >
      <span className="cal-item-body">
        <span className="cal-item-line">
          {big && <PlatformIcon platform={post.platform} size={14} />}
          <span className="cal-time">{timeOf(post.scheduled_at)}</span>
          {!big && <span className="cal-title">{post.title || `Clip ${post.clip_id}`}</span>}
        </span>
        {big && <span className="cal-title two">{post.title || `Clip ${post.clip_id}`}</span>}
        {big && <PostBadge post={post} />}
      </span>
      {movable && (
        <button className="cal-x" title="Termin entfernen" onClick={(e) => { e.stopPropagation(); onRemove(); }}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

const askRemove = (post) => ask({
  title: "Termin entfernen?", ok: "Termin entfernen", cancel: "Behalten", danger: true,
  text: `„${post.title || `Clip ${post.clip_id}`}“, ${new Date(post.scheduled_at).toLocaleString("de-DE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} Uhr auf ${PLATFORM_NAME[post.platform]}. ${isRemoteYt(post)
    ? "Das Video bleibt privat in YouTube Studio und wird nicht veröffentlicht." : "Es wird nichts hochgeladen."}`,
});

function PostDialog({ post, accounts, startWhen, more, onMore, jobName, act, onClose }) {
  const [when, setWhen] = useState(startWhen || (post ? toLocalInput(post.scheduled_at) : ""));
  const [error, setError] = useState(null);
  if (!post) return null;
  const movable = editable(post, accounts);
  const remote = isRemoteYt(post);
  const studio = post.platform === "youtube" && post.remote_id ? `https://studio.youtube.com/video/${post.remote_id}/edit` : null;
  const run = async (fn, ok) => {
    setError(null);
    const failed = await act(fn, ok, true);
    if (failed) setError(failed); else onClose();
  };
  const dayOf = dateKey(new Date(Math.max(new Date(post.scheduled_at), Date.now())));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="row-gap">
            <PlatformIcon platform={post.platform} />
            <div>
              <strong>{post.title || `Clip ${post.clip_id}`}</strong>
              <a className="muted small post-job" href={`#/job/${encodeURIComponent(post.job_id)}`} title="Zum Video">{jobName[post.job_id] || post.job_id}</a>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <div className="post-detail">
          <img src={thumbUrl(post.job_id, post.clip_id)} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
          <div className="post-detail-info">
            <div><PostBadge post={post} /></div>
            <div className="muted">
              {new Date(post.scheduled_at).toLocaleString("de-DE", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} Uhr
              {" · "}{PLATFORM_NAME[post.platform]}
            </div>
            {post.error && <div className="error-text small">{post.error}</div>}
            <FolgeOffen post={post} act={act} />
            {movable && (
              <div className="field">
                <span>Termin</span>
                <div className="inline-form" style={{ marginTop: 0 }}>
                  <DateTimePicker value={when} onChange={setWhen} min={new Date().toLocaleDateString("sv-SE")} />
                  <button className="btn" disabled={when === toLocalInput(post.scheduled_at)} onClick={() => run(() => api.reschedulePost(post.id, when), "Termin geändert.")}>
                    <Clock size={14} />Verschieben
                  </button>
                </div>
              </div>
            )}
            {remote && !accounts?.youtube?.can_manage && (
              <div className="hint warn-hint">
                Dieses Video liegt schon geplant bei YouTube. Damit Cadence den Termin verschieben oder zurücknehmen kann,
                YouTube unter <a className="link inline" href="#/einstellungen?bereich=youtube">Einstellungen → YouTube</a> einmal <strong>neu verbinden</strong> (erweiterte Berechtigung).
                Alternativ direkt in YouTube Studio ändern.
              </div>
            )}
            {post.status === "im tiktok-postfach" && <div className="muted small">Der Entwurf liegt in deiner TikTok-App im Postfach. Dort Text einfügen und veröffentlichen. Oder poste ihn am PC, dann lass den Entwurf liegen.</div>}
            {["lädt hoch", "wird verarbeitet"].includes(post.status) && (
              <div className="muted small">Wird gerade hochgeladen bzw. verarbeitet – bitte kurz warten.</div>
            )}
          </div>
        </div>

        {error && <div className="banner error">{error}</div>}
        <div className="actions-end">
          {movable && <button className="btn danger push-left" onClick={async () => { if (await askRemove(post)) run(() => api.cancelPost(post.id), "Termin entfernt."); }}><Trash2 size={14} />Termin entfernen</button>}
          {more && <button className="btn ghost" onClick={() => onMore(more, dayOf)}><CalendarPlus size={14} />Weitere Plattform</button>}
          {studio && <a className="btn ghost" href={studio} target="_blank" rel="noreferrer"><ExternalLink size={14} />YouTube Studio</a>}
          {post.url && !studio && <a className="btn ghost" href={post.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Öffnen</a>}
          {byHand(post) && post.status !== "abgebrochen" && <button className="btn ghost" onClick={async () => { if (await ask({ title: "Eintrag entfernen?", ok: "Eintrag entfernen", danger: true, text: "Nur der Eintrag in Cadence verschwindet. Bei TikTok ändert sich nichts." })) run(() => api.cancelPost(post.id), "Eintrag entfernt."); }}><Undo2 size={14} />Doch nicht gepostet</button>}
          <TextKopieren post={post} />
          {canPostHere(post) && <PcPosten jobId={post.job_id} clipId={post.clip_id} title={post.title} onDone={() => run(async () => {})} />}
          <AlsEntwurf post={post} run={run} />
          {MOVABLE.includes(post.status) && !post.error?.includes("unaudited_client") && (
            <button className="btn primary" onClick={() => run(() => api.retryPost(post.id, true), "Wird jetzt hochgeladen.")}><Send size={14} />Jetzt hochladen</button>
          )}
        </div>
      </div>
    </div>
  );
}

function PlanDialog({ draft, setDraft, accounts, act, jobName }) {
  const { clip } = draft;
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const toggle = (p) => setDraft({ ...draft, platforms: draft.platforms.includes(p) ? draft.platforms.filter((x) => x !== p) : [...draft.platforms, p] });
  const submit = async () => {
    setBusy(true);
    setError(null);
    const failed = await act(() => api.createPost({ job_id: clip.job_id, clip_id: clip.clip_id, platforms: draft.platforms, scheduled_at: `${draft.date}T${draft.time}` }), "Eingeplant.", true);
    setBusy(false);
    if (failed) setError(failed); else setDraft(null);
  };
  return (
    <div className="modal-backdrop" onClick={() => setDraft(null)}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong>Clip einplanen</strong>
            <div className="muted small">{clip.title || `Clip ${clip.clip_id}`} · {jobName[clip.job_id] || clip.job_id}</div>
          </div>
          <button className="icon-btn" onClick={() => setDraft(null)} title="Schließen"><X size={16} /></button>
        </div>
        <div className="form-grid compact">
          <div className="field"><span>Datum</span><DatePicker value={draft.date} min={new Date().toLocaleDateString("sv-SE")} onChange={(date) => setDraft({ ...draft, date })} /></div>
          <div className="field"><span>Uhrzeit</span><TimePicker value={draft.time} onChange={(time) => setDraft({ ...draft, time })} /></div>
        </div>
        <div className="platform-pick">
          {PLATFORM_IDS.map((p) => [p, !accounts?.[p]?.connected || clip.taken.includes(p)]).map(([p, off]) => (
            <label key={p} className={`platform-option ${draft.platforms.includes(p) ? "active" : ""} ${off ? "disabled" : ""}`}>
              <input type="checkbox" disabled={off} checked={draft.platforms.includes(p)} onChange={() => toggle(p)} />
              <PlatformIcon platform={p} />
              <span>
                {PLATFORM_NAME[p]}
                <span className="muted small block">{clip.taken.includes(p) ? "Schon eingeplant" : accounts?.[p]?.connected ? "Verbunden" : "Nicht verbunden"}</span>
              </span>
            </label>
          ))}
        </div>
        {draft.platforms.includes("tiktok") && <TikTokHinweis settings={accounts.settings.tiktok} />}
        {draft.platforms.some((p) => p !== "youtube") && <p className="muted small">Zum Termin müssen PC und Cadence laufen.</p>}
        {error && <div className="banner error">{error}</div>}
        <div className="actions-end">
          <button className="btn ghost" onClick={() => setDraft(null)}>Abbrechen</button>
          <button className="btn primary" disabled={!draft.platforms.length || !draft.date || !draft.time || busy} onClick={submit}><CalendarPlus size={14} />Einplanen</button>
        </div>
      </div>
    </div>
  );
}
