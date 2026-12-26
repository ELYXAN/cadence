import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { Empfohlen, Klickrate } from "./Signale.jsx";
import { ARTEN, Bars, Columns, Leer, Thumb, day, kurz, num, pct, plain, sec, std, useWidth } from "./teile.jsx";

// Dashboard: Kennzahlen, Verlauf und Zuschauer. Zeitraum und Art gelten für alles darunter. Daten: kanalcheck.audience

const DAY = 864e5;
const RANGE = [["28", "28 Tage", 28], ["90", "90 Tage", 90], ["365", "12 Monate", 364], ["alles", "Gesamt", null]];
const KPI = [
  ["views", "Aufrufe", (d) => d[0], num, kurz],
  ["zeit", "Wiedergabezeit", (d) => d[1] / 60, (x) => `${num(x)} Std.`, (x) => `${kurz(x)} Std.`],
  ["abos", "Neue Abos", (d) => d[2], (x) => `${x > 0 ? "+" : ""}${num(x)}`, kurz],
  ["dauer", "Im Schnitt gesehen", (d) => (d[0] ? (d[1] * 60) / d[0] : null), (x) => sec(x ?? 0), sec],
  ["aktiv", "Likes, Kommentare, Teilen", (d) => d[3], num, kurz],
];
const WOCHE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** Tageszahlen zu Punkten zusammenfassen: Tage, Wochen (12 Monate) oder Monate (Gesamt). */
function buckets(sum, from, to, range) {
  const out = [];
  if (range === "alles") {
    for (let t = new Date(iso(from).slice(0, 8) + "01"); +t <= to; t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1))) {
      const next = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
      out.push({ a: +t, b: Math.min(next - DAY, to), label: t.toLocaleDateString("de-DE", { month: "short", year: "numeric", timeZone: "UTC" }) });
    }
  } else {
    const step = range === "365" ? 7 : 1;
    for (let t = from; t <= to; t += step * DAY) {
      const f = (x) => new Date(x).toLocaleDateString("de-DE", { day: "numeric", month: "short", timeZone: "UTC" });
      out.push({ a: t, b: t + (step - 1) * DAY, label: step === 1 ? f(t) : `${f(t)} bis ${f(t + 6 * DAY)}` });
    }
  }
  return out.map((x) => ({ ...x, d: sum(x.a, x.b) }));
}

