import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ExternalLink, Film, FolderOpen, ImagePlus, Loader2, Plus, Search, Sparkles, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { api, mediaUrl } from "../api.js";
import { toast } from "../toast.js";
import BrollYouTube, { MAX_DUR } from "./BrollYouTube.jsx";
import FileBrowser from "./FileBrowser.jsx";
import { Box, frameUrl, snapper } from "./Masks.jsx";

// B-Roll im Clip-Studio: kurze Einblendungen (z. B. Gameplay-Szenen) an Textstellen des Clips.
// Datenmodell siehe cadence/broll.py. Die Stelle hängt an der Quellzeit (Textstelle), nicht an der Short-Zeit.

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const fname = (p) => (p || "").split(/[\\/]/).pop();
const isImage = (p) => /\.(png|jpe?g|webp)$/i.test(p || "");
const IMAGE_BOX = [0.1, 0.1, 0.8, 0.36]; // oben im Bild, über den Untertiteln
const PRESETS = [
  ["Vollbild", [0, 0, 1, 1], "cover"],
  ["Obere Hälfte", [0, 0, 1, 0.5], "cover"],
  ["Untere Hälfte", [0, 0.5, 1, 0.5], "cover"],
  ["Bild-in-Bild", [0.05, 0.56, 0.9, 0.28], "contain"],
];

// Quellzeit → Zeit im fertigen Short (wie broll.out_time im Backend), aus der Zeitachse der Live-Vorschau
export function outTime(at, pieces) {
  const main = (pieces || []).filter((s) => s.src === "main");
  for (const s of main) {
    if (at >= s.start - 0.05 && at < s.end) return s.o0 + Math.max(0, at - s.start);
    if (at < s.start) return s.o0;
  }
  return null;
}

