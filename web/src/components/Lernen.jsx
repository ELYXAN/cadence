import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, ChevronDown, CircleAlert, ExternalLink, FlaskConical, Lightbulb, Loader2, Minus, RefreshCw, Sparkles, Trash2,
  TrendingDown, TrendingUp, X,
} from "lucide-react";
import { ask } from "../ask.js";
import { api } from "../api.js";
import { studioUrl } from "./ClipStudio.jsx";
import { toast } from "../toast.js";
import { Progress } from "./Status.jsx";

// Analyse: aus den eigenen Shorts lernen (cadence/lernen.py). Drei Bereiche: Was läuft · Vorschläge · Gelernt.
// Wie sicher eine Aussage ist, kommt immer vom Backend (gerechnet), nie von der KI.

const num = (n) => (n ?? 0).toLocaleString("de-DE");
const pct = (x) => `${Math.round(x * 100)} %`;
const day = (s) => new Date(s).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
const stamp = (s) => new Date(s).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const sec = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const STUFE = {
  deutlich: ["ok", "Deutlich"], tendenz: ["warn", "Tendenz"], offen: ["", "Kann Zufall sein"], vermutung: ["", "Vermutung der KI"],
};
function Stufe({ s }) {
  const [tone, label] = STUFE[s] || STUFE.offen;
  return <span className={`badge ${tone}`}><span className="dot" />{label}</span>;
}

export default function Lernen() {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("laeuft");
  const running = d?.status.running;
  const was = useRef(null);

  const load = useCallback(() => api.lernen().then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 1500 : 30000);
    return () => clearInterval(t);
  }, [load, running]);
  useEffect(() => {
    if (was.current && !running && d && !d.status.error) toast(was.current === "sync" ? "Zahlen sind aktuell" : "Neue Vorschläge sind da");
    was.current = running;
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn, ok) => {
    try { setD(await fn()); if (ok) toast(ok); } catch (e) { toast(e.message, "bad"); }
  };

  if (!d) return <div className="page">{error ? <div className="banner error">{error}</div> : <div className="skeleton hero-skeleton" />}</div>;
  const ready = d.verbunden && d.erlaubt;
  const active = d.regeln.filter((r) => r.aktiv).length;

  return (
    <div className="page">
      <header className="page-head row-between">
        <div>
          <h1>Analyse</h1>
          <p>Cadence wertet deine YouTube-Shorts aus und macht daraus Regeln für die nächsten Clips. Ziel: mehr Aufrufe und Zuschauer, die dranbleiben.</p>
        </div>
        {ready && (
          <div className="ln-sync">
            <button className="btn" disabled={!!running} onClick={() => act(() => api.lernenStart("sync"))}>
              {running === "sync" ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}Aktualisieren</button>
            <span className="muted small">{running ? d.status.stage || "Läuft …" : d.synced_at ? `${d.kanal?.title} · Stand ${stamp(d.synced_at)}` : "Noch nie geladen"}</span>
          </div>
        )}
      </header>

      {d.status.error && <div className="banner error"><CircleAlert size={15} />{d.status.error}</div>}
      {!ready && <Setup d={d} />}
      {ready && !d.synced_at && !running && (
        <div className="empty"><TrendingUp size={28} /><div>Noch keine Zahlen geladen.</div>
          <button className="btn primary" onClick={() => act(() => api.lernenStart("sync"))}><RefreshCw size={15} />Shorts jetzt laden</button></div>
      )}

      {(d.synced_at || active > 0) && (
        <>
          <Stats d={d} />
          {d.reif < d.solide && (
            <div className="ln-progress">
              <span className="small"><strong>{d.reif} von {d.solide} Shorts</strong> alt genug zum Vergleichen (mindestens {d.reif_tage} Tage). {d.reif < d.min ? `Ab ${d.min} gibt es erste Vorschläge.` : "Bis dahin sind Ergebnisse nur Hinweise."}</span>
              <Progress value={d.reif / d.solide} slim />
            </div>
          )}
          <div className="segmented ln-tabs">
            {[["laeuft", "Was läuft"], ["vorschlaege", `Vorschläge${d.vorschlaege.length ? ` (${d.vorschlaege.length})` : ""}`], ["gelernt", `Gelernt${active ? ` (${active})` : ""}`]].map(([id, l]) => (
              <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{l}</button>
            ))}
          </div>
          {tab === "laeuft" && <Running d={d} />}
          {tab === "vorschlaege" && <Proposals d={d} act={act} running={running} />}
          {tab === "gelernt" && <Learned d={d} act={act} reload={load} />}
        </>
      )}
    </div>
  );
}