export default function Uebersicht({ d, z, show, toReport, toRules, start }) {
  const has = useMemo(() => Object.fromEntries(["video", "shorts"].map((a) => [a, z.tage[a].reduce((s, x) => s + x[1], 0)])), [z]);
  const both = has.video > 0 && has.shorts >= 50;
  const [art, setArt] = useState("alles");
  const [range, setRange] = useState(() => { // kürzester Zeitraum, in dem auch etwas passiert
    const end = Date.parse(z.bis);
    const views = (n) => ["video", "shorts"].flatMap((a) => z.tage[a]).reduce((s, x) => s + (Date.parse(x[0]) > end - n * DAY ? x[1] : 0), 0);
    return RANGE.find(([, , n]) => n && views(n) >= 300)?.[0] || "alles";
  });
  const [kpi, setKpi] = useState("views");
  const arts = useMemo(() => (art === "alles" ? ["video", "shorts"] : [art]), [art]);

  const v = useMemo(() => {
    const map = new Map();
    for (const a of arts) for (const [t, ...x] of z.tage[a]) { const k = Date.parse(t), o = map.get(k); map.set(k, o ? o.map((y, i) => y + x[i]) : x); }
    const sum = (a, b) => { const o = [0, 0, 0, 0]; for (let t = a; t <= b; t += DAY) { const x = map.get(t); if (x) x.forEach((y, i) => { o[i] += y; }); } return o; };
    const to = Date.parse(z.bis), n = RANGE.find((r) => r[0] === range)[2];
    const from = n ? to - (n - 1) * DAY : Date.parse(z.von);
    const now = buckets(sum, from, to, range);
    const prev = n && from - n * DAY >= Date.parse(z.von) ? buckets(sum, from - n * DAY, from - DAY, range) : null;
    const week = WOCHE.map((name) => ({ name, s: 0, n: 0 }));
    for (let t = from; t <= to; t += DAY) { const w = week[(new Date(t).getUTCDay() + 6) % 7]; w.s += map.get(t)?.[0] || 0; w.n += 1; }
    return { now, prev, all: sum(from, to), before: prev && sum(from - n * DAY, from - DAY), week, from, to };
  }, [z, arts, range]);

  const s = z.zeitraum[range];
  const split = (list) => list.map((x) => ({ name: x.name, wert: arts.reduce((a, k) => a + x[k], 0) })).filter((x) => x.wert).sort((a, b) => b.wert - a.wert);
  // Prozente je Art, gewichtet nach den Aufrufen der Art
  const people = (p) => {
    const w = Object.fromEntries(arts.map((a) => [a, Object.keys(p[a]).length ? z.tage[a].reduce((x, t) => x + (Date.parse(t[0]) >= v.from ? t[1] : 0), 0) : 0]));
    const sum = w.video + w.shorts || w.video || w.shorts, out = {};
    if (sum) for (const a of arts) for (const [k, x] of Object.entries(p[a])) out[k] = (out[k] || 0) + (x * w[a]) / sum;
    return out;
  };
  const age = people(s.alter), sex = people(s.geschlecht), abo = split(s.abo), aboSum = abo.reduce((a, x) => a + x.wert, 0);
  const byId = useMemo(() => Object.fromEntries(d.videos.map((x) => [x.id, x])), [d.videos]);
  const by = kpi === "zeit" ? "minuten" : "aufrufe"; // die Liste folgt der gewählten Kennzahl
  const top = (range === "alles" ? d.videos.filter((x) => arts.includes(x.art)).map((x) => ({ id: x.id, aufrufe: x.views, minuten: x.minuten || 0, abos: x.abos })) : arts.flatMap((a) => s.top[a]))
    .filter((x) => byId[x.id]).sort((a, b) => b[by] - a[by]).slice(0, 6);
  const search = arts.flatMap((a) => s.suche[a]).sort((a, b) => b.aufrufe - a.aufrufe).map((x) => ({ name: x.name, wert: x.aufrufe }));
  const land = useMemo(() => { const n = new Intl.DisplayNames(["de"], { type: "region", style: "short" }); return (c) => { try { return n.of(c); } catch { return c; } }; }, []);
  const active = KPI.find((k) => k[0] === kpi);

  return (
    <div className="an-dash">
      {d.neues && <Neues items={d.neues} byId={byId} show={show} toRules={toRules} />}
      <div className="an-filter">
        <div className="segmented">{RANGE.map(([id, l]) => <button key={id} className={range === id ? "active" : ""} aria-pressed={range === id} onClick={() => setRange(id)}>{l}</button>)}</div>
        {both && <div className="segmented">{[["alles", "Alles"], ...Object.entries(ARTEN)].map(([id, l]) => <button key={id} className={art === id ? "active" : ""} aria-pressed={art === id} onClick={() => setArt(id)}>{l}</button>)}</div>}
        <span className="muted small push" title="Zahlen von YouTube, mit etwa zwei Tagen Verzug. Aufrufe von nicht gelisteten und gelöschten Videos sind dabei.">{day(v.from)} bis {day(v.to)}{d.streams > 0 && ` · ohne ${num(d.streams)} Livestreams`}</span>
      </div>

      <section className="card an-main">
        <div className="an-kpis">
          {KPI.map(([id, label, get, fmt]) => {
            const x = get(v.all), y = v.before && get(v.before), diff = y > 0 && x >= 0 ? x / y - 1 : null;
            return (
              <button key={id} className={kpi === id ? "active" : ""} aria-pressed={kpi === id} onClick={() => setKpi(id)}>
                <span className="an-kl">{label}</span>
                <span className="an-kv">{fmt(x)}</span>
                <span className={`an-kd ${diff === null || Math.abs(diff) < 0.005 ? "" : diff > 0 ? "up" : "down"}`} title={y != null ? `Zeitraum davor: ${fmt(y)}` : ""}>
                  {diff === null ? <>&nbsp;</> : <>{diff >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{diff > 9.99 ? `${Math.round(diff + 1)}-mal so viel` : `${Math.abs(Math.round(diff * 100))} %`}</>}
                </span>
                <Spark values={v.now.map((b) => get(b.d) ?? 0)} />
              </button>
            );
          })}
        </div>
        <Verlauf now={v.now} prev={v.prev} kpi={active} videos={d.videos.filter((x) => arts.includes(x.art))} />
      </section>

      <button className="card an-ki" onClick={d.bericht ? toReport : start} disabled={!d.bericht && !!d.status.running}>
        <Sparkles size={17} />
        <span className="an-clamp">{d.bericht ? d.bericht.fazit : "Die KI hat deinen Kanal noch nicht ausgewertet. Sie sagt dir, was funktioniert hat, was dich bremst und was du als Nächstes machen kannst."}</span>
        <span className="an-go">{d.bericht ? "Auswertung lesen" : "Jetzt auswerten"}<ArrowRight size={14} /></span>
      </button>

      <div className="an-grid">
        <Card title={by === "minuten" ? "Meiste Wiedergabezeit" : "Meistgesehen"} wide>
          {top.length === 0 ? <Leer /> : <div className="an-top">{top.map((x, i) => (
            <button key={x.id} onClick={() => show(x.id)}>
              <span className="an-rank">{i + 1}</span><Thumb v={byId[x.id]} />
              <span className="an-tt"><span className="ellipsis">{plain(byId[x.id].title)}</span><i><b style={{ width: `${(x[by] / top[0][by]) * 100}%` }} /></i></span>
              <span className="an-tn">{by === "minuten" ? std(x.minuten) : num(x.aufrufe)}<small>{x.abos > 0 ? `+${num(x.abos)} Abos` : day(byId[x.id].published)}</small></span>
            </button>
          ))}</div>}
        </Card>
        <Card title="So finden dich die Leute" mid><Bars items={split(s.herkunft)} /></Card>
        <Card title="Klickrate der Vorschaubilder" mid><Klickrate r={z.reichweite} arts={arts} from={v.from} videos={d.videos} show={show} /></Card>
        <Card title="Neben diesen Videos wirst du empfohlen" note="Aufrufe" wide><Empfohlen items={arts.includes("video") ? s.empfohlen : []} show={show} /></Card>
        <Card title="Danach suchen sie"><Bars items={search} anteil={false} /></Card>
        <Card title="Länder"><Bars items={split(s.laender).map((x) => ({ ...x, name: land(x.name) }))} /></Card>
        <Card title="Geräte"><Bars items={split(s.geraete)} />
          {aboSum > 0 && <div className="an-split"><strong className="small">Mit und ohne Abo</strong>
            <i>{abo.map((x) => <b key={x.name} className={x.name} style={{ flexGrow: x.wert }} />)}</i>
            <span className="muted small">{["neu", "abo"].filter((n) => abo.some((x) => x.name === n)).map((n) => `${pct(abo.find((x) => x.name === n).wert / aboSum)} ${n === "neu" ? "ohne Abo" : "mit Abo"}`).join(" · ")}</span></div>}
        </Card>
        <Card title="Alter" mid note={Object.keys(sex).length ? [["male", "männlich"], ["female", "weiblich"]].filter(([k]) => sex[k]).map(([k, l]) => `${pct(sex[k])} ${l}`).join(" · ") : ""}>
          <Columns items={Object.entries(age).filter(([, x]) => x >= 0.005).sort().map(([name, wert]) => ({ name, wert, text: pct(wert) }))} />
        </Card>
        <Card title="An welchen Tagen geschaut wird" note="Aufrufe im Schnitt" wide><Columns items={v.week.map((w) => ({ name: w.name, wert: w.n ? w.s / w.n : 0, text: kurz(Math.round((w.n ? w.s / w.n : 0) * 10) / 10) }))} /></Card>
      </div>
    </div>
  );
}

/** Auffälliges der letzten Tage (cadence/neuigkeiten.py). Ist nichts, reicht eine Zeile. */
function Neues({ items, byId, show, toRules }) {
  if (!items.length) return <div className="an-ruhig muted small"><Check size={14} />Nichts Auffälliges in den letzten Tagen, alles läuft wie üblich.</div>;
  return (
    <section className="an-neues" aria-label="Was ist neu">
      <h2>Was ist neu</h2>
      <div>{items.map((x, i) => {
        const v = x.video && byId[x.video], open = v ? () => show(v.id) : x.regel ? toRules : null, Tag = open ? "button" : "div", Icon = x.ton === "gut" ? TrendingUp : TrendingDown;
        return (
          <Tag key={i} className={`card ${x.ton}`} onClick={open || undefined}>
            <strong><Icon size={15} />{x.titel}</strong>
            {v && <span className="an-nv"><Thumb v={v} /><span>{plain(v.title)}</span></span>}
            <span className="muted small">{x.text}</span>
          </Tag>
        );
      })}</div>
    </section>
  );
}

function Card({ title, note, wide, mid, children }) {
  return <section className={`card an-card ${wide ? "wide" : mid ? "mid" : ""}`}><header><h2>{title}</h2>{note && <span className="muted small">{note}</span>}</header>{children}</section>;
}

function Spark({ values }) {
  const lo = Math.min(...values, 0), hi = Math.max(...values, lo + 1e-9), n = Math.max(values.length - 1, 1);
  const pts = values.map((x, i) => `${((i / n) * 100).toFixed(1)},${(26 - ((x - lo) / (hi - lo)) * 24).toFixed(1)}`).join(" ");
  return <svg className="an-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} /></svg>;
}

function ticks(lo, hi, time) {
  const span = hi - lo || 1, raw = span / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = time ? [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((x) => x >= raw) || 7200 : [1, 2, 2.5, 5, 10].find((x) => x * p >= raw) * p;
  const out = [];
  for (let t = Math.floor(lo / step) * step; t < hi + step * 0.999; t += step) out.push(Math.round(t * 1e6) / 1e6);
  return out;
}

// Verlauf der gewählten Kennzahl gegen den Zeitraum davor; Punkte auf der Achse = hochgeladene Videos
const H = 290, L = 62, R = 14, T = 14, B = 44;
function Verlauf({ now, prev, kpi, videos }) {
  const [ref, W] = useWidth();
  const [at, setAt] = useState(null);
  const [id, label, get, fmt, axis] = kpi;
  const n = now.length, a = now.map((b) => get(b.d)), p = prev?.map((b) => get(b.d));
  const all = [...a, ...(p || [])].filter((x) => x != null);
  const tk = ticks(Math.min(0, ...all), Math.max(id === "dauer" ? 10 : 4, ...all), id === "dauer");
  const lo = tk[0], hi = tk[tk.length - 1];
  const x = (i) => L + (n > 1 ? i / (n - 1) : 0.5) * (W - L - R), y = (q) => T + (1 - (q - lo) / (hi - lo)) * (H - T - B);
  const path = (vals) => { let pen = false; return vals.map((q, i) => { if (q == null) { pen = false; return ""; } const c = `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(q).toFixed(1)}`; pen = true; return c; }).join(""); };
  const ups = useMemo(() => now.map((b) => videos.filter((q) => { const t = Date.parse(q.published.slice(0, 10)); return t >= b.a && t <= b.b; })), [now, videos]);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 95))));
  const move = (e) => { const r = ref.current.getBoundingClientRect(); setAt(Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left - L) / (W - L - R)) * (n - 1))))); };
  const key = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); setAt((i) => Math.min(n - 1, Math.max(0, (i ?? n - 1) + (i === null ? 0 : s)))); } };
  const cur = at !== null && at < n ? at : null;
  return (
    <div className="an-chart" ref={ref}>
      {W > 0 && (
        <svg width={W} height={H} tabIndex={0} role="img" aria-label={`${label} im Verlauf, mit den Pfeiltasten durchgehen`} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
          <defs><linearGradient id="an-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--viz)" stopOpacity="0.32" /><stop offset="1" stopColor="var(--viz)" stopOpacity="0" /></linearGradient></defs>
          {tk.map((q) => <g key={q}><line x1={L} x2={W - R} y1={y(q)} y2={y(q)} className={q === 0 ? "an-zero" : "ln-grid"} /><text x={L - 10} y={y(q) + 4} textAnchor="end">{axis(q)}</text></g>)}
          {now.map((b, i) => i % every === 0 && x(i) < W - 40 && <text key={b.a} x={x(i)} y={H - 6} textAnchor={i ? "middle" : "start"}>{b.label.split(" bis ")[0]}</text>)}
          {id !== "dauer" && <path d={`${path(a)}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="url(#an-fill)" />}
          {p && <path d={path(p.slice(0, n))} className="an-prev" />}
          <path d={path(a)} className="an-line" />
          {ups.map((u, i) => u.length > 0 && <circle key={now[i].a} cx={x(i)} cy={H - B + 13} r={u.length > 2 ? 4.5 : 3.5} className="an-up" />)}
          {cur !== null && <><line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} className="ln-cross" />{a[cur] != null && <circle cx={x(cur)} cy={y(a[cur])} r="4.5" className="an-pt" />}</>}
        </svg>
      )}
      <div className="an-legend small muted"><span><i />{label}</span>{p && <span><i className="prev" />Zeitraum davor</span>}<span><i className="up" />Video hochgeladen</span></div>
      {cur !== null && (
        <div className="an-tip" style={x(cur) > W / 2 ? { right: W - x(cur) + 14 } : { left: x(cur) + 14 }}>
          <strong>{a[cur] == null ? "–" : fmt(a[cur])}</strong><span className="muted">{now[cur].label}</span>
          {p?.[cur] != null && <span className="muted">Zeitraum davor: {fmt(p[cur])}</span>}
          {ups[cur].slice(0, 3).map((u) => <span key={u.id} className="an-tipup"><i />{plain(u.title)}</span>)}
          {ups[cur].length > 3 && <span className="muted">und {ups[cur].length - 3 === 1 ? "ein weiteres Video" : `${ups[cur].length - 3} weitere Videos`}</span>}
        </div>
      )}
    </div>
  );
}