export default function BrollPanel({ job, clip, pieces, total, locked, onSaved }) {
  const [items, setItems] = useState(clip.broll || []);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const imageInput = useRef(null);
  const [words, setWords] = useState(null);
  useEffect(() => setItems(clip.broll || []), [clip.broll]);

  const save = async (next, ok) => {
    setItems(next);
    try {
      await api.updateClip(job.id, clip.id, { broll: next });
      if (ok) toast(ok);
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const patch = (id, p, persist = true, ok) => {
    const next = items.map((b) => (b.id === id ? { ...b, ...p } : b));
    if (persist) save(next, ok);
    else setItems(next);
  };
  const loadWords = async () => {
    if (words) return words;
    try {
      const w = await api.clipWords(job.id, clip.id);
      setWords(w);
      return w;
    } catch (e) {
      toast(e.message, "bad");
      return [];
    }
  };

  const add = async () => {
    const w = await loadWords();
    const first = w[Math.min(5, Math.max(0, w.length - 1))];
    const id = Math.random().toString(36).slice(2, 10);
    const item = { id, file: null, src_start: 0, dur: 3, at: first?.start ?? clip.start, anchor: anchorFrom(w, first), box: [0, 0, 1, 1], fit: "cover", volume: 0.2, status: "vorschlag", spiel: "", szene: "", suche: "", grund: "" };
    setItems([...items, item]);
    setOpen(id);
  };

  const addImage = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const [{ path }, w] = await Promise.all([api.uploadBrollImage(file), loadWords()]);
      const first = w[Math.min(5, Math.max(0, w.length - 1))];
      const id = Math.random().toString(36).slice(2, 10);
      await save([...items, { id, file: path, src_start: 0, dur: 4, at: first?.start ?? clip.start, anchor: anchorFrom(w, first), box: IMAGE_BOX, fit: "contain", volume: 0, status: "aktiv", szene: file.name.replace(/\.[^.]+$/, ""), spiel: "", suche: "", grund: "" }], "Bild eingeblendet. Unten Stelle und Platz wählen.");
      setOpen(id);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setUploading(false);
    }
  };

  const suggest = async () => {
    setBusy(true);
    try {
      await api.suggestBroll(job.id, clip.id);
      toast("KI-Vorschläge da – Material wählen und übernehmen");
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mg-panel">
      <div className="row-between broll-top">
        <h3 className="profile-h" style={{ margin: 0 }}>Einblendungen</h3>
        <div className="sb-actions">
          <button className="btn sm" disabled={busy || locked} onClick={suggest} title="KI sucht Stellen, an denen eine Gameplay-Szene das Gesagte zeigt">
            {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{busy ? "KI sucht …" : "KI: Stellen finden"}
          </button>
          <button className="btn sm" disabled={locked || uploading} onClick={() => imageInput.current.click()} title="PNG, JPG oder WebP hochladen und einblenden">
            {uploading ? <Loader2 size={13} className="spin" /> : <ImagePlus size={13} />}Bild hochladen</button>
          <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { addImage(e.target.files[0]); e.target.value = ""; }} />
          <button className="btn sm" disabled={locked} onClick={add}><Plus size={13} />Einblendung</button>
        </div>
      </div>
      <p className="muted small">Kurze Szenen oder Bilder über dem Short, z. B. Gameplay, ein Screenshot oder ein Cover zu dem, worüber gerade gesprochen wird. Startet an einer Textstelle (bleibt bei Jump-Cuts richtig), Untertitel bleiben darüber. Wirkt beim nächsten Rendern.</p>
      {items.length === 0 && <div className="empty-small">Keine Einblendungen.</div>}
      <div className="broll-list">
        {items.map((b) => (
          <BrollItem key={b.id} b={b} open={open === b.id} onToggle={() => setOpen(open === b.id ? null : b.id)}
            t0={outTime(b.at, pieces)} total={total} loadWords={loadWords} words={words}
            onPatch={(p, persist, ok) => patch(b.id, p, persist, ok)} onSave={() => save(items)}
            onDelete={() => save(items.filter((x) => x.id !== b.id), "Einblendung entfernt")} />
        ))}
      </div>
    </section>
  );
}

function anchorFrom(words, w) {
  if (!w) return "";
  const i = words.indexOf(w);
  return words.slice(i, i + 5).map((x) => x.word).join(" ");
}

function BrollItem({ b, open, onToggle, t0, total, loadWords, words, onPatch, onSave, onDelete }) {
  const [pick, setPick] = useState(false);
  const [yt, setYt] = useState(false);
  const [info, setInfo] = useState(null);
  const [srcT, setSrcT] = useState(b.src_start);
  const canvas = useRef(null);
  const wordBox = useRef(null);
  useEffect(() => setSrcT(b.src_start), [b.src_start]);
  useEffect(() => {
    setInfo(null);
    if (b.file && open && !image) api.maskSourceInfo(b.file).then(setInfo).catch(() => setInfo(null));
  }, [b.file, open]);
  useEffect(() => { if (open) loadWords(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // gewähltes Startwort in der Wortliste sichtbar machen (nur die Liste scrollen, nicht das Studio)
  useEffect(() => {
    const box = wordBox.current, on = box?.querySelector(".broll-word.on");
    if (box && on) box.scrollTop = on.offsetTop - box.offsetTop - 30;
  }, [open, words]);
  // Vorschaubild erst nach kurzer Ruhe (Regler)
  const [frameT, setFrameT] = useState(b.src_start);
  useEffect(() => { const id = setTimeout(() => setFrameT(srcT), 250); return () => clearTimeout(id); }, [srcT]);
  const snap = useMemo(() => snapper({ x: [0, 0.5, 1], y: [0, 1 / 3, 0.5, 2 / 3, 1] }), []);
  const isSuggestion = b.status !== "aktiv";
  const image = isImage(b.file);
  const thumb = !b.file ? null : image ? mediaUrl(b.file) : frameUrl(b.file, frameT);
  const swap = useRef(null);
  const replace = async (file) => {
    if (!file) return;
    try {
      const { path } = await api.uploadBrollImage(file);
      onPatch({ file: path, szene: file.name.replace(/\.[^.]+$/, "") }, true, "Bild getauscht");
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  return (
    <div className={`broll-item ${open ? "open" : ""} ${isSuggestion ? "suggest" : ""}`}>
      <div className="broll-row" onClick={onToggle}>
        <div className="broll-thumb">{thumb ? <img src={image ? thumb : frameUrl(b.file, b.src_start)} alt="" /> : <Film size={16} />}</div>
        <div className="broll-text">
          <strong className="ellipsis">{b.spiel ? `${b.spiel}${b.szene ? ` – ${b.szene}` : ""}` : b.quelle_titel || (image && b.szene) || fname(b.file) || "Neue Einblendung"}</strong>
          <span className="muted small ellipsis">
            ab „{b.anchor || "…"}“ · {t0 != null ? `bei ${fmt(t0)} im Short` : "außerhalb des Clips"} · {b.dur.toString().replace(".", ",")} s{image ? " · Bild" : b.volume > 0 ? ` · Ton ${Math.round(b.volume * 100)} %` : " · stumm"}
          </span>
        </div>
        {isSuggestion ? <span className="chip-soft warn-text">{b.file ? "noch nicht übernommen" : "KI-Vorschlag · Material fehlt"}</span> : <span className="chip-soft ok-text"><Check size={12} />aktiv</span>}
        <button className="icon-btn sm danger" onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Entfernen"><Trash2 size={13} /></button>
      </div>

      {open && (
        <div className="broll-edit">
          {b.grund && <p className="muted small"><Sparkles size={12} className="inline-ico" /> {b.grund}</p>}
          <div className="broll-grid">
            <div className="broll-col">
              <div className="field"><span>Material</span>
                <div className="broll-material">
                  {image ? <><button className="btn sm" onClick={() => swap.current.click()}><ImagePlus size={13} />Anderes Bild</button>
                    <input ref={swap} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { replace(e.target.files[0]); e.target.value = ""; }} /></> : <>
                  <button className="btn sm" onClick={() => setPick(true)}><FolderOpen size={13} />{b.file ? "Andere Datei" : "Video von der Platte"}</button>
                  <button className="btn sm" onClick={() => setYt(true)} title="Auf YouTube suchen, Stelle wählen, nur diesen Abschnitt laden"><Search size={13} />Auf YouTube suchen</button></>}
                </div>
                {b.quelle_url ? (
                  <span className="muted small ellipsis" title={b.quelle_titel}>
                    Quelle: <a href={`${b.quelle_url}&t=${Math.floor(b.quelle_start || 0)}s`} target="_blank" rel="noreferrer">{b.quelle_kanal || "YouTube"} – {b.quelle_titel} <ExternalLink size={11} className="inline-ico" /></a> ab {fmt(b.quelle_start || 0)}
                  </span>
                ) : (
                  <>
                    {b.file && <span className="muted small ellipsis" title={b.file}>Datei: {fname(b.file)}</span>}
                    {b.suche && <span className="muted small">Suchbegriff: {b.suche}</span>}
                  </>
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
              <div className="broll-fields">
                <label className="field" style={{ width: 100 }}><span>Länge (s)</span>
                  <input type="number" min="0.5" max={MAX_DUR} step="0.5" value={b.dur} onChange={(e) => onPatch({ dur: +e.target.value }, false)} onBlur={onSave} /></label>
                {!image && <label className="field grow"><span>Ton <em>{b.volume > 0 ? `${Math.round(b.volume * 100)} %` : "stumm"}</em></span>
                  <div className="ton-row">
                    <button className="icon-btn sm" onClick={() => onPatch({ volume: b.volume > 0 ? 0 : 0.2 })} title={b.volume > 0 ? "Stumm" : "Ton an"}>{b.volume > 0 ? <Volume2 size={14} /> : <VolumeX size={14} />}</button>
                    <input type="range" min="0" max="1" step="0.05" value={b.volume} className="grow" onChange={(e) => onPatch({ volume: +e.target.value }, false)} onPointerUp={onSave} onKeyUp={onSave} />
                  </div>
                </label>}
              </div>
              <div className="field"><span>Startet ab <em>– Wort anklicken</em></span>
                <div className="broll-words" ref={wordBox}>
                  {!words && <Loader2 size={14} className="spin muted" />}
                  {(words || []).map((w, i) => (
                    <button key={i} className={`broll-word ${Math.abs(w.start - b.at) < 0.02 ? "on" : ""} ${w.start > b.at && w.start < b.at + b.dur ? "in" : ""}`}
                      onClick={() => onPatch({ at: w.start, anchor: anchorFrom(words, w) })}>{w.word}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="broll-col place">
              <div className="field"><span>Platz im Short</span></div>
              <div className="broll-canvas" ref={canvas}>
                <div className="broll-canvas-sub">Untertitel bleiben darüber</div>
                <Box box={b.box} color="#f97316" selected container={canvas} onSelect={() => {}} snap={snap} aspect={9 / 16}
                  onChange={(box) => onPatch({ box }, false)} onEnd={onSave}>
                  <div className="mbox-clip">{thumb && <img className={`broll-canvas-img ${b.fit}`} src={thumb} alt="" />}</div>
                </Box>
              </div>
              <div className="broll-presets">
                {PRESETS.map(([label, box, fit]) => (
                  <button key={label} className="btn sm" onClick={() => onPatch({ box, fit })}>{label}</button>
                ))}
              </div>
              <div className="segmented wide">
                <button className={b.fit === "cover" ? "active" : ""} onClick={() => onPatch({ fit: "cover" })}>Füllen</button>
                <button className={b.fit === "contain" ? "active" : ""} onClick={() => onPatch({ fit: "contain" })}>Einpassen</button>
              </div>
            </div>
          </div>
          <div className="row-between">
            <span className="muted small">{t0 != null && t0 + b.dur > total ? "Läuft übers Clip-Ende hinaus – wird gekürzt." : ""}</span>
            {isSuggestion ? (
              <button className="btn sm primary" disabled={!b.file} onClick={() => onPatch({ status: "aktiv" }, true, "Einblendung übernommen")}>
                <Check size={13} />{b.file ? "Übernehmen" : "Erst Material wählen"}
              </button>
            ) : (
              <button className="btn sm ghost" onClick={() => onPatch({ status: "vorschlag" }, true, "Einblendung deaktiviert")}>Deaktivieren</button>
            )}
          </div>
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