function Setup({ d }) {
  return (
    <div className="card ln-setup">
      <strong>{d.verbunden ? "Es fehlt noch die Erlaubnis für deine Statistiken" : "Zuerst deinen YouTube-Kanal verbinden"}</strong>
      <ol>
        <li>In der <a className="link" href="https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com" target="_blank" rel="noreferrer">Google Cloud Console</a> im selben Projekt die „YouTube Analytics API“ aktivieren.</li>
        <li>Unter <a className="link" href="#/einstellungen?bereich=youtube">Einstellungen → YouTube</a> auf „{d.verbunden ? "Neu verbinden" : "Verbinden"}“ klicken, den richtigen Kanal wählen und alle Häkchen setzen.</li>
        <li>Hier auf „Aktualisieren“ klicken. Danach passiert das einmal am Tag von selbst, solange Cadence läuft.</li>
      </ol>
      <p className="muted small">Auch Shorts, die du ohne Cadence hochgeladen hast, zählen mit. Jeder Kanal wird getrennt ausgewertet, dein Testkanal verfälscht also nichts.</p>
    </div>
  );
}

function Stats({ d }) {
  const goal = d.einstellungen.ziel_woche;
  const items = [
    [`${d.woche} von ${goal}`, "Shorts in den letzten 7 Tagen", d.geplant ? `${d.geplant} für die nächsten 7 Tage geplant` : "nichts für die nächsten 7 Tage geplant"],
    [d.median === null ? "–" : num(d.median), "Aufrufe in den ersten 7 Tagen", "typischer Short (Median)"],
    [d.gesehen === null ? "–" : `${d.gesehen} %`, "vom Short angesehen", "typischer Short (Median)"],
    [num(d.abos), "neue Abos durch Shorts", "insgesamt"],
  ];
  return (
    <div className="stats">
      {items.map(([v, l, h]) => <div key={l} className="stat"><div><div className="stat-value">{v}</div><div className="stat-label">{l}</div><div className="stat-label">{h}</div></div></div>)}
    </div>
  );
}

// ---------------------------------------------------------------- Was läuft

