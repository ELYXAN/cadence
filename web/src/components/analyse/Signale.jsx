import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api } from "../../api.js";
import { Bars, Leer, Thumb, day, num, plain, proz } from "./teile.jsx";

// Klickrate der Vorschaubilder (cadence/reichweite.py) und empfehlende Videos (cadence/signale.py)

const MIN = 100; // wie reichweite.MIN_IMPRESSIONEN

/** Impressionen → Klicks im gewählten Zeitraum, dazu die Videos mit der besten und schwächsten Klickrate. */
export function Klickrate({ r, arts, from, videos, show }) {
  if (!r || !r.stand) return <Leer>Kommt mit der nächsten Aktualisierung</Leer>;
  if (r.stand === "aus") return (
    <div className="an-hint small">
      <p>Dafür muss in deinem Google-Projekt noch eine Schnittstelle an. Das geht einmalig und kostet nichts.</p>
      <ol><li><a className="link inline" href={`https://console.cloud.google.com/apis/library/youtubereporting.googleapis.com${r.projekt ? `?project=${r.projekt}` : ""}`} target="_blank" rel="noreferrer">YouTube Reporting API öffnen</a> und auf „Aktivieren“ klicken.</li>
        <li>Ein paar Minuten warten, dann hier oben rechts auf Aktualisieren.</li></ol>
      <p className="muted">Danach dauert es ein bis zwei Tage, bis YouTube die ersten Zahlen liefert, 30 Tage rückwirkend.</p>
    </div>
  );
  if (r.stand === "wartet") return <Leer>YouTube stellt die Zahlen gerade zusammen. Das dauert ein bis zwei Tage.</Leer>;
  if (r.stand === "fehler" && !r.ab) return <Leer>YouTube hat die Zahlen gerade nicht geliefert. Cadence versucht es beim nächsten Mal wieder.</Leer>;
  const [imp, klicks] = arts.flatMap((a) => r.tage[a]).reduce((s, d) => (Date.parse(d[0]) >= from ? [s[0] + d[1], s[1] + d[2]] : s), [0, 0]);
  if (!imp) return <Leer />;
  const rated = videos.filter((v) => arts.includes(v.art) && v.imp >= MIN).sort((a, b) => b.ctr - a.ctr);
  const n = Math.min(2, Math.floor(rated.length / 2));
  return (
    <>
      <div className="an-facts three">{[[num(imp), "mal angezeigt"], [num(klicks), "Klicks"], [proz(klicks / imp), "Klickrate"]].map(([a, b]) => <div key={b}><strong>{a}</strong><span className="muted small">{b}</span></div>)}</div>
      {n > 0 && [["Wird am ehesten angeklickt", rated.slice(0, n)], ["Wird selten angeklickt", rated.slice(-n)]].map(([t, list]) => (
        <div key={t} className="an-ctr"><strong className="small">{t}</strong>
          {list.map((v) => <button key={v.id} onClick={() => show(v.id)}><Thumb v={v} /><span>{plain(v.title)}</span><b>{proz(v.ctr)}</b></button>)}</div>
      ))}
      {Date.parse(r.ab) > from && <span className="muted small">Zahlen gibt es erst ab dem {day(r.ab)}.</span>}
    </>
  );
}

/** Videos, neben denen YouTube den Kanal (oder ein Video) vorschlägt. */
export function Empfohlen({ items, show }) {
  if (!items?.length) return <Leer />;
  return (
    <div className="an-emp">{items.map((x) => {
      const inner = <><img src={`https://i.ytimg.com/vi/${x.id}/default.jpg`} alt="" loading="lazy" /><span><span className="ellipsis">{plain(x.titel)}</span><span className="muted small ellipsis">{x.eigen ? "dein eigenes Video" : x.kanal}</span></span><b>{num(x.aufrufe)}</b></>;
      return x.eigen && show ? <button key={x.id} onClick={() => show(x.id)}>{inner}</button> : <a key={x.id} href={`https://youtu.be/${x.id}`} target="_blank" rel="noreferrer">{inner}</a>;
    })}</div>
  );
}

/** Woher die Aufrufe eines Videos kommen. Suchbegriffe und Empfehlungen holt Cadence erst beim Aufklappen. */
export function VideoHerkunft({ v }) {
  const [x, setX] = useState(null);
  useEffect(() => { let on = true; api.lernenVideo(v.id).then((r) => on && setX(r)).catch((e) => on && setX({ fehler: e.message })); return () => { on = false; }; }, [v.id]);
  return (
    <div className="an-src">
      <div><strong className="small">Daher kommen die Aufrufe</strong><Bars items={(v.herkunft || []).map(([name, wert]) => ({ name, wert }))} max={5} /></div>
      {x === null ? <div className="muted small">Suchbegriffe und Empfehlungen werden geladen …</div> : x.fehler ? <div className="muted small">{x.fehler}</div> : <>
        <div><strong className="small">Gesucht mit <span className="muted">(12 Monate)</span></strong>{x.suche.length ? <Bars items={x.suche.map(([name, wert]) => ({ name, wert }))} max={5} anteil={false} /> : <span className="muted small">Kaum jemand kam über die Suche.</span>}</div>
        <div><strong className="small">Empfohlen neben <span className="muted">(12 Monate)</span></strong>{x.empfohlen.length ? <Empfohlen items={x.empfohlen.slice(0, 4)} /> : <span className="muted small">Kaum jemand kam über andere Videos.</span>}</div>
      </>}
    </div>
  );
}
