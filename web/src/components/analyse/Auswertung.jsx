import { useState } from "react";
import { ArrowRight, Image, Lightbulb, MessageCircle, Minus, Sparkles, TrendingDown, TrendingUp, Users } from "lucide-react";
import { Proposal } from "./Vorschlag.jsx";
import { ARTEN, Stufe, Thumb, day, num, plain } from "./teile.jsx";

// Was die KI im ganzen Kanal gefunden hat (kanalcheck.analyse). Wie sicher etwas ist, kommt immer vom Backend.

export default function Auswertung({ d, act, start, show }) {
  const b = d.bericht;
  if (!b) return (
    <div className="empty"><Sparkles size={26} />
      <div>{d.reif < d.min ? `Dafür braucht es mindestens ${d.min} Videos, die ${d.reif_tage} Tage alt sind. Bisher sind es ${d.reif}.` : "Die KI sieht sich alle deine Videos an und sagt dir, was funktioniert hat, was dich bremst und was du daraus machen kannst."}</div>
      <button className="btn primary" disabled={!!d.status.running || d.reif < d.min} onClick={start}><Sparkles size={15} />Kanal auswerten</button></div>
  );
  const byId = Object.fromEntries(d.videos.map((v) => [v.id, v]));
  return (
    <>
      <section className="card an-fazit"><Sparkles size={18} /><div><p>{b.fazit}</p><span className="muted small">Auswertung vom {day(b.at)}: {[b.lange && `${num(b.lange)} Videos`, b.shorts && `${num(b.shorts)} Shorts`].filter(Boolean).join(" und ")}</span></div></section>
      <div className="kc-two">
        <Findings title="Das funktioniert" Icon={TrendingUp} tone="ok-text" items={b.staerken} byId={byId} show={show} />
        <Findings title="Das bremst dich" Icon={TrendingDown} tone="bad-text" items={b.bremsen} byId={byId} show={show} />
      </div>

      {(b.vorschaubilder || b.kommentare) && <div className="kc-two an-mehr">
        {[["Deine Vorschaubilder", Image, b.vorschaubilder], ["Was Zuschauer schreiben", MessageCircle, b.kommentare]].filter((x) => x[2]).map(([t, Icon, text]) => <div key={t} className="card kc-find"><strong><Icon size={16} />{t}</strong><p>{text}</p></div>)}
      </div>}

      {(d.vorschlaege.length > 0 || b.ideen?.length > 0) && (
        <section className="section">
          <div className="section-head"><h2>Vorschläge für die nächsten Shorts</h2></div>
          {d.vorschlaege.length === 0 && <div className="empty-small">Alle Vorschläge bearbeitet. Neue kommen mit der nächsten Auswertung.</div>}
          <div className="ln-cards">{d.vorschlaege.map((s) => <Proposal key={s.id} s={s} d={d} act={act} />)}</div>
          {b.ideen?.length > 0 && <div className="card ln-ideas"><strong><Lightbulb size={15} className="inline-ico" /> Ideen für neue Videos und Shorts</strong><ul>{b.ideen.map((i) => <li key={i}>{i}</li>)}</ul></div>}
        </section>
      )}

      {b.themen.length > 0 && <Tabelle title="Themen" first="Thema" rows={b.themen.map((t) => ({ ...t, key: t.name + t.art, name: t.name, sub: null }))} arts={new Set(b.themen.map((t) => t.art))} />}
      <Unterschied v={d.vergleich} />
      {b.zuschauer && <section className="section"><div className="section-head"><h2>Deine Zuschauer</h2></div><div className="card an-fazit"><Users size={18} /><p>{b.zuschauer}</p></div></section>}
    </>
  );
}

function Findings({ title, Icon, tone, items, byId, show }) {
  return (
    <div className="card kc-find">
      <strong><Icon size={16} className={tone} />{title}</strong>
      {items.length === 0 && <span className="muted small">Dazu geben die Zahlen noch nichts her.</span>}
      {items.map((s) => (
        <div key={s.titel}>
          <strong>{s.titel}</strong><p>{s.text}</p>
          {s.besser && <p className="kc-better"><ArrowRight size={14} />{s.besser}</p>}
          {s.videos.some((id) => byId[id]) && <div className="an-refs">{s.videos.filter((id) => byId[id]).slice(0, 4).map((id) => <button key={id} title={plain(byId[id].title)} onClick={() => show(id)}><Thumb v={byId[id]} /></button>)}</div>}
        </div>
      ))}
    </div>
  );
}

function Unterschied({ v }) {
  const arts = Object.keys(ARTEN).filter((a) => v[a].length);
  const [art, setArt] = useState(arts[0]);
  const [all, setAll] = useState(false);
  if (!arts.length) return null;
  const rows = v[arts.includes(art) ? art : arts[0]];
  return (
    <Tabelle title="Was den Unterschied macht" first="Merkmal" rows={(all ? rows : rows.slice(0, 6)).map((c) => ({ ...c, key: c.merkmal, name: c.ja, sub: `verglichen mit: ${c.nein}` }))} arts={new Set()}
      head={arts.length > 1 && <div className="segmented">{arts.map((a) => <button key={a} className={art === a ? "active" : ""} onClick={() => setArt(a)}>{ARTEN[a]}</button>)}</div>}
      foot={rows.length > 6 && <button className="btn sm ghost" onClick={() => setAll(!all)}>{all ? "Weniger" : `Alle ${rows.length} Merkmale`}</button>} />
  );
}

function Tabelle({ title, first, rows, arts, head, foot }) {
  return (
    <section className="section">
      <div className="section-head"><h2>{title}</h2>{head}</div>
      <div className="card ln-table-wrap">
        <table className="ln-table">
          <thead><tr><th>{first}</th><th>Aufrufe (7 Tage)</th><th>Angesehen</th><th>Videos</th><th>Sicherheit</th></tr></thead>
          <tbody>{rows.map((c) => {
            const up = c.wertung > c.wertung_rest, Icon = c.stufe === "offen" ? Minus : up ? TrendingUp : TrendingDown;
            return (
              <tr key={c.key}>
                <td><span className="ln-feature"><Icon size={15} className={c.stufe === "offen" ? "muted" : up ? "ok-text" : "bad-text"} /><span>{c.name}{arts.size > 1 && <span className="muted small"> · {ARTEN[c.art]}</span>}{c.sub && <span className="muted small block">{c.sub}</span>}</span></span></td>
                <td>{num(c.aufrufe)} <span className="muted">statt {num(c.aufrufe_rest)}</span></td>
                <td>{c.gesehen == null ? "–" : <>{c.gesehen} % <span className="muted">statt {c.gesehen_rest} %</span></>}</td>
                <td>{c.n} <span className="muted">von {c.n + c.n_rest}</span></td>
                <td><Stufe s={c.stufe} /></td>
              </tr>
            );
          })}</tbody>
        </table>
        {foot}
      </div>
    </section>
  );
}