function Running({ d }) {
  const [sort, setSort] = useState("wertung");
  const [open, setOpen] = useState(null);
  const [allC, setAllC] = useState(false);
  const videos = [...d.videos].sort((a, b) => (sort === "neu" ? b.published.localeCompare(a.published) : (b.wertung ?? -1) - (a.wertung ?? -1)));
  const rows = allC ? d.vergleich : d.vergleich.slice(0, 6);
  return (
    <>
      <section className="section">
        <div className="section-head"><h2>Was den Unterschied macht</h2></div>
        {rows.length === 0 ? <div className="empty-small">Noch zu wenige Shorts für einen Vergleich.</div> : (
          <div className="card ln-table-wrap">
            <table className="ln-table">
              <thead><tr><th>Merkmal</th><th>Aufrufe (7 Tage)</th><th>Angesehen</th><th>Shorts</th><th>Sicherheit</th></tr></thead>
              <tbody>
                {rows.map((c) => {
                  const up = c.wertung > c.wertung_rest;
                  const Icon = c.stufe === "offen" ? Minus : up ? TrendingUp : TrendingDown;
                  return (
                    <tr key={c.merkmal}>
                      <td><span className="ln-feature"><Icon size={15} className={c.stufe === "offen" ? "muted" : up ? "ok-text" : "bad-text"} /><span>{c.ja}<span className="muted small block">verglichen mit: {c.nein}</span></span></span></td>
                      <td>{num(c.aufrufe)} <span className="muted">statt {num(c.aufrufe_rest)}</span></td>
                      <td>{c.gesehen === null ? "–" : <>{c.gesehen} % <span className="muted">statt {c.gesehen_rest} %</span></>}</td>
                      <td>{c.n} <span className="muted">zu {c.n_rest}</span></td>
                      <td><Stufe s={c.stufe} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {d.vergleich.length > 6 && <button className="btn sm ghost" onClick={() => setAllC(!allC)}>{allC ? "Weniger" : `Alle ${d.vergleich.length} Merkmale`}</button>}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head"><h2>Deine Shorts</h2>
          <div className="segmented">
            <button className={sort === "wertung" ? "active" : ""} onClick={() => setSort("wertung")}>Beste zuerst</button>
            <button className={sort === "neu" ? "active" : ""} onClick={() => setSort("neu")}>Neueste zuerst</button>
          </div>
        </div>
        {videos.length === 0 && <div className="empty-small">Auf diesem Kanal gibt es noch keine öffentlichen Shorts.</div>}
        <div className="ln-list">
          {videos.map((v) => (
            <div key={v.id} className={`card ln-video ${open === v.id ? "open" : ""}`}>
              <button className="ln-row" onClick={() => setOpen(open === v.id ? null : v.id)} aria-expanded={open === v.id}>
                <span className="ln-score" title="Wertung 0–100 im Vergleich zu deinen anderen Shorts: 60 % Aufrufe, 40 % Zuschauerbindung">{v.wertung ?? "…"}</span>
                <span className="ln-title"><span className="ellipsis">{v.title}</span>
                  <span className="muted small">{day(v.published)} · {v.duration} s{v.wertung === null ? ` · sammelt noch (${Math.floor(v.alter)} von ${d.reif_tage} Tagen)` : ""}</span></span>
                <span className="ln-num">{num(v.d7)}<span className="muted small block">Aufrufe, 7 Tage</span></span>
                <span className="ln-num">{v.avg_pct == null ? "–" : `${Math.round(v.avg_pct)} %`}<span className="muted small block">angesehen</span></span>
                <span className="ln-num">{v.nach3 == null ? "–" : pct(v.nach3)}<span className="muted small block">nach 3 s dabei</span></span>
                <ChevronDown size={16} className="ln-chev" />
              </button>
              {open === v.id && <Detail v={v} median={d.kurve} />}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function Detail({ v, median }) {
  return (
    <div className="ln-detail">
      {v.kurve ? <Curve v={v} median={median} /> : <div className="empty-small">YouTube liefert für diesen Short noch keine Zuschauerkurve (zu wenige Aufrufe).</div>}
      <div className="ln-side">
        {v.absprung.length > 0 && (
          <div><strong className="small">Hier springen die meisten ab</strong>
            <ul className="ln-drops">
              {v.absprung.map((a) => <li key={a.von}><strong>{sec(a.von)}</strong> −{a.verlust} Punkte{a.text && <span className="muted block small">„{a.text}“</span>}</li>)}
            </ul></div>
        )}
        {v.caption && <div className="small"><strong>Caption:</strong> {v.caption.replaceAll("*", "")}</div>}
        <div className="muted small">{num(v.views)} Aufrufe insgesamt · {num(v.likes)} Likes · {num(v.comments)} Kommentare · {num(v.shares)} geteilt · {num(v.abos)} neue Abos</div>
        <div className="ln-links">
          <a className="btn sm" href={`https://youtube.com/shorts/${v.id}`} target="_blank" rel="noreferrer"><ExternalLink size={13} />Auf YouTube</a>
          {v.job_id && <a className="btn sm ghost" href={`#${studioUrl(v.job_id, v.clip_id)}`}>Im Clip-Studio</a>}
        </div>
      </div>
    </div>
  );
}

// Zuschauerkurve: dieser Short (hell) gegen den typischen Short des Kanals (grau); Punkte = größte Absprünge
const CW = 620, CH = 220, PL = 40, PR = 12, PT = 12, PB = 26;
function Curve({ v, median }) {
  const [at, setAt] = useState(null);
  const box = useRef(null);
  const k = v.kurve, n = k.length;
  const top = Math.max(1, Math.ceil(Math.max(...k, ...(median || [])) * 4) / 4);
  const x = (i, len = n) => PL + ((i + 1) / len) * (CW - PL - PR);
  const y = (r) => PT + (1 - r / top) * (CH - PT - PB);
  const path = (a) => a.map((r, i) => `${i ? "L" : "M"}${x(i, a.length).toFixed(1)},${y(r).toFixed(1)}`).join("");
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * CW;
    setAt(Math.min(n - 1, Math.max(0, Math.round(((px - PL) / (CW - PL - PR)) * n) - 1)));
  };
  const t = at === null ? 0 : ((at + 1) / n) * v.duration;
  const text = at === null ? "" : (v.worte || []).filter(([s]) => s >= t - 1.2 && s < t + 1.2).map(([, w]) => w).join(" ");
  const grid = [0, 0.5, 1].filter((g) => g <= top);
  return (
    <figure className="ln-curve">
      <figcaption className="small"><span className="ln-key"><i />dieser Short</span>{median && <span className="ln-key med"><i />dein typischer Short</span>}</figcaption>
      <div className="ln-plot">
        <svg ref={box} viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label={`Zuschauerkurve: am Ende noch ${pct(k[n - 1])} dabei`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
          {grid.map((g) => <g key={g}><line x1={PL} x2={CW - PR} y1={y(g)} y2={y(g)} className="ln-grid" /><text x={PL - 6} y={y(g) + 4} textAnchor="end">{pct(g)}</text></g>)}
          {[0, 0.25, 0.5, 0.75, 1].map((g) => <text key={g} x={PL + g * (CW - PL - PR)} y={CH - 6} textAnchor={g === 1 ? "end" : g ? "middle" : "start"}>{sec(g * v.duration)}</text>)}
          {median && <path d={path(median)} className="ln-line med" />}
          <path d={path(k)} className="ln-line" />
          {v.absprung.map((a) => { const i = Math.max(0, Math.round((a.von / v.duration) * n) - 1); return <circle key={a.von} cx={x(i)} cy={y(k[i])} r="5" className="ln-dot" />; })}
          {at !== null && <><line x1={x(at)} x2={x(at)} y1={PT} y2={CH - PB} className="ln-cross" /><circle cx={x(at)} cy={y(k[at])} r="4" className="ln-pt" /></>}
        </svg>
        {at !== null && (
          <div className="ln-tip" style={x(at) > CW / 2 ? { right: `${(1 - x(at) / CW) * 100 + 2}%` } : { left: `${(x(at) / CW) * 100 + 2}%` }}>
            <strong>{pct(k[at])} dabei</strong> bei {sec(t)}{median && <span className="muted block">typisch: {pct(median[Math.min(median.length - 1, at)])}</span>}
            {text && <span className="block">„{text}“</span>}
          </div>
        )}
      </div>
    </figure>
  );
}

// ---------------------------------------------------------------- Vorschläge

function Proposals({ d, act, running }) {
  const a = d.analyse;
  return (
    <section className="section">
      <div className="section-head"><h2>Vorschläge für die nächsten Shorts</h2>
        <button className="btn" disabled={!!running || d.reif < d.min} onClick={() => act(() => api.lernenStart("analyse"))} title={d.reif < d.min ? `Braucht mindestens ${d.min} Shorts, die ${d.reif_tage} Tage alt sind` : ""}>
          {running === "analyse" ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}{a ? "Neu auswerten" : "Jetzt auswerten"}</button>
      </div>
      {a && (
        <div className="card ln-summary">
          <p>{a.text}</p>
          <span className="muted small">KI-Auswertung vom {stamp(a.at)} über {a.shorts} Shorts</span>
        </div>
      )}
      {d.vorschlaege.length === 0 && (
        <div className="empty"><Lightbulb size={26} /><div>{d.reif < d.min ? `Ab ${d.min} Shorts, die ${d.reif_tage} Tage alt sind, macht die KI hier Vorschläge.` : a ? "Alle Vorschläge bearbeitet. Neue kommen, sobald genug neue Shorts ausgewertet sind." : "Noch keine Auswertung."}</div></div>
      )}
      <div className="ln-cards">
        {d.vorschlaege.map((s) => <Proposal key={s.id} s={s} d={d} act={act} />)}
      </div>
      {a?.ideen?.length > 0 && (
        <div className="card ln-ideas"><strong>Ideen für die nächsten Shorts</strong><ul>{a.ideen.map((i) => <li key={i}>{i}</li>)}</ul></div>
      )}
    </section>
  );
}

function Proposal({ s, d, act }) {
  const [text, setText] = useState(s.text);
  const refs = s.videos.map((id) => d.videos.find((v) => v.id === id)).filter(Boolean);
  return (
    <div className="card ln-card">
      <div className="row-between"><strong>{s.titel}</strong><span className="muted small">{d.bereiche[s.bereich]}</span></div>
      <div className="ln-badges"><Stufe s={s.stufe} />
        <span className="muted small">{s.n_rest != null ? `${s.n} gegen ${s.n_rest} Shorts verglichen` : `gestützt auf ${s.n} ${s.n === 1 ? "Short" : "Shorts"}`}</span>
        {s.test && <span className="badge info"><FlaskConical size={12} />Als Test, etwa bei jedem zweiten Clip</span>}</div>
      <p className="small">{s.warum}</p>
      <label className="field"><span>{s.manuell ? "Merksatz für dich" : "Regel für die KI"} <em>– du kannst sie anpassen</em></span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {refs.length > 0 && <div className="muted small">Belege: {refs.map((v, i) => <span key={v.id}>{i > 0 && ", "}<a className="link" href={`https://youtube.com/shorts/${v.id}`} target="_blank" rel="noreferrer">{v.title.replace(/#\S+/g, "").trim()}</a></span>)}</div>}
      <div className="actions-end">
        <button className="btn ghost" onClick={() => act(() => api.lernenVorschlag(s.id, false), "Abgelehnt – kommt nicht wieder")}><X size={15} />Ablehnen</button>
        <button className="btn primary" disabled={!text.trim()} onClick={() => act(() => api.lernenVorschlag(s.id, true, text), s.manuell ? "Gemerkt – das stellst du selbst ein" : "Gilt ab jetzt für neue Clips")}><Check size={15} />Übernehmen</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Gelernt

const WIRKUNG = {
  hilft: ["ok", "Hilft"], schadet: ["bad", "Schadet eher"], unklar: ["", "Kein klarer Unterschied"], sammelt: ["info", "Wird noch geprüft"],
};

function Learned({ d, act, reload }) {
  const s = d.einstellungen;
  const set = (patch) => api.saveSettings({ lernen: patch }).then(reload).catch((e) => toast(e.message, "bad"));
  return (
    <section className="section">
      <div className="section-head"><h2>Regeln, die Cadence anwendet</h2></div>
      <p className="muted small">Aktive Regeln gelten bei neuen Videos für die Suche nach den besten Stellen und bei allen neuen KI-Ideen für Captions und Titel. Bestehende Clips ändern sich nicht.</p>
      {d.regeln.length === 0 && <div className="empty"><Lightbulb size={26} /><div>Noch keine Regeln. Übernimm einen Vorschlag, dann steht er hier.</div></div>}
      <div className="ln-cards one">
        {d.regeln.map((r) => {
          const w = r.wirkung, [tone, label] = WIRKUNG[w.stand];
          return (
            <div key={r.id} className={`card ln-card ${r.aktiv ? "" : "off"}`}>
              <div className="row-between">
                <label className="ln-toggle"><input type="checkbox" className="switch" checked={r.aktiv} onChange={(e) => act(() => api.lernenRegel(r.id, { aktiv: e.target.checked }))} /><strong>{r.titel}</strong></label>
                <button className="icon-btn sm danger" title="Regel löschen" onClick={async () => { if (await ask({ title: `Regel „${r.titel}“ löschen?`, ok: "Löschen", danger: true })) act(() => api.lernenRegelWeg(r.id), "Regel gelöscht"); }}><Trash2 size={14} /></button>
              </div>
              <p>{r.text}</p>
              <div className="ln-badges">
                <span className={`badge ${tone}`}><span className="dot" />{label}</span>
                <span className="muted small">{d.bereiche[r.bereich]}{r.manuell ? " (stellst du selbst ein)" : ""} · seit {day(r.seit)} · {w.stand === "sammelt"
                  ? r.test || r.manuell ? `braucht je 5 Shorts mit und ohne (bisher ${w.n} und ${w.n_rest})` : `${Math.min(w.n, 5)} von 5 Shorts mit der Regel ausgewertet`
                  : `${num(w.aufrufe)} statt ${num(w.aufrufe_rest)} Aufrufe in 7 Tagen (${w.n} gegen ${w.n_rest} Shorts)`}</span>
              </div>
              {w.stand === "schadet" && r.aktiv && <div className="hint warn-hint">Shorts mit dieser Regel laufen schlechter. Schalte sie am besten aus.</div>}
            </div>
          );
        })}
      </div>
      <div className="card ln-settings">
        <label className="switch-row compact"><input type="checkbox" className="switch" checked={s.auto} onChange={(e) => set({ auto: e.target.checked })} />
          <span><strong>Automatisch neu auswerten</strong><span className="muted small block">Sobald 5 neue Shorts alt genug sind, sucht die KI neue Vorschläge. Übernommen wird nur, was du anklickst.</span></span></label>
        <label className="field ln-goal"><span>Ziel: Shorts pro Woche</span>
          <input type="number" min="1" max="50" defaultValue={s.ziel_woche} onBlur={(e) => { const v = Math.round(+e.target.value); if (v >= 1 && v <= 50 && v !== s.ziel_woche) set({ ziel_woche: v }); }} /></label>
      </div>
    </section>
  );
}
