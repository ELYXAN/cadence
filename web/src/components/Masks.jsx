import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Copy, Crop, Eye, FolderOpen, ImagePlus, Loader2, Plus, RotateCcw, Save, ScanFace, Scaling,
  SquareDashed, Trash2, Type,
} from "lucide-react";
import { ask } from "../ask.js";
import { api } from "../api.js";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";

// Masken-Editor: eigene Hochformat-Layouts pro Quelle/Szene.
// Links das Standbild der Quelle mit den Ausschnitten, rechts das 9:16-Bild, wie es gerendert wird.
// Alle Koordinaten relativ (0..1): src zur Quelle, dst zum 1080×1920-Bild (siehe cadence/masks.py).

export const ARTEN = [["gaming", "Gaming"], ["gespraech", "Gespräch"], ["sonstiges", "Sonstiges"]];
const COLORS = ["#f97316", "#3b82f6", "#22c55e", "#a78bfa", "#eab308", "#ec4899", "#14b8a6"];
const CW = 1080, CH = 1920;
const SNAP = 0.012;

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const assetUrl = (id, f) => `/api/masks/${id}/assets/${encodeURIComponent(f)}`;
export const frameUrl = (path, t) => `/api/masks/frame?path=${encodeURIComponent(path)}&t=${(+t).toFixed(2)}`;

// Kleines Schema-Symbol einer Maske (für Listen und „Neuer Job“)
export function MaskIcon({ mask, size = 54 }) {
  const crops = (mask.layers || []).filter((l) => l.type === "crop");
  const imgs = (mask.layers || []).filter((l) => l.type === "image");
  return (
    <svg viewBox="0 0 36 64" style={{ height: size, width: (size * 36) / 64 }} className="mask-icon">
      <rect x="1" y="1" width="34" height="62" rx="5" />
      {crops.map((l, i) => (
        <rect key={l.id} x={1 + l.dst[0] * 34} y={1 + l.dst[1] * 62} width={l.dst[2] * 34} height={l.dst[3] * 62} rx="1.5"
          style={{ stroke: COLORS[i % COLORS.length], opacity: 0.9 }} />
      ))}
      {imgs.map((l) => (
        <rect key={l.id} x={1 + l.dst[0] * 34} y={1 + l.dst[1] * 62} width={l.dst[2] * 34} height={l.dst[3] * 62} rx="1" strokeDasharray="2 1.5" />
      ))}
      {mask.subtitles && <line x1="8" x2="28" y1={1 + mask.subtitles.y * 62} y2={1 + mask.subtitles.y * 62} strokeWidth="2.5" />}
    </svg>
  );
}

