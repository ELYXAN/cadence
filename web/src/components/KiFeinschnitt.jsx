import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Loader2, RefreshCw, Scissors, Sparkles, Trash2, TriangleAlert, Type, Undo2, WandSparkles, ZoomIn } from "lucide-react";
import { api, formatTime } from "../api.js";
import { cutId } from "../timeline.js";
import { toast } from "../toast.js";
import { Block, Fold } from "./Panel.jsx";

// KI-Feinschnitt (Backend: cadence/feinschnitt.py): Satzteile streichen, dann Texte und Zooms im Takt.
// Bearbeitet wird in der Zeitleiste; was dort gewählt ist, zeigt `Auswahl` in der Werkzeugleiste.

const ICON = { schnitt: Scissors, text: Type, zoom: ZoomIn };
const STILE = [["zahl", "Zahl"], ["text", "Text"]];
const VERLAUF = [["schnell", "Kurz ran", "Fährt weich heran, bleibt kurz und fährt weich zurück"], ["langsam", "Langsam ran", "Schiebt sich bis zum Ende immer näher heran und geht dann schnell zurück"]];
const de = (x) => x.toFixed(1).replace(".", ",");
const count = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : null);

export default function KiFeinschnitt({ job, clip, pv, locked, save, reload, setSel }) {
  const [busy, setBusy] = useState(false);
  const data = clip.feinschnitt;
  const start = async (only) => {
    setBusy(only ? "bild" : "alles");
    try {
      const { feinschnitt: f } = await api.suggestCut(job.id, clip.id, only);
      toast(f.items.some((i) => i.aktiv) ? only ? "Neue Texte und Zooms sind drin" : "Der Clip ist gestrafft" : "Der Clip ist schon dicht, es gab nichts zu ändern");
      await reload();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const items = (data?.items || []).filter((i) => !["bild", "emoji"].includes(i.stil) && i.grund !== "eigene" && i.end > clip.start + 0.05 && i.start < clip.end - 0.05);
  const on = items.filter((i) => i.aktiv), ran = !!data?.fazit || items.length > 0;
  const moved = ran && (Math.abs(clip.start - data.start) > 0.5 || Math.abs(clip.end - data.end) > 0.5);
  const patch = (test, aktiv) => save({ ...data, items: data.items.map((i) => (test(i) ? { ...i, aktiv } : i)) });
  const show = (i) => {
    if (!i.aktiv) return;
    if (i.art !== "schnitt") return setSel({ kind: i.art, id: i.id });
    const c = pv?.cuts?.find((x) => !x.rand && x.a < i.end - 0.05 && x.b > i.start + 0.05);
    if (c) setSel({ kind: "cut", id: cutId(c) });
  };
  const n = (art) => on.filter((i) => i.art === art).length;
  const result = [pv?.fein?.count ? `${de(pv.fein.seconds)} s gekürzt` : null, count(n("text"), "Text", "Texte"), count(n("zoom"), "Zoom", "Zooms")].filter(Boolean).join(" · ");
  return (
    <Block title="KI-Feinschnitt" action={ran && !busy && (
      <div className="pb-actions">
        <button className="btn sm ghost" disabled={locked} onClick={() => start(true)} title="Setzt nur Texte und Zooms neu, die Schnitte bleiben"><Sparkles size={13} />Nur Texte</button>
        <button className="btn sm ghost" disabled={locked} onClick={() => start(false)} title="Schnitte, Texte und Zooms neu vorschlagen lassen"><RefreshCw size={13} />Neu</button>
      </div>)}>
      {busy ? <div className="fein-busy"><Loader2 size={16} className="spin" /><span>{busy === "bild" ? "Setzt Texte und Zooms neu …" : "Schneidet, prüft und setzt Texte …"}<span className="muted small block">Dauert bis zu einer Minute</span></span></div>
        : !ran ? <button className="btn primary block" disabled={locked} onClick={() => start(false)} title="Streicht Ähms, doppelt Gesprochenes und zähe Stellen und setzt Texte und Zooms"><WandSparkles size={15} />Clip straffen lassen</button>
          : <p className="small" title={data.fazit || undefined}>{result || "Nichts geändert, der Clip war schon dicht."}</p>}
      {moved && !busy && <p className="small warn-text">Der Ausschnitt hat sich geändert. Lass am besten neu vorschlagen.</p>}
      {items.length > 0 && !busy && (
        <Fold label="Vorschläge einzeln" count={on.length === items.length ? items.length : `${on.length} von ${items.length}`}>
          {["schnitt", "text", "zoom"].flatMap((art) => items.filter((i) => i.art === art)).map((i) => {
            const Icon = ICON[i.art];
            return (
              <div key={i.id} className={`fein-line ${i.art} ${i.aktiv ? "on" : ""}`}>
                <button className="fein-pick" disabled={!i.aktiv} onClick={() => show(i)} title={[i.text, i.grund, i.hinweis && `Bedenken: ${i.hinweis}`].filter(Boolean).join("\n")}>
                  <Icon size={13} /><span className="ellipsis">{i.text.replaceAll("*", "")}</span>{i.hinweis && <TriangleAlert size={12} className="warn-text" />}
                </button>
                <input type="checkbox" className="switch" checked={i.aktiv} disabled={locked} aria-label={`${i.text} verwenden`} onChange={() => patch((x) => x.id === i.id, !i.aktiv)} />
              </div>
            );
          })}
          {on.length > 0 && <button className="btn sm ghost self-start" disabled={locked} onClick={() => patch((x) => items.some((i) => i.id === x.id), false)}><Undo2 size={13} />Alle zurücknehmen</button>}
        </Fold>
      )}
    </Block>
  );
}

/** Schieberegler, der erst beim Loslassen speichert. */
export function Slider({ label, value, min, max, unit = "%", disabled, onSave }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const done = () => { if (v !== value) onSave(v); };
  return <label className="field"><span>{label} <em>{v} {unit}</em></span>
    <input type="range" min={min} max={max} value={v} disabled={disabled} onChange={(e) => setV(+e.target.value)} onPointerUp={done} onKeyUp={done} /></label>;
}

/** In der Zeitleiste gewählter Text oder Zoom. */
export function Auswahl({ sel, fein, locked, patch, save, onRemove, onClose }) {
  const item = fein?.items.find((i) => i.id === sel.id && i.aktiv);
  return (
    <>
      <button className="btn sm ghost self-start sel-back" onClick={onClose}><ArrowLeft size={14} />Zurück</button>
      {!item ? <div className="sb-loading"><Loader2 size={16} className="spin" /></div> : (
        <Block title={sel.kind === "text" ? "Text" : "Zoom"} action={<button className="btn sm ghost danger" disabled={locked} onClick={onRemove}><Trash2 size={13} />Entfernen</button>}>
          {sel.kind === "text" ? <>
            <TextField key={item.id} item={item} locked={locked} onSave={(text) => patch(item.id, { text })} />
            <div className="segmented wide">
              {STILE.map(([v, l]) => <button key={v} className={(item.stil || "text") === v ? "active" : ""} disabled={locked} onClick={() => patch(item.id, { stil: v })}>{l}</button>)}
            </div>
            {item.y != null && <button className="btn sm ghost self-start" disabled={locked} onClick={() => patch(item.id, { y: null })}><Undo2 size={13} />Höhe automatisch</button>}
          </> : <>
            <div className="segmented wide">
              {VERLAUF.map(([v, l, tip]) => <button key={v} title={tip} className={(item.verlauf || "schnell") === v ? "active" : ""} disabled={locked} onClick={() => patch(item.id, { verlauf: v })}>{l}</button>)}
            </div>
            <Slider label="Stärke für alle Zooms" value={fein.staerke} min={5} max={30} disabled={locked} onSave={(staerke) => save({ ...fein, staerke })} />
          </>}
        </Block>
      )}
    </>
  );
}

function TextField({ item, locked, onSave }) {
  const [v, setV] = useState(item.text);
  const latest = useRef(v);
  latest.current = v;
  const fresh = item.text === "Dein Text";
  useEffect(() => setV(item.text), [item.text]);
  const done = () => { const x = latest.current.trim(); if (!x) setV(item.text); else if (x !== item.text) onSave(x); };
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => () => doneRef.current(), []); // Auswahl aufgehoben, ohne das Feld zu verlassen
  return <input className="title-field" value={v} maxLength={60} disabled={locked} autoFocus={fresh} aria-label="Text der Einblendung" title="Wörter in *Sternchen* werden farbig"
    onFocus={(e) => fresh && e.target.select()} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />;
}

const STEP_OF = { caption: "caption", text: "schnitt", zoom: "schnitt", untertitel: "untertitel", layout: "layout" };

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
    <Block title="Letzter Blick der KI" action={<button className="btn sm" disabled={busy || locked} onClick={run} title="Die KI sieht sich Bilder aus dem fertigen Short an: verdeckte Gesichter, schlecht lesbarer Text, falscher Ausschnitt">
      {busy && <Loader2 size={13} className="spin" />}{busy ? "Sieht ihn sich an …" : k ? "Noch einmal" : "Short prüfen"}</button>}>
      {k && (k.punkte.length === 0 ? <span className="small ok-text">Nichts Auffälliges gefunden.</span>
        : k.punkte.map((p, i) => (
          <button key={i} className="fein-punkt" onClick={() => goto(STEP_OF[p.bereich])} title={p.vorschlag}>
            <span className="small"><b>{formatTime(p.zeit)}</b> {p.problem}</span>
          </button>
        )))}
    </Block>
  );
}
