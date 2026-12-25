import { useEffect, useRef, useState } from "react";
import { Loader2, Play, RefreshCw, Scissors, Sparkles, Undo2, WandSparkles, ZoomIn } from "lucide-react";
import { api, formatTime, sourceUrl } from "../api.js";
import { toast } from "../toast.js";

// KI-Feinschnitt (Backend: cadence/feinschnitt.py): Satzteile streichen, dann Einblendungen und Zooms im Takt. Jeder Vorschlag einzeln an/aus.

const GROUPS = [["schnitt", "Gestrichen", Scissors], ["text", "Einblendungen", Sparkles], ["zoom", "Zooms", ZoomIn]];
const STILE = [["zahl", "Zahl"], ["text", "Kommentar"]];
const de = (x) => x.toFixed(1).replace(".", ",");

export default function KiFeinschnitt({ job, clip, pv, locked, save, reload }) {
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState(clip.feinschnitt);
  const audio = useRef(null), stop = useRef(null);
  useEffect(() => setData(clip.feinschnitt), [clip.feinschnitt]);
  useEffect(() => () => clearInterval(stop.current), []);

  const start = async (only) => {
    setBusy(only ? "bild" : "alles");
    try {
      const { feinschnitt: f } = await api.suggestCut(job.id, clip.id, only);
      toast(f.items.some((i) => i.aktiv) ? only ? "Neue Einblendungen sind drin, die Vorschau zeigt sie schon" : "Feinschnitt fertig, die Vorschau zeigt ihn schon" : "Der Clip ist schon dicht, es gab nichts zu ändern");
      await reload();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const put = (next) => { setData(next); save(next); };
  const patch = (id, p) => put({ ...data, items: data.items.map((i) => (i.id === id ? { ...i, ...p } : i)) });
  const listen = (i) => { // Originalton rund um die Stelle
    const a = audio.current;
    clearInterval(stop.current);
    a.currentTime = Math.max(0, i.start - 1.5);
    a.play().catch(() => {});
    stop.current = setInterval(() => { if (a.currentTime >= i.end + 1.5) { a.pause(); clearInterval(stop.current); } }, 50);
  };

  const items = (data?.items || []).filter((i) => !["bild", "emoji"].includes(i.stil) && i.end > clip.start + 0.05 && i.start < clip.end - 0.05);
  const on = items.filter((i) => i.aktiv);
  const moved = data && (Math.abs(clip.start - data.start) > 0.5 || Math.abs(clip.end - data.end) > 0.5);
  return (
    <div className="look-box fueller">
      <div className="row-between">
        <strong className="small">KI-Feinschnitt</strong>
        <button className={`btn sm ${data ? "" : "primary"}`} disabled={busy || locked} onClick={() => start(false)}>
          {busy === "alles" ? <Loader2 size={13} className="spin" /> : data ? <RefreshCw size={13} /> : <WandSparkles size={13} />}{busy === "alles" ? "KI schneidet …" : data ? "Neu vorschlagen" : "Clip straffen"}</button>
      </div>
      {busy ? <p className="muted small">{busy === "bild" ? "Die KI sucht neue Einblendungen und Zooms, deine Schnitte bleiben." : "Die KI schneidet den Clip, prüft ihre Schnitte und setzt danach Einblendungen und Zooms."} Das dauert etwa eine halbe bis ganze Minute.</p>
        : !data && <p className="muted small">Streicht zähe Stellen und sorgt dafür, dass alle paar Sekunden etwas passiert: große Zahlen, Kommentare und Zooms. Du kannst danach jeden Vorschlag einzeln zurücknehmen.</p>}
      {data?.fazit && <p className="small fein-fazit">{data.fazit}</p>}
      {data && items.length === 0 && <span className="muted small">Keine Vorschläge, der Clip ist schon dicht.</span>}
      {items.length > 0 && (
        <div className="row-between small">
          <span className="muted">{pv?.fein?.count ? `${de(pv.fein.seconds)} s gestrichen, der Short dauert jetzt ${Math.round(pv.total)} s.` : "Zurzeit ist nichts gestrichen."}</span>
          {on.length > 0 && <button className="link small" disabled={locked} onClick={() => put({ ...data, items: data.items.map((i) => ({ ...i, aktiv: false })) })}>Alles zurücknehmen</button>}
        </div>
      )}
      {!busy && (
        <div className="row-between small">
          <span className={pv?.luecke?.seconds > 5 ? "warn-text" : "muted"}>{pv?.luecke ? `Längste Strecke ohne neues Bild: ${de(pv.luecke.seconds)} s (ab ${formatTime(pv.luecke.start)})` : ""}</span>
          <button className="btn sm" disabled={locked} onClick={() => start(true)} title="Setzt Einblendungen und Zooms neu, die Schnitte bleiben, wie sie sind"><Sparkles size={13} />{data ? "Einblendungen neu" : "Nur Einblendungen"}</button>
        </div>
      )}
      {moved && <span className="small warn-text">Du hast den Ausschnitt seitdem geändert. Lass am besten neu vorschlagen.</span>}
      {GROUPS.map(([art, label, Icon]) => {
        const list = items.filter((i) => i.art === art);
        if (!list.length) return null;
        return (
          <div key={art} className="fueller-group fein-group">
            <span className="small fein-label"><Icon size={13} />{label} <span className="muted">{list.filter((i) => i.aktiv).length} von {list.length}</span></span>
            {list.map((i) => (
              <div key={i.id} className={`fein-item ${art} ${i.aktiv ? "on" : ""}`}>
                <div className="fein-main">
                  {art === "text" ? <div className="fein-row"><TextField item={i} locked={locked} onSave={(text) => patch(i.id, { text })} />
                    <select value={i.stil || "text"} disabled={locked} aria-label="Stil" onChange={(e) => patch(i.id, { stil: e.target.value })}>{STILE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div> : <span className="fein-text" title={i.text}>{i.text}</span>}
                  <span className="muted small">{formatTime(Math.max(0, i.start - clip.start))} · {i.grund}</span>
                  {i.hinweis && <span className="small warn-text">{i.aktiv ? "Bedenken der KI: " : "Nicht geschnitten: "}{i.hinweis}</span>}
                  {art === "text" && i.aktiv && <Height item={i} shown={pv?.texts?.find((x) => x.id === i.id)} locked={locked} onSave={(y) => patch(i.id, { y })} />}
                </div>
                {art === "schnitt" && <button className="icon-btn sm" onClick={() => listen(i)} title="Originalton anhören"><Play size={12} /></button>}
                <button className="icon-btn sm" disabled={locked} aria-pressed={i.aktiv} onClick={() => patch(i.id, { aktiv: !i.aktiv })}
                  title={i.aktiv ? "Zurücknehmen" : art === "schnitt" ? "Doch streichen" : "Wieder einschalten"}>{i.aktiv ? <Undo2 size={13} /> : <Icon size={13} />}</button>
              </div>
            ))}
            {art === "zoom" && list.some((i) => i.aktiv) && <Strength value={data.staerke} locked={locked} onSave={(staerke) => put({ ...data, staerke })} />}
          </div>
        );
      })}
      {items.some((i) => i.art === "schnitt") && <video ref={audio} src={sourceUrl(job.id)} preload="metadata" hidden />}
    </div>
  );
}

function TextField({ item, locked, onSave }) {
  const [v, setV] = useState(item.text);
  useEffect(() => setV(item.text), [item.text]);
  const done = () => { if (!v.trim()) setV(item.text); else if (v.trim() !== item.text) onSave(v.trim()); };
  return <input className="fein-input" value={v} maxLength={60} disabled={locked} aria-label="Text der Einblendung" title="Wörter in *Sternchen* werden hervorgehoben"
    onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />;
}

/** Schieberegler, der erst beim Loslassen speichert. */
function Slider({ label, value, min, max, unit, locked, onSave, children }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const done = () => { if (v !== value) onSave(v); };
  return <label className="fein-slider small"><span className="muted">{label}</span><input type="range" min={min} max={max} value={v} disabled={locked} onChange={(e) => setV(+e.target.value)} onPointerUp={done} onKeyUp={done} />
    <span className="muted">{v} {unit}</span>{children}</label>;
}

const Strength = ({ value, locked, onSave }) => <Slider label="Zoomstärke" value={value} min={5} max={30} unit="%" locked={locked} onSave={onSave} />;

function Height({ item, shown, locked, onSave }) {
  if (!shown) return null;
  return <Slider label="Höhe" value={Math.round((shown.y / 1920) * 100)} min={2} max={92} unit="%" locked={locked} onSave={(v) => onSave(v / 100)}>
    {item.y != null && <button className="link small" disabled={locked} onClick={(e) => { e.preventDefault(); onSave(null); }}>Automatisch</button>}</Slider>;
}

const STEP_OF = { caption: "caption", text: "zuschnitt", zoom: "zuschnitt", untertitel: "untertitel", layout: "layout" };

/** Endkontrolle: Die KI hat sich den gerenderten Short angesehen (nach einem Feinschnitt von selbst, sonst per Klick). */
export function Endkontrolle({ job, clip, locked, goto, reload }) {
  const [busy, setBusy] = useState(false);
  if (!clip.datei || clip.veraendert) return null;
  const k = clip.kontrolle?.rendered_at === clip.rendered_at ? clip.kontrolle : null;
  const run = async () => {
    setBusy(true);
    try { await api.checkShort(job.id, clip.id); await reload(); } catch (e) { toast(e.message, "bad"); } finally { setBusy(false); }
  };
  return (
    <div className="look-box">
      <div className="row-between"><strong className="small">Endkontrolle durch die KI</strong>
        <button className="btn sm" disabled={busy || locked} onClick={run}>{busy && <Loader2 size={13} className="spin" />}{busy ? "Sieht ihn sich an …" : k ? "Noch einmal" : "Short prüfen"}</button></div>
      {!k ? <span className="muted small">Die KI sieht sich Bilder aus dem fertigen Short an: verdeckte Gesichter, schlecht lesbarer Text, falscher Ausschnitt.</span>
        : k.punkte.length === 0 ? <span className="small ok-text">Nichts Auffälliges gefunden.</span>
          : k.punkte.map((p, i) => (
            <button key={i} className="fein-punkt" onClick={() => goto(STEP_OF[p.bereich])} title="Zum passenden Schritt">
              <span className="small"><b>{formatTime(p.zeit)}</b> {p.problem}</span><span className="muted small">{p.vorschlag}</span>
            </button>
          ))}
    </div>
  );
}
