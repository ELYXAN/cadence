import { useEffect, useRef, useState } from "react";
import { Check, Crop, ExternalLink, Film, FolderOpen, ImagePlus, Loader2, Search, Sparkles, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { api, mediaUrl } from "../api.js";
import { klangUrl } from "../bildAnim.js";
import { outTime } from "../timeline.js";
import { toast } from "../toast.js";
import BrollYouTube from "./BrollYouTube.jsx";
import FileBrowser from "./FileBrowser.jsx";
import { frameUrl } from "./Masks.jsx";
import { Block } from "./Panel.jsx";

// B-Roll im Clip-Studio: kurze Einblendungen (z. B. Gameplay-Szenen) an Textstellen des Clips.
// Datenmodell siehe cadence/broll.py. Die Stelle hängt an der Quellzeit (Textstelle), nicht an der Short-Zeit.

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const fname = (p) => (p || "").split(/[\\/]/).pop();
const isImage = (p) => /\.(png|jpe?g|webp)$/i.test(p || "");
/** Klang kurz vorspielen, so laut wie in der Vorschau. */
const listen = (klang, volume) => { const a = new Audio(klangUrl(klang)); a.volume = volume; a.play().catch(() => {}); };
const PRESETS = [
  ["Vollbild", [0, 0, 1, 1], "cover"],
  ["Obere Hälfte", [0, 0, 1, 0.5], "cover"],
  ["Untere Hälfte", [0, 0.5, 1, 0.5], "cover"],
  ["Bild-in-Bild", [0.05, 0.56, 0.9, 0.28], "contain"],
];

/** Ganzes Bild so groß wie möglich im Short. ratio = Breite/Höhe. Bleibt oben bzw. unten, wenn es dort anliegt, sonst auf seiner Höhe. */
const fitBox = ([, y, , h], ratio) => {
  const nh = Math.min(1, 1080 / ratio / 1920), nw = Math.min(1, (1920 * ratio) / 1080);
  const top = y < 0.01, bottom = y + h > 0.99;
  const ny = top && !bottom ? 0 : bottom && !top ? 1 - nh : Math.min(1 - nh, Math.max(0, y + h / 2 - nh / 2));
  return [(1 - nw) / 2, ny, nw, nh].map((v) => Math.round(v * 10000) / 10000);
};

export default function BrollPanel({ job, clip, pieces, locked, onSaved, saveItems, fillImage, sel, setSel }) {
  const [items, setItems] = useState(clip.broll || []);
  const [open, setOpenId] = useState(sel?.kind === "broll" ? sel.id : null);
  const setOpen = (id) => { setOpenId(id); setSel(id ? { kind: "broll", id } : null); };
  useEffect(() => { if (sel?.kind === "broll") setOpenId(sel.id); }, [sel]); // in der Zeitleiste gewählt → hier aufklappen
  const [busy, setBusy] = useState(false);
  useEffect(() => setItems(clip.broll || []), [JSON.stringify(clip.broll)]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (next, ok) => { setItems(next); return saveItems(next, ok); };
  const patch = (id, p, persist = true, ok) => {
    const next = items.map((b) => (b.id === id ? { ...b, ...p } : b));
    if (persist) save(next, ok);
    else setItems(next);
  };
  const suggestImages = async () => {
    setBusy("bilder");
    try {
      const c = await api.suggestImages(job.id, clip.id);
      const n = (c.broll || []).filter((b) => b.platzhalter && !b.file).length;
      toast(n ? `${n} Platzhalter gesetzt. Klick darauf, um ein Bild einzufügen.` : "In diesem Clip wird nichts genannt, wozu ein Bild passt.");
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const suggest = async () => {
    setBusy("gameplay");
    try {
      const c = await api.suggestBroll(job.id, clip.id);
      const n = (c.broll || []).filter((b) => b.status !== "aktiv" && !b.file && !b.platzhalter).length;
      toast(n ? `${n} ${n === 1 ? "Stelle" : "Stellen"} für Gameplay gefunden. Such dir dazu ein Video aus.` : "Keine Stelle gefunden, an der Gameplay helfen würde.");
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Block title="Bild und Footage">
      <div className="broll-ki">
        <button className="btn sm" disabled={!!busy || locked} onClick={suggestImages} title="Die KI setzt Platzhalter, wo ein Spiel oder etwas anderes Zeigbares genannt wird. Leere erscheinen nicht im fertigen Video.">
          {busy === "bilder" ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy === "bilder" ? "KI sucht …" : "Bildplätze setzen"}</button>
        <button className="btn sm" disabled={!!busy || locked} onClick={suggest} title="Die KI liest den ganzen Short und sucht Stellen, an denen eine Gameplay-Szene das Gesagte zeigt">
          {busy === "gameplay" ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy === "gameplay" ? "KI sucht …" : "Gameplay vorschlagen"}</button>
      </div>
      {items.length === 0 && <p className="muted small">Füg sie unten über der Zeitleiste ein oder zieh ein Bild direkt ins Video.</p>}
      <div className="broll-list">
        {items.map((b) => (
          <BrollItem key={b.id} b={b} open={open === b.id} onToggle={() => setOpen(open === b.id ? null : b.id)}
            t0={outTime(b, pieces)} fill={(file) => fillImage(b.id, file)}
            onPatch={(p, persist, ok) => patch(b.id, p, persist, ok)} onSave={() => save(items)}
            onDelete={() => save(items.filter((x) => x.id !== b.id), "Einblendung entfernt")} />
        ))}
      </div>
    </Block>
  );
}

function BrollItem({ b, open, onToggle, t0, fill, onPatch, onSave, onDelete }) {
  const [pick, setPick] = useState(false);
  const [yt, setYt] = useState(false);
  const [info, setInfo] = useState(null);
  const [srcT, setSrcT] = useState(b.src_start);
  useEffect(() => setSrcT(b.src_start), [b.src_start]);
  useEffect(() => {
    setInfo(null);
    if (b.file && open && !image) api.maskSourceInfo(b.file).then(setInfo).catch(() => setInfo(null));
  }, [b.file, open]);
  // Vorschaubild erst nach kurzer Ruhe (Regler)
  const [frameT, setFrameT] = useState(b.src_start);
  useEffect(() => { const id = setTimeout(() => setFrameT(srcT), 250); return () => clearTimeout(id); }, [srcT]);
  const isSuggestion = b.status !== "aktiv";
  const empty = b.platzhalter && !b.file; // Bildplatz der KI, das Bild fehlt noch
  const image = empty || isImage(b.file);
  const thumb = !b.file ? null : image ? mediaUrl(b.file) : frameUrl(b.file, frameT);
  const swap = useRef(null);
  const [ratio, setRatio] = useState(null); // Seitenverhältnis des Materials, aus Bild oder Standbild
  useEffect(() => {
    setRatio(null);
    if (!thumb || !open) return;
    const im = new Image();
    im.onload = () => setRatio(im.naturalWidth / im.naturalHeight);
    im.src = image ? thumb : frameUrl(b.file, b.src_start);
    return () => { im.onload = null; };
  }, [b.file, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const whole = ratio && b.fit === "contain" && Math.max(b.box[2], b.box[3]) > 0.998 && JSON.stringify(fitBox(b.box, ratio)) === JSON.stringify(b.box);
  const replace = async (file) => {
    if (!file) return;
    if (empty) { fill(file); return; }
    try {
      const { path } = await api.uploadBrollImage(file);
      onPatch({ file: path, szene: file.name.replace(/\.[^.]+$/, "") }, true, "Bild getauscht");
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const trim = async () => {
    try {
      const { path, w, h } = await api.trimBrollImage(b.file);
      onPatch({ file: path, ...(whole ? { box: fitBox(b.box, w / h) } : {}) }, true, "Rand abgeschnitten. Strg+Z holt ihn zurück.");
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  return (
    <div className={`broll-item ${open ? "open" : ""} ${isSuggestion || empty ? "suggest" : ""}`}>
      <div className="broll-row" onClick={onToggle}>
        {!image && <div className="broll-thumb">{thumb ? <img src={frameUrl(b.file, b.src_start)} alt="" /> : <Film size={16} />}</div>}
        <div className="broll-text">
          <strong className="ellipsis">{b.spiel ? `${b.spiel}${b.szene ? ` – ${b.szene}` : ""}` : b.quelle_titel || (image ? "Bild" : fname(b.file)) || "Ohne Material"}</strong>
          <span className="muted small ellipsis">
            {t0 != null ? `bei ${fmt(t0)}` : "außerhalb des Clips"}{(isSuggestion || empty) && b.anchor ? ` · „${b.anchor}“` : ""}
          </span>
        </div>
        {empty && <span className="chip-soft warn-text">Bild fehlt</span>}
        {isSuggestion && <span className="chip-soft warn-text">{b.file ? "Vorschlag" : "Wählen"}</span>}
        <button className="icon-btn sm danger" onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Entfernen"><Trash2 size={13} /></button>
      </div>

      {open && (
        <div className="broll-edit">
          {b.grund && <p className="muted small"><Sparkles size={12} className="inline-ico" /> {b.grund}</p>}
          <div className="broll-grid">
            <div className="broll-col">
              <div className="field">{!image && <span>Material</span>}
                <div className="broll-material">
                  {image ? <><button className={`btn sm ${empty ? "primary" : ""}`} onClick={() => swap.current.click()}><ImagePlus size={13} />{empty ? "Bild einfügen" : "Anderes Bild"}</button>
                    {(empty || b.suche) && <a className="btn sm" target="_blank" rel="noreferrer" href={`https://www.google.com/search?udm=2&q=${encodeURIComponent(b.suche || b.spiel)}`} title={`Bildersuche nach „${b.suche || b.spiel}“. Bild dort kopieren und hier mit Strg+V einfügen.`}><Search size={13} />Bild suchen</a>}
                    {!empty && <button className="btn sm" onClick={trim} title="Einfarbigen Rand entfernen, zum Beispiel einen Fensterrest am Screenshot"><Crop size={13} />Rand abschneiden</button>}
                    <input ref={swap} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { replace(e.target.files[0]); e.target.value = ""; }} /></> : <>
                  <button className="btn sm" onClick={() => setPick(true)}><FolderOpen size={13} />{b.file ? "Andere Datei" : "Video von der Platte"}</button>
                  <button className="btn sm" onClick={() => setYt(true)} title="Auf YouTube suchen, Stelle wählen, nur diesen Abschnitt laden"><Search size={13} />Auf YouTube suchen</button></>}
                </div>
                {b.quelle_url ? (
                  <span className="muted small ellipsis" title={b.quelle_titel}>
                    Quelle: <a href={`${b.quelle_url}&t=${Math.floor(b.quelle_start || 0)}s`} target="_blank" rel="noreferrer">{b.quelle_kanal || "YouTube"} – {b.quelle_titel} <ExternalLink size={11} className="inline-ico" /></a> ab {fmt(b.quelle_start || 0)}
                  </span>
                ) : (
                  empty ? <span className="muted small">Oder kopiertes Bild mit Strg+V einfügen. Ohne Bild erscheint der Platzhalter nicht im fertigen Video.</span> : !image && b.suche && <span className="muted small">Suchbegriff: {b.suche}</span>
                )}
              </div>
              {b.file && !image && (
                <div className="field"><span>Szene im Video <em>– Startpunkt {fmt(srcT)}{info ? ` / ${fmt(info.duration)}` : ""}</em></span>
                  <div className="broll-scrub">
                    <img src={thumb} alt="" />
                    <input type="range" min="0" max={Math.max(1, (info?.duration || 600) - b.dur)} step="0.5" value={srcT}
                      onChange={(e) => setSrcT(+e.target.value)} onPointerUp={() => onPatch({ src_start: srcT })} onKeyUp={() => onPatch({ src_start: srcT })} />
                  </div>
                </div>
              )}
              {!image && <label className="field"><span>Ton <em>{b.volume > 0 ? `${Math.round(b.volume * 100)} %` : "stumm"}</em></span>
                <div className="ton-row">
                  <button className="icon-btn sm" onClick={() => onPatch({ volume: b.volume > 0 ? 0 : 0.2 })} title={b.volume > 0 ? "Stumm" : "Ton an"}>{b.volume > 0 ? <Volume2 size={14} /> : <VolumeX size={14} />}</button>
                  <input type="range" min="0" max="1" step="0.05" value={b.volume} className="grow" onChange={(e) => onPatch({ volume: +e.target.value }, false)} onPointerUp={onSave} onKeyUp={onSave} />
                </div>
              </label>}
              {image && <div className="field"><span>Bewegung</span>
                <div className="segmented wide">
                  {[["flug", "Einfliegen"], ["zoom", "Aufzoomen"], ["", "Ohne"]].map(([id, label]) => (
                    <button key={id} className={(b.anim || "") === id ? "active" : ""} onClick={() => onPatch({ anim: id })}>{label}</button>
                  ))}
                </div>
              </div>}
              {image && <div className="field"><span>Klang <em>{b.woosh > 0 ? `${Math.round(b.woosh * 100)} %` : "aus"}</em></span>
                <div className="segmented wide">
                  {[["whoosh", "Whoosh"], ["flip", "Flip"], ["", "Ohne"]].map(([id, label]) => (
                    <button key={label} className={(b.woosh > 0 ? b.klang || "whoosh" : "") === id ? "active" : ""} onClick={() => {
                      onPatch(id ? { klang: id, woosh: b.woosh || 0.5 } : { woosh: 0 });
                      if (id) listen(id, b.woosh || 0.5);
                    }}>{label}</button>
                  ))}
                </div>
                {b.woosh > 0 && <input type="range" min="0.05" max="1" step="0.05" value={b.woosh} aria-label="Lautstärke des Klangs" onChange={(e) => onPatch({ woosh: +e.target.value }, false)}
                  onPointerUp={() => { onSave(); listen(b.klang, b.woosh); }} onKeyUp={onSave} />}
              </div>}
              {!empty && <div className="field">
                <div className="broll-presets">
                  <button className={`btn sm wide ${whole ? "on" : ""}`} disabled={!ratio} title="Das ganze Bild in voller Breite zeigen, ohne etwas abzuschneiden"
                    onClick={() => onPatch({ box: fitBox(b.box, ratio), fit: "contain" })}>Einpassen</button>
                  {PRESETS.map(([label, box, fit]) => (
                    <button key={label} className={`btn sm ${JSON.stringify(b.box) === JSON.stringify(box) ? "on" : ""}`} onClick={() => onPatch({ box, fit })}>{label}</button>
                  ))}
                </div>
              </div>}
            </div>
          </div>
          {isSuggestion && (
            <button className="btn sm primary" disabled={!b.file} onClick={() => onPatch({ status: "aktiv" }, true, "Einblendung übernommen")}>
              <Check size={13} />{b.file ? "Übernehmen" : "Erst Material wählen"}
            </button>
          )}
        </div>
      )}

      {yt && (
        <BrollYouTube b={b} onClose={() => setYt(false)}
          onDone={(p) => { onPatch({ ...p, status: b.grund ? b.status : "aktiv" }, true, b.grund ? "Abschnitt geladen – prüfen und übernehmen" : "Abschnitt geladen und eingesetzt"); setYt(false); }} />
      )}

      {pick && (
        <div className="modal-backdrop" onClick={(e) => { e.stopPropagation(); setPick(false); }}>
          <div className="modal publish" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><strong>B-Roll-Video wählen</strong><div className="muted small">{b.suche ? `Gesucht: ${b.suche}` : "Video von diesem PC – wird nicht kopiert."}</div></div>
              <button className="icon-btn" onClick={() => setPick(false)} title="Schließen"><X size={16} /></button>
            </div>
            <FileBrowser selected={b.file} onSelect={(p) => { onPatch({ file: p, src_start: 0, status: b.grund ? b.status : "aktiv", quelle_url: "", quelle_titel: "", quelle_kanal: "", quelle_start: 0 }, true, b.grund ? "Material gesetzt – prüfen und übernehmen" : "Material gesetzt"); setPick(false); }} />
          </div>
        </div>
      )}
    </div>
  );
}
