import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { studioUrl } from "../ClipStudio.jsx";
import Curve from "./Curve.jsx";
import { VideoHerkunft } from "./Signale.jsx";
import { ARTEN, Thumb, day, kurz, num, pct, plain, proz, sec, std, url, useWidth } from "./teile.jsx";

// Alle Videos: Karte (Reichweite gegen Zuschauerbindung) und Liste mit Zuschauerkurve

const SORT = { wertung: ["Beste", (a, b) => (b.wertung ?? -1) - (a.wertung ?? -1)], neu: ["Neueste", (a, b) => b.published.localeCompare(a.published)], views: ["Meiste Aufrufe", (a, b) => b.views - a.views], zeit: ["Meiste Wiedergabezeit", (a, b) => (b.minuten || 0) - (a.minuten || 0)] };

export default function Videos({ d, focus, show }) {
  const both = Object.keys(ARTEN).every((a) => d.videos.some((v) => v.art === a));
  const [art, setArt] = useState("alles");
  const [sort, setSort] = useState("wertung");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(focus);
  const [n, setN] = useState(20);
  const inArt = useMemo(() => d.videos.filter((v) => art === "alles" || v.art === art), [d.videos, art]);
  const list = useMemo(() => inArt.filter((v) => v.title.toLowerCase().includes(q.trim().toLowerCase())).sort(SORT[sort][1]), [inArt, q, sort]);
  useEffect(() => { // aus Übersicht oder Karte angeklickt: Video aufklappen und hinscrollen
    if (!focus) return;
    setArt("alles"); setQ(""); setSort("wertung"); setOpen(focus);
    setN((x) => Math.max(x, [...d.videos].sort(SORT.wertung[1]).findIndex((v) => v.id === focus) + 5));
    const t = setTimeout(() => document.getElementById(`v-${focus}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
    return () => clearTimeout(t);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d.videos.length) return <div className="empty">Auf diesem Kanal gibt es noch keine öffentlichen Videos oder Shorts.</div>;
  return (
    <div className="an-dash">
      <div className="an-filter">
        {both && <div className="segmented">{[["alles", "Alles"], ...Object.entries(ARTEN)].map(([id, l]) => <button key={id} className={art === id ? "active" : ""} onClick={() => setArt(id)}>{l}</button>)}</div>}
        <div className="segmented">{Object.entries(SORT).map(([id, [l]]) => <button key={id} className={sort === id ? "active" : ""} onClick={() => setSort(id)}>{l}</button>)}</div>
        <label className="an-search push"><Search size={14} /><input value={q} onChange={(e) => { setQ(e.target.value); setN(20); }} placeholder={`${num(inArt.length)} Videos durchsuchen`} /></label>
      </div>
      <Karte videos={inArt} both={both && art === "alles"} pick={show} />
      <div className="ln-list">
        {list.length === 0 && <div className="empty-small">Nichts gefunden.</div>}
        {list.slice(0, n).map((v) => (
          <div key={v.id} id={`v-${v.id}`} className={`card ln-video ${open === v.id ? "open" : ""}`}>
            <button className="ln-row an-row" onClick={() => setOpen(open === v.id ? null : v.id)} aria-expanded={open === v.id}>
              <Thumb v={v} />
              <span className="ln-title"><span className="ellipsis">{plain(v.title)}</span>
                <span className="muted small">{day(v.published)}{both && ` · ${v.art === "shorts" ? "Short" : "Video"}`}{v.wertung === null ? ` · sammelt noch (${Math.floor(v.alter)} von ${d.reif_tage} Tagen)` : ""}</span></span>
              <span className="ln-num">{num(v.views)}<span className="muted small block">Aufrufe</span></span>
              <span className="ln-num">{std(v.minuten)}<span className="muted small block">Wiedergabezeit</span></span>
              <span className="ln-num">{v.avg_sec == null ? "–" : sec(v.avg_sec)}<span className="muted small block">{v.avg_pct == null ? "angesehen" : `${Math.round(v.avg_pct)} % gesehen`}</span></span>
              <span className="ln-num">{v.abos > 0 ? `+${num(v.abos)}` : "0"}<span className="muted small block">Abos</span></span>
              <Wertung w={v.wertung} />
              <ChevronDown size={16} className="ln-chev" />
            </button>
            {open === v.id && <Detail v={v} median={d.kurven[v.art]} />}
          </div>
        ))}
        {list.length > n && <button className="btn an-more" onClick={() => setN(n + 30)}>Mehr anzeigen ({num(list.length - n)})</button>}
      </div>
    </div>
  );
}

function Wertung({ w }) {
  return (
    <span className="an-ring" title="Wertung 0 bis 100 im Vergleich zu deinen anderen Videos dieser Art: 60 % Aufrufe der ersten 7 Tage, 40 % Zuschauerbindung">
      <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" />{w != null && <circle cx="20" cy="20" r="17" className="on" pathLength="100" strokeDasharray={`${w} 100`} />}</svg><b>{w ?? "…"}</b>
    </span>
  );
}

function Detail({ v, median }) {
  return (
    <><div className="ln-detail">
      {v.kurve ? <Curve v={v} median={median} /> : <div className="empty-small">YouTube liefert für dieses Video keine Zuschauerkurve (zu wenige Aufrufe in den ersten 90 Tagen).</div>}
      <div className="ln-side">
        <div className="an-facts">
          {[[num(v.d7), "Aufrufe in den ersten 7 Tagen"], [v.dabei == null ? "–" : pct(v.dabei), `nach ${v.art === "video" ? 30 : 3} s noch dabei`], [num(v.likes), "Likes"], [num(v.comments), "Kommentare"],
            ...(v.imp >= 100 ? [[num(v.imp), "mal angezeigt (90 Tage)"], [proz(v.ctr), "Klickrate (90 Tage)"]] : [])].map(([a, b]) => <div key={b}><strong>{a}</strong><span className="muted small">{b}</span></div>)}
        </div>
        {v.absprung.length > 0 && (
          <div><strong className="small">Hier springen die meisten ab</strong>
            <ul className="ln-drops">{v.absprung.map((a) => <li key={a.von}><strong>{sec(a.von)}</strong> −{a.verlust} Punkte{a.text && <span className="muted block small">„{a.text}“</span>}</li>)}</ul></div>
        )}
        {v.stellen.length > 0 && (
          <div><strong className="small">Beliebte Stellen, gut für Shorts</strong>
            <ul className="ln-drops">{v.stellen.map((s) => <li key={s.von}><a className="link inline" href={url(v, s.von)} target="_blank" rel="noreferrer">{sec(s.von)}</a> <span className="muted small">{s.mehr} % öfter gesehen als drumherum</span></li>)}</ul></div>
        )}
        {v.caption && <div className="small"><strong>Caption:</strong> {v.caption.replaceAll("*", "")}</div>}
        <div className="ln-links">
          <a className="btn sm" href={url(v)} target="_blank" rel="noreferrer"><ExternalLink size={13} />Auf YouTube</a>
          {v.job_id && <a className="btn sm ghost" href={`#${studioUrl(v.job_id, v.clip_id)}`}>Im Clip-Studio</a>}
        </div>
      </div>
    </div>
    <VideoHerkunft v={v} /></>
  );
}

// Jeder Punkt ein Video: rechts bleiben Zuschauer länger dran als bei ähnlich langen Videos auf YouTube, oben viele Aufrufe
const H = 356, L = 56, R = 16, T = 30, B = 40;
function Karte({ videos, both, pick }) {
  const [ref, W] = useWidth();
  const [at, setAt] = useState(null);
  const pts = useMemo(() => videos.filter((v) => v.relativ != null && v.views > 0), [videos]);
  if (pts.length < 5) return null;
  const top = Math.ceil(Math.log10(Math.max(...pts.map((v) => v.views), 100))), low = Math.floor(Math.log10(Math.min(...pts.map((v) => v.views))));
  const sorted = pts.map((v) => v.views).sort((a, b) => a - b), mid = sorted[Math.floor(sorted.length / 2)];
  const x = (r) => L + r * (W - L - R), y = (n) => T + (1 - (Math.log10(n) - low) / (top - low || 1)) * (H - T - B);
  const move = (e) => { // nächster Punkt, damit man kleine Punkte nicht genau treffen muss
    const r = ref.current.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, dist = 32 ** 2;
    for (const v of pts) { const q = (x(v.relativ) - mx) ** 2 + (y(v.views) - my) ** 2; if (q < dist) { dist = q; best = v; } }
    setAt(best);
  };
  const lab = [["Viel geklickt, schnell weg", L + 10, T + 16, "start"], ["Deine Hits", W - R - 10, T + 16, "end"], ["Unterschätzt: gut, aber kaum gesehen", W - R - 10, H - B - 10, "end"]];
  return (
    <section className="card an-card">
      <header><h2>Jedes Video auf einen Blick</h2>{both && <span className="an-legend small muted">{Object.entries(ARTEN).map(([a, l]) => <span key={a}><i className={`dot ${a}`} />{l}</span>)}</span>}</header>
      <div className="an-chart" ref={ref}>
        {W > 0 && (
          <svg width={W} height={H} role="img" aria-label="Aufrufe gegen Zuschauerbindung, je Video ein Punkt. Alle Werte stehen in der Liste darunter." style={{ cursor: at ? "pointer" : "default" }}
            onPointerMove={move} onPointerLeave={() => setAt(null)} onClick={() => at && pick(at.id)}>
            <rect x={x(0.5)} y={T} width={W - R - x(0.5)} height={y(mid) - T} className="an-q hit" /><rect x={x(0.5)} y={y(mid)} width={W - R - x(0.5)} height={H - B - y(mid)} className="an-q chance" />
            {Array.from({ length: top - low + 1 }, (_, i) => 10 ** (low + i)).map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="ln-grid" /><text x={L - 10} y={y(t) + 4} textAnchor="end">{kurz(t)}</text></g>)}
            <line x1={x(0.5)} x2={x(0.5)} y1={T} y2={H - B} className="an-zero" /><line x1={L} x2={W - R} y1={y(mid)} y2={y(mid)} className="an-zero" />
            {pts.map((v) => <circle key={v.id} cx={x(v.relativ)} cy={y(v.views)} r="5" className={`an-dot ${v.art}`} />)}
            {lab.map(([t, a, b, c]) => <text key={t} x={a} y={b} textAnchor={c} className="an-qt">{t}</text>)}
            <text x={L - 10} y={11} textAnchor="end">Aufrufe</text><text x={L} y={H - 10}>← springen früher ab</text><text x={x(0.5)} y={H - 10} textAnchor="middle">wie ähnlich lange Videos</text><text x={W - R} y={H - 10} textAnchor="end">bleiben länger dran →</text>
            {at && <circle cx={x(at.relativ)} cy={y(at.views)} r="8" className="an-sel" />}
          </svg>
        )}
        {at && (
          <div className="an-tip an-tipv" style={{ ...(x(at.relativ) > W / 2 ? { right: W - x(at.relativ) + 16 } : { left: x(at.relativ) + 16 }), top: Math.min(Math.max(y(at.views) - 50, 4), H - 150) }}>
            <Thumb v={at} /><strong>{num(at.views)} Aufrufe</strong><span>{plain(at.title)}</span>
            <span className="muted">{std(at.minuten)} Wiedergabezeit</span><span className="muted">{day(at.published)}{at.avg_pct != null && ` · ${Math.round(at.avg_pct)} % gesehen`}</span>
          </div>
        )}
      </div>
    </section>
  );
}