export default function Masks({ maskId }) {
  const [masks, setMasks] = useState(null);
  const [newName, setNewName] = useState("");
  const activeId = maskId || masks?.[0]?.id || null;

  const load = useCallback(async () => {
    try {
      setMasks(await api.masks());
    } catch (e) {
      toast(e.message, "bad");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async (copyFrom = null) => {
    try {
      const m = await api.createMask(copyFrom ? "" : newName || "Neue Maske", copyFrom);
      setNewName("");
      await load();
      window.location.hash = `#/masken/${m.id}`;
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  if (!masks) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  return (
    <div className="page wide">
      <header className="page-head">
        <h1>Masken</h1>
        <p className="muted">
          Deine gespeicherten Layout-Vorlagen, eine pro Szene. Am schnellsten baust du sie direkt im Clip-Studio im
          Schritt „Layout“: Dort siehst du sofort den fertigen Short und speicherst das Ergebnis als Vorlage.
        </p>
      </header>
      <div className="mask-list">
        {masks.map((m) => (
          <a key={m.id} href={`#/masken/${m.id}`} className={`mask-chip ${m.id === activeId ? "active" : ""}`} title={m.notiz || m.name}>
            <MaskIcon mask={m} size={30} />
            <span className="style-item-text">
              <span className="ellipsis">{m.name}</span>
              <span className="muted small">{ARTEN.find((a) => a[0] === m.art)?.[1]} · {m.layers.length} Ebenen</span>
            </span>
          </a>
        ))}
        <div className="mask-new">
          <input placeholder="Neue Maske, z. B. Trophy Hour" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
          <button className="btn" onClick={() => create()}><Plus size={15} />Anlegen</button>
        </div>
      </div>
      {activeId ? (
        <MaskEditor key={activeId} maskId={activeId} onSaved={load} onCopy={() => create(activeId)}
          onDeleted={async () => { window.location.hash = "#/masken"; await load(); }} />
      ) : (
        <div className="empty"><SquareDashed size={28} /><div>Leg oben deine erste Maske an – z. B. eine pro Stream-Overlay.</div></div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Ziehen & Skalieren

// Verschiebt/skaliert eine Box [x,y,w,h] (relativ) anhand der Mausbewegung im Container.
function dragBox(e, container, box, mode, onMove, opts = {}) {
  e.preventDefault();
  e.stopPropagation();
  const rect = container.getBoundingClientRect();
  const sx = e.clientX, sy = e.clientY;
  const [x0, y0, w0, h0] = box;
  const ratio = w0 / h0;
  const target = e.currentTarget;
  target.setPointerCapture?.(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - sx) / rect.width, dy = (ev.clientY - sy) / rect.height;
    let [x, y, w, h] = [x0, y0, w0, h0];
    if (mode === "move") {
      x = clamp(x0 + dx, 0, 1 - w0);
      y = clamp(y0 + dy, 0, 1 - h0);
    } else {
      if (mode.includes("w")) { x = clamp(x0 + dx, 0, x0 + w0 - 0.02); w = x0 + w0 - x; }
      if (mode.includes("e")) { w = clamp(w0 + dx, 0.02, 1 - x0); }
      if (mode.includes("n")) { y = clamp(y0 + dy, 0, y0 + h0 - 0.02); h = y0 + h0 - y; }
      if (mode.includes("s")) { h = clamp(h0 + dy, 0.02, 1 - y0); }
      if ((ev.shiftKey || opts.lockRatio) && mode.length === 2) {
        // Seitenverhältnis halten (in Pixeln des Containers)
        const pr = ratio * (opts.aspect || 1);
        const hh = (w * (opts.aspect || 1)) / pr;
        if (mode.includes("n")) y = y + h - hh;
        h = hh;
        if (y < 0 || y + h > 1) return;
      }
    }
    const free = [x, y, w, h];
    if (opts.snap && !ev.altKey) [x, y, w, h] = opts.snap(free, mode);
    if (opts.keep && mode.length === 2) {
      // Ecke mit festem Seitenverhältnis: gegenüberliegende Ecke bleibt stehen, höchstens bis zum Bildrand
      const west = mode.includes("w"), north = mode.includes("n");
      const want = w !== free[2] ? w : h !== free[3] ? h * ratio : Math.abs(w - w0) > Math.abs(h * ratio - w0) ? w : h * ratio;
      w = clamp(want, 0.04, Math.min(west ? x0 + w0 : 1 - x0, (north ? y0 + h0 : 1 - y0) * ratio));
      h = w / ratio;
      x = west ? x0 + w0 - w : x0;
      y = north ? y0 + h0 - h : y0;
    }
    // Rundungsreste am Bildrand schließen, sonst bleibt beim Rendern ein Spalt
    let [r, b] = [x + w, y + h];
    if (x < 0.002) x = 0;
    if (y < 0.002) y = 0;
    if (r > 0.998) r = 1;
    if (b > 0.998) b = 1;
    onMove([x, y, r - x, b - y].map((v) => Math.round(v * 10000) / 10000), mode);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    opts.onEnd?.();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

export function snapper(lines) {
  // lines: {x: [...], y: [...]} relative Positionen, an denen Kanten/Mitten einrasten
  const best = (vals, cands) => {
    let d = null;
    for (const v of vals) for (const c of cands) {
      const diff = c - v;
      if (Math.abs(diff) < SNAP && (d === null || Math.abs(diff) < Math.abs(d))) d = diff;
    }
    return d;
  };
  return ([x, y, w, h], mode) => {
    if (mode === "move") {
      const dx = best([x, x + w / 2, x + w], lines.x);
      const dy = best([y, y + h / 2, y + h], lines.y);
      if (dx !== null) x = clamp(x + dx, 0, 1 - w);
      if (dy !== null) y = clamp(y + dy, 0, 1 - h);
      return [x, y, w, h];
    }
    if (mode.includes("w")) { const d = best([x], lines.x); if (d !== null) { x += d; w -= d; } }
    if (mode.includes("e")) { const d = best([x + w], lines.x); if (d !== null) w += d; }
    if (mode.includes("n")) { const d = best([y], lines.y); if (d !== null) { y += d; h -= d; } }
    if (mode.includes("s")) { const d = best([y + h], lines.y); if (d !== null) h += d; }
    return [x, y, w, h];
  };
}

export function Box({ box, color, label, selected, container, onSelect, onChange, onEnd, snap, aspect, keep, dashed, children, className = "" }) {
  const start = (mode) => (e) => {
    if (e.button !== 0) return;
    onSelect();
    dragBox(e, container.current, box, mode, onChange, { snap, aspect, keep, onEnd });
  };
  return (
    <div className={`mbox ${selected ? "sel" : ""} ${dashed ? "dashed" : ""} ${className}`} onPointerDown={start("move")}
      style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%`, "--c": color }}>
      {children}
      {label && <span className="mbox-label">{label}</span>}
      {selected && ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((m) => (
        <span key={m} className={`mhandle ${m}`} onPointerDown={start(m)} />
      ))}
    </div>
  );
}

// Inhalt eines Ausschnitts im Hochformat: zeigt die Quellregion so, wie ffmpeg sie füllt/einpasst
function CropContent({ layer, src, frame }) {
  const [sx, sy, sw, sh] = layer.src;
  const DW = layer.dst[2] * CW, DH = layer.dst[3] * CH;
  const SW = sw * src.w, SH = sh * src.h;
  const s = layer.fit === "contain" ? Math.min(DW / SW, DH / SH) : Math.max(DW / SW, DH / SH);
  const RW = SW * s, RH = SH * s;
  return (
    <div className="mbox-clip">
      <div className="crop-region" style={{ left: `${((DW - RW) / 2 / DW) * 100}%`, top: `${((DH - RH) / 2 / DH) * 100}%`, width: `${(RW / DW) * 100}%`, height: `${(RH / DH) * 100}%` }}>
        {frame && <img src={frame} alt="" draggable={false} style={{ width: `${100 / sw}%`, height: `${100 / sh}%`, left: `${(-sx / sw) * 100}%`, top: `${(-sy / sh) * 100}%` }} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Editor

function MaskEditor({ maskId, onSaved, onCopy, onDeleted }) {
  const [mask, setMask] = useState(null);
  const [saved, setSaved] = useState("");
  const [sel, setSel] = useState(null);
  const [src, setSrc] = useState(null); // {w,h,duration}
  const [t, setT] = useState(0);
  const [frameT, setFrameT] = useState(0);
  const [jobs, setJobs] = useState([]);
  const [pick, setPick] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [history, setHistory] = useState([]);
  const srcRef = useRef(null);
  const dstRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    api.mask(maskId).then((m) => {
      setMask(m);
      setSaved(JSON.stringify(m));
      setT(m.source?.t || 0);
      setFrameT(m.source?.t || 0);
      setSel(m.layers.find((l) => l.type === "crop")?.id || null);
    }).catch((e) => toast(e.message, "bad"));
    api.jobs().then(setJobs).catch(() => {});
  }, [maskId]);

  const path = mask?.source?.path;
  useEffect(() => {
    setSrc(null);
    if (!path) return;
    api.maskSourceInfo(path).then((i) => {
      setSrc(i);
      setMask((m) => (m.source.w === i.w && m.source.h === i.h ? m : { ...m, source: { ...m.source, w: i.w, h: i.h } }));
    }).catch((e) => toast(e.message, "bad"));
  }, [path]);

  // Standbild erst nach kurzer Ruhe neu laden (Schieberegler)
  useEffect(() => {
    const id = setTimeout(() => setFrameT(t), 250);
    return () => clearTimeout(id);
  }, [t]);

  const dirty = mask && JSON.stringify({ ...mask, source: { ...mask.source, t } }) !== saved;
  const frame = path ? frameUrl(path, frameT) : null;
  const srcInfo = src || { w: mask?.source?.w || 1920, h: mask?.source?.h || 1080 };

  const update = (fn, record = true) => {
    if (record) setHistory((h) => [...h.slice(-49), mask]);
    setMask((m) => (typeof fn === "function" ? fn(m) : fn));
    setPreview(null);
  };
  const setLayer = (id, patch, record = false) =>
    update((m) => ({ ...m, layers: m.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }), record);
  const undo = () => {
    if (!history.length) return;
    setMask(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setPreview(null);
  };
  // vor dem Ziehen einmal den Stand merken (für Rückgängig)
  const remember = () => setHistory((h) => [...h.slice(-49), mask]);

  const crops = mask?.layers.filter((l) => l.type === "crop") || [];
  const images = mask?.layers.filter((l) => l.type === "image") || [];
  const color = (l) => cropColor(mask, l);
  const selected = mask?.layers.find((l) => l.id === sel);

  // Einrasten im Hochformat: Ränder, Mitte, Drittel und Kanten der anderen Ebenen
  const dstSnap = useMemo(() => {
    if (!mask) return null;
    const others = mask.layers.filter((l) => l.id !== sel);
    return snapper({
      x: [0, 0.5, 1, ...others.flatMap((l) => [l.dst[0], l.dst[0] + l.dst[2]])],
      y: [0, 1 / 3, 0.5, 2 / 3, 1, ...others.flatMap((l) => [l.dst[1], l.dst[1] + l.dst[3]])],
    });
  }, [mask, sel]);
  const srcSnap = useMemo(() => snapper({ x: [0, 1], y: [0, 1] }), []);

  // Pfeiltasten verschieben die gewählte Ebene im Hochformat (Umschalt: größere Schritte), Strg+Z rückgängig
  useEffect(() => {
    const on = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); undo(); return; }
      if (!selected || !e.key.startsWith("Arrow")) return;
      e.preventDefault();
      const st = e.shiftKey ? 0.02 : 0.0025;
      const [x, y, w, h] = selected.dst;
      const nx = clamp(x + (e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0), 0, 1 - w);
      const ny = clamp(y + (e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0), 0, 1 - h);
      setLayer(selected.id, { dst: [nx, ny, w, h] }, true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!mask) return <div className="skeleton hero-skeleton" />;

  const save = async () => {
    setBusy("save");
    try {
      const m = await api.updateMask(maskId, { ...mask, source: { ...mask.source, t } });
      setMask(m);
      setSaved(JSON.stringify(m));
      toast("Maske gespeichert");
      onSaved();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy("");
    }
  };

  const realPreview = async () => {
    if (!path) return toast("Erst ein Video als Quelle wählen.", "bad");
    setBusy("preview");
    try {
      setPreview(await api.maskPreview(maskId, { ...mask, source: { ...mask.source, t } }, path, t));
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy("");
    }
  };

  const findFacecam = async () => {
    if (!path) return toast("Erst ein Video als Quelle wählen.", "bad");
    setBusy("face");
    try {
      const r = await api.maskFacecam(path, t);
      if (!r.box) return toast("Keine Facecam gefunden – bitte von Hand ziehen.", "bad");
      const target = facecamTarget(mask, sel);
      setLayer(target.id, { src: r.box }, true);
      setSel(target.id);
      toast(`Facecam gefunden → „${target.name}“`);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy("");
    }
  };

  const newCrop = () => {
    const l = addCrop(mask);
    update(l.apply);
    setSel(l.id);
  };

  const uploadImage = async (file) => {
    if (!file) return;
    setBusy("upload");
    try {
      const { file: name } = await api.uploadMaskAsset(maskId, file);
      const layer = await addImage(file, name);
      update((m) => ({ ...m, layers: [...m.layers, layer] }));
      setSel(layer.id);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy("");
    }
  };

  const del = async () => {
    if (!(await ask({ title: `Maske „${mask.name}“ löschen?`, text: "Videos, die sie schon nutzen, behalten ihre Kopie.", ok: "Löschen", danger: true }))) return;
    try {
      await api.deleteMask(maskId);
      toast("Maske gelöscht");
      onDeleted();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const bg = mask.background;
  const pxInfo = (b, W, H) => `${Math.round(b[2] * W)}×${Math.round(b[3] * H)} px`;

  return (
    <div className="mask-editor">
      <div className="card mask-toolbar">
        <input className="mask-name" value={mask.name} onChange={(e) => update({ ...mask, name: e.target.value }, false)} />
        <div className="segmented" title="Art des Inhalts – hilft der KI bei der Clip-Auswahl">
          {ARTEN.map(([v, l]) => (
            <button key={v} className={mask.art === v ? "active" : ""} onClick={() => update({ ...mask, art: v })}>{l}</button>
          ))}
        </div>
        <span className="push" />
        <button className="icon-btn" onClick={undo} disabled={!history.length} title="Rückgängig (Strg+Z)"><RotateCcw size={15} /></button>
        <button className="icon-btn" onClick={onCopy} title="Als Kopie anlegen"><Copy size={15} /></button>
        <button className="icon-btn danger" onClick={del} title="Maske löschen"><Trash2 size={15} /></button>
        <button className="btn" onClick={realPreview} disabled={!path || !!busy}>
          {busy === "preview" ? <Loader2 size={15} className="spin" /> : <Eye size={15} />}Echte Vorschau
        </button>
        <button className="btn primary" onClick={save} disabled={!dirty || !!busy}>
          {busy === "save" ? <Loader2 size={15} className="spin" /> : <Save size={15} />}{dirty ? "Speichern" : "Gespeichert"}
        </button>
      </div>

      {/* Quelle */}
      <div className="card mask-source-bar">
        <FolderOpen size={15} className="muted" />
        <select value={jobs.find((j) => j.video === path)?.id || ""} onChange={(e) => {
          const j = jobs.find((x) => x.id === e.target.value);
          if (j) update((m) => ({ ...m, source: { ...m.source, path: j.video } }));
        }}>
          <option value="">{path ? path.split(/[\\/]/).pop() : "Standbild aus einem Job wählen …"}</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
        </select>
        <button className="btn sm" onClick={() => setPick(pick === "source" ? false : "source")}>{pick === "source" ? "Schließen" : "Andere Datei …"}</button>
        {src && (
          <div className="mask-time">
            <input type="range" min="0" max={Math.max(1, src.duration)} step="0.5" value={t} onChange={(e) => setT(+e.target.value)} />
            <span className="muted small mono">{fmtT(t)} / {fmtT(src.duration)}</span>
          </div>
        )}
      </div>
      {pick && (
        <div className="card">
          <FileBrowser selected={path} onSelect={(p) => { update((m) => ({ ...m, source: { ...m.source, path: p } })); setPick(false); }} />
        </div>
      )}

      <div className="mask-stage">
        <div className="card mask-panel">
          <div className="mask-panel-head">
            <strong>Quelle</strong>
            <span className="muted small">was aus dem Video genommen wird</span>
            <button className="btn sm push" onClick={findFacecam} disabled={!path || !!busy} title="Facecam automatisch suchen (setzt den gewählten Ausschnitt)">
              {busy === "face" ? <Loader2 size={14} className="spin" /> : <ScanFace size={14} />}Facecam suchen
            </button>
          </div>
          <div className="mask-src" ref={srcRef} style={{ aspectRatio: `${srcInfo.w} / ${srcInfo.h}` }} onPointerDown={() => setSel(null)}>
            {frame ? <img src={frame} alt="" draggable={false} /> : <div className="mask-src-empty">Wähle oben ein Video, um ein Standbild zu laden.</div>}
            {crops.map((l) => (
              <Box key={l.id} box={l.src} color={color(l)} label={l.name} selected={sel === l.id} container={srcRef}
                onSelect={() => { if (sel !== l.id) setSel(l.id); remember(); }} onChange={(b) => setLayer(l.id, { src: b })} snap={srcSnap}
                aspect={srcInfo.w / srcInfo.h} />
            ))}
          </div>
          {selected?.type === "crop" && <div className="muted small">„{selected.name}“: {pxInfo(selected.src, srcInfo.w, srcInfo.h)} aus der Quelle → {pxInfo(selected.dst, CW, CH)} im Short</div>}
        </div>

        <div className="card mask-panel tall">
          <div className="mask-panel-head">
            <strong>Short 9:16</strong>
            <span className="muted small" title="Alt = ohne Einrasten · Umschalt = Seitenverhältnis halten · Pfeiltasten = verschieben · Strg+Z = rückgängig">Alt · Umschalt · Pfeile</span>
          </div>
          <div className="mask-dst-wrap">
            <div className="mask-dst" ref={dstRef} onPointerDown={() => setSel(null)}
              style={{ background: bg.type === "color" ? bg.color : "#000" }}>
              {bg.type === "blur" && frame && <img className="mask-bg blur" src={frame} alt="" draggable={false} />}
              {bg.type === "image" && bg.image && <img className="mask-bg" src={assetUrl(maskId, bg.image)} alt="" draggable={false} />}
              {crops.map((l) => (
                <Box key={l.id} box={l.dst} color={color(l)} label={l.name} selected={sel === l.id} container={dstRef}
                  onSelect={() => { if (sel !== l.id) setSel(l.id); remember(); }} onChange={(b) => setLayer(l.id, { dst: b })} snap={dstSnap} aspect={CW / CH}>
                  <CropContent layer={l} src={srcInfo} frame={frame} />
                </Box>
              ))}
              {images.map((l) => (
                <Box key={l.id} box={l.dst} color="#fafafa" label={sel === l.id ? l.name : null} selected={sel === l.id} container={dstRef} dashed
                  onSelect={() => { if (sel !== l.id) setSel(l.id); remember(); }} onChange={(b) => setLayer(l.id, { dst: b })} snap={dstSnap} aspect={CW / CH}>
                  <div className="mbox-clip"><img className="mask-img" src={assetUrl(maskId, l.file)} alt="" draggable={false} /></div>
                </Box>
              ))}
              <div className={`mask-subs ${sel === "subs" ? "sel" : ""}`} style={{ top: `${mask.subtitles.y * 100}%` }}
                onPointerDown={(e) => {
                  setSel("subs");
                  remember();
                  dragBox(e, dstRef.current, [0, mask.subtitles.y - 0.02, 1, 0.04], "move",
                    (b) => update((m) => ({ ...m, subtitles: { y: clamp(b[1] + 0.02, 0.05, 0.95) } }), false));
                }}>
                <span>SO SEHEN DIE <b>UNTERTITEL</b> AUS</span>
              </div>
            </div>
          </div>
        </div>

        <div className="mask-side">
          {preview && (
            <div className="card mask-preview">
              <div className="mask-panel-head"><strong>Echte Vorschau</strong><span className="muted small">so rendert ffmpeg</span>
                <button className="btn sm ghost push" onClick={() => setPreview(null)}>Schließen</button></div>
              <img src={preview} alt="Echte Vorschau" />
            </div>
          )}
          <LayerPanel mask={mask} sel={sel} setSel={setSel} change={update} srcSize={srcInfo} subs
            uploadBackground={async (f) => (await api.uploadMaskAsset(maskId, f)).file}>
            <div className="mask-add">
              <button className="btn sm" onClick={newCrop}><Crop size={14} />Ausschnitt</button>
              <button className="btn sm" onClick={() => fileRef.current?.click()} disabled={busy === "upload"}><ImagePlus size={14} />Bild / Logo</button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { uploadImage(e.target.files[0]); e.target.value = ""; }} />
            </div>
          </LayerPanel>

          <div className="card">
            <label className="field"><span>Notiz <em>(wofür ist die Maske?)</em></span>
              <textarea rows={3} value={mask.notiz} onChange={(e) => update({ ...mask, notiz: e.target.value }, false)} placeholder="z. B. Trophy Hour ab Folge 20: Cam rechts, Chat darunter" />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Gemeinsam mit dem Clip-Studio (MaskStudio.jsx)

export const cropColor = (mask, layer) =>
  COLORS[Math.max(0, mask.layers.filter((l) => l.type === "crop").findIndex((l) => l.id === layer.id)) % COLORS.length];

/** Welcher Ausschnitt die gefundene Facecam bekommt: einer mit „cam“ im Namen, sonst der gewählte, sonst der erste. */
export const facecamTarget = (mask, sel) => {
  const crops = mask.layers.filter((l) => l.type === "crop");
  return crops.find((l) => /cam/i.test(l.name)) || crops.find((l) => l.id === sel) || crops[0];
};

/** Neuer Ausschnitt, unter den Bildern: {id, apply(mask)} */
export function addCrop(mask) {
  const id = `l${Date.now().toString(36)}`;
  const n = mask.layers.filter((l) => l.type === "crop").length + 1;
  const layer = { id, type: "crop", name: `Ausschnitt ${n}`, src: [0.3, 0.3, 0.4, 0.4], dst: [0.1, 0.35, 0.8, 0.3], fit: "cover" };
  return {
    id,
    apply: (m) => {
      const at = m.layers.findIndex((l) => l.type === "image");
      const layers = [...m.layers];
      layers.splice(at < 0 ? layers.length : at, 0, layer);
      return { ...m, layers };
    },
  };
}

/** Bild-Ebene zu einer hochgeladenen Datei, im Seitenverhältnis des Bildes. */
export async function addImage(file, name) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => {});
  URL.revokeObjectURL(url);
  const ar = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
  const w = 0.6, h = Math.min(0.9, (w * CW) / ar / CH);
  return { id: `i${Date.now().toString(36)}`, type: "image", name: file.name.replace(/\.[^.]+$/, "").slice(0, 40), file: name, dst: [0.2, 0.05, w, h] };
}

/** Ebenen, gewählter Ausschnitt und Hintergrund. change(fn, merken?) ändert die Maske. */
export function LayerPanel({ mask, sel, setSel, change, srcSize, uploadBackground, subs = false, children }) {
  const bgFile = useRef(null);
  const crops = mask.layers.filter((l) => l.type === "crop");
  const images = mask.layers.filter((l) => l.type === "image");
  const selected = crops.find((l) => l.id === sel);
  const bg = mask.background || {};
  const setLayer = (id, patch, record = true) => change((m) => ({ ...m, layers: m.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }), record);
  const setBg = (patch, record = true) => change((m) => ({ ...m, background: { ...m.background, ...patch } }), record);

  const move = (id, dir) => change((m) => {
    const layers = [...m.layers];
    const i = layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (j < 0 || j >= layers.length || layers[j].type !== layers[i].type) return m;
    [layers[i], layers[j]] = [layers[j], layers[i]];
    return { ...m, layers };
  });
  const remove = (l) => {
    if (l.type === "crop" && crops.length <= 1) return toast("Mindestens ein Ausschnitt muss bleiben.", "bad");
    change((m) => ({ ...m, layers: m.layers.filter((x) => x.id !== l.id) }));
    setSel(null);
  };
  // Quellausschnitt auf das Seitenverhältnis des Zielfelds bringen (nichts wird beim Füllen abgeschnitten)
  const matchAspect = (l) => {
    const W = srcSize?.w || 1920, H = srcSize?.h || 1080;
    const target = (l.dst[2] * CW) / (l.dst[3] * CH);
    let [x, y, w, h] = l.src;
    const cx = x + w / 2, cy = y + h / 2;
    if ((w * W) / (h * H) > target) w = (h * H * target) / W;
    else h = (w * W) / target / H;
    w = Math.min(w, 1); h = Math.min(h, 1);
    setLayer(l.id, { src: [clamp(cx - w / 2, 0, 1 - w), clamp(cy - h / 2, 0, 1 - h), w, h] });
  };
  const pickBg = async (file) => {
    if (!file) return;
    try {
      const image = await uploadBackground(file);
      setBg({ type: "image", image });
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const row = (l) => (
    <LayerRow key={l.id} l={l} color={l.type === "crop" ? cropColor(mask, l) : null} icon={l.type === "crop" ? <Crop size={14} /> : <ImagePlus size={14} />}
      sel={sel === l.id} onSel={() => setSel(l.id)} onName={(name) => setLayer(l.id, { name }, false)}
      onUp={() => move(l.id, 1)} onDown={() => move(l.id, -1)} onDel={() => remove(l)} />
  );

  return (
    <>
      <div className="card">
        <div className="mask-panel-head"><strong title="Oben in der Liste liegt vorne. Bilder liegen immer über den Ausschnitten.">Ebenen</strong></div>
        <div className="mask-layers">
          {[...images].reverse().map(row)}
          {[...crops].reverse().map(row)}
          {subs && (
            <button className={`mask-layer ${sel === "subs" ? "sel" : ""}`} onClick={() => setSel("subs")}>
              <Type size={14} /><span className="ellipsis">Untertitel</span><span className="muted small push">{Math.round(mask.subtitles.y * 100)} %</span>
            </button>
          )}
        </div>
        {children}
      </div>

      {selected && (
        <div className="card">
          <div className="mask-panel-head"><strong>{selected.name}</strong></div>
          <div className="field"><span>Ins Feld bringen</span>
            <div className="segmented wide">
              <button className={selected.fit !== "contain" ? "active" : ""} onClick={() => setLayer(selected.id, { fit: "cover" })}>Füllen</button>
              <button className={selected.fit === "contain" ? "active" : ""} onClick={() => setLayer(selected.id, { fit: "contain" })}>Einpassen</button>
            </div>
          </div>
          <button className="btn sm block" title="Bringt den Quellrahmen aufs Seitenverhältnis des Felds, dann wird nichts abgeschnitten" onClick={() => matchAspect(selected)}><Scaling size={14} />Quelle ans Feld anpassen</button>
        </div>
      )}

      <div className="card">
        <div className="mask-panel-head"><strong>Hintergrund</strong></div>
        <div className="segmented wide">
          <button className={bg.type === "blur" ? "active" : ""} onClick={() => setBg({ type: "blur" })}>Unscharf</button>
          <button className={bg.type === "color" ? "active" : ""} onClick={() => setBg({ type: "color" })}>Farbe</button>
          <button className={bg.type === "image" ? "active" : ""} onClick={() => (bg.image ? setBg({ type: "image" }) : bgFile.current?.click())}>Bild</button>
        </div>
        {bg.type === "color" && (
          <div className="mask-color">
            <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(bg.color) ? bg.color : "#000000"} onChange={(e) => setBg({ color: e.target.value }, false)} />
            <input value={bg.color} onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && setBg({ color: e.target.value }, false)} />
          </div>
        )}
        {bg.type === "image" && <button className="btn sm block" onClick={() => bgFile.current?.click()}><ImagePlus size={14} />Anderes Bild</button>}
        <input ref={bgFile} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { pickBg(e.target.files[0]); e.target.value = ""; }} />
      </div>
    </>
  );
}

function LayerRow({ l, color, icon, sel, onSel, onName, onUp, onDown, onDel }) {
  return (
    <div className={`mask-layer ${sel ? "sel" : ""}`} onClick={onSel}>
      <span className="mask-swatch" style={{ background: color || "transparent", borderStyle: color ? "solid" : "dashed" }}>{icon}</span>
      <input value={l.name} onChange={(e) => onName(e.target.value)} onClick={(e) => e.stopPropagation()} />
      <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onUp(); }} title="Nach vorne"><ArrowUp size={13} /></button>
      <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onDown(); }} title="Nach hinten"><ArrowDown size={13} /></button>
      <button className="icon-btn sm danger" onClick={(e) => { e.stopPropagation(); onDel(); }} title="Entfernen"><Trash2 size={13} /></button>
    </div>
  );
}
