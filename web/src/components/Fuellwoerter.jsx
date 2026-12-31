import { useEffect, useRef, useState } from "react";
import { AudioLines, Loader2, Play, RefreshCw, Scissors, Undo2 } from "lucide-react";
import { api, sourceUrl } from "../api.js";
import { toast } from "../toast.js";
import { Block, Fold } from "./Panel.jsx";

// Ähms, Füllwörter und doppelt Gesprochenes herausschneiden (Backend: cadence/fuellwoerter.py). Klick auf einen Fund schaltet den Schnitt um.

const GROUPS = [
  ["laut", "Ähms", "werden automatisch geschnitten"],
  ["doppelt", "Doppelt gesprochen", "zweimal angesetzte Sätze werden automatisch geschnitten, der Rest nur, wenn du ihn anklickst"],
  ["wort", "Füllwörter", "nur, wenn du sie anklickst, denn sie können zum Satz gehören"],
];

export default function Fuellwoerter({ job, clip, locked, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState(clip.fueller);
  const audio = useRef(null);
  const stop = useRef(null);
  useEffect(() => setData(clip.fueller), [clip.fueller]);
  useEffect(() => () => clearInterval(stop.current), []);

  const find = async () => {
    setBusy(true);
    try {
      const c = await api.findFillers(job.id, clip.id);
      const n = c.fueller.items.filter((i) => i.aktiv).length;
      toast(n ? `${n} ${n === 1 ? "Stelle" : "Stellen"} herausgeschnitten` : c.fueller.items.length ? "Füllwörter gefunden, such dir aus, was raus soll" : "Nichts gefunden, der Clip ist sauber");
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const set = async (test, aktiv) => {
    const next = { ...data, items: data.items.map((i) => (test(i) ? { ...i, aktiv } : i)) };
    setData(next);
    try {
      await api.updateClip(job.id, clip.id, { fueller: next });
      onSaved();
    } catch (e) {
      setData(clip.fueller);
      toast(e.message, "bad");
    }
  };
  const listen = (i) => { // Originalton rund um die Stelle
    const a = audio.current;
    clearInterval(stop.current);
    a.currentTime = Math.max(0, i.start - 1.2);
    a.play().catch(() => {});
    stop.current = setInterval(() => { if (a.currentTime >= i.end + 1.2) { a.pause(); clearInterval(stop.current); } }, 50);
  };

  const items = (data?.items || []).filter((i) => i.start >= clip.start - 0.01 && i.end <= clip.end + 0.01);
  const on = items.filter((i) => i.aktiv);
  const sec = on.reduce((s, i) => s + i.end - i.start, 0);
  const wider = data && (clip.start < data.start - 0.5 || clip.end > data.end + 0.5);
  return (
    <Block title="Ähms und Füllwörter" action={<button className={`btn sm ${data ? "ghost" : ""}`} disabled={busy || locked} onClick={find} title="Hört den Clip ab, schneidet Ähms und zweimal angesetzte Sätze heraus und zeigt Füllwörter zur Auswahl">
      {busy ? <Loader2 size={13} className="spin" /> : data ? <RefreshCw size={13} /> : <AudioLines size={13} />}{busy ? "Hört ab …" : data ? "Neu" : "Herausschneiden"}</button>}>
      {data && <p className="small">{on.length ? `${on.length} ${on.length === 1 ? "Stelle" : "Stellen"} raus · ${sec.toFixed(1).replace(".", ",")} s gekürzt` : items.length ? "Nichts herausgeschnitten." : "Keine gefunden."}</p>}
      {wider && <span className="small warn-text">Der Clip ist jetzt länger als der abgehörte Teil. Such bitte neu.</span>}
      {items.length > 0 && <Fold label="Stellen einzeln" count={items.length}>{GROUPS.map(([art, label, hint]) => {
        const list = items.filter((i) => i.art === art);
        if (!list.length) return null;
        const all = list.every((i) => i.aktiv);
        return (
          <div key={art} className="fueller-group">
            <div className="row-between small"><span title={hint}>{label} <span className="muted">{list.filter((i) => i.aktiv).length} von {list.length}</span></span>
              <button className="link small" disabled={locked} onClick={() => set((i) => list.some((x) => x.id === i.id), !all)}>{all ? "Alle behalten" : "Alle schneiden"}</button></div>
            {list.map((i) => (
              <div key={i.id} className={`fueller-item ${i.aktiv ? "on" : ""}`}>
                <button className="icon-btn sm" onClick={() => listen(i)} title="Originalton anhören"><Play size={12} /></button>
                <button className="fueller-text" disabled={locked} aria-pressed={i.aktiv} onClick={() => set((x) => x.id === i.id, !i.aktiv)} title={i.aktiv ? "Wieder reinnehmen" : "Herausschneiden"}>
                  <span className="ellipsis"><span className="muted">{i.vor} </span><b>{i.text}</b><span className="muted"> {i.nach}</span></span>
                  {i.aktiv ? <Undo2 size={13} /> : <Scissors size={13} />}
                </button>
              </div>
            ))}
          </div>
        );
      })}</Fold>}
      {items.length > 0 && <video ref={audio} src={sourceUrl(job.id)} preload="metadata" hidden />}
    </Block>
  );
}
