import { useEffect, useMemo, useRef, useState } from "react";
import { Crop, ImagePlus, Loader2, Play, RotateCcw, Save, ScanFace, SquareDashed } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import Scope from "./Scope.jsx";
import { Box, LayerPanel, MaskIcon, addCrop, addImage, cropColor, facecamTarget, snapper } from "./Masks.jsx";

// Schritt „Layout“ im Clip-Studio: Maske bauen und im fertigen Short sehen, auf einem Bildschirm.
// Links das Quellvideo mit den Ausschnitten (SourceStage), daneben die Live-Vorschau, rechts Vorlagen und Ebenen.
// Bearbeitet wird die Kopie im Job (jobs.save_mask); „Als Vorlage speichern“ legt sie unter „Masken“ ab.

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

/** Arbeitsstand des Layouts: sofort sichtbar, speichert sich nach kurzer Ruhe selbst, mit Rückgängig. */
export function useMaskDraft({ job, clip, pv, scope, active, reload, setSaveState, flash }) {
  const [draft, setDraft] = useState(null);
  const [sel, setSel] = useState(null);
  const [history, setHistory] = useState([]);
  const mask = draft || pv?.look?.mask || null;
  const cur = useRef(null);
  cur.current = mask;
  const env = useRef({});
  env.current = { scope, reload };
  const pending = useRef(null);
  const timer = useRef(null);
  const chain = useRef(Promise.resolve());
  const grabbed = useRef(null);

  const flush = () => {
    clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) {
      chain.current = chain.current.then(async () => {
        try {
          await api.editClipMask(job.id, clip.id, p);
          if (!pending.current) flash();
          await env.current.reload();
        } catch (e) {
          setSaveState(null);
          toast(`Layout nicht gespeichert: ${e.message}`, "bad");
        }
      });
    }
    return chain.current;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => { flushRef.current(); }, []);

  const show = (next) => {
    cur.current = next;
    setDraft(next);
    pending.current = { mask: { background: next.background, layers: next.layers }, scope: env.current.scope };
    setSaveState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flushRef.current(), 450);
  };
  const remember = (m) => setHistory((h) => [...h.slice(-49), m]);
  /** Einzelne Änderung (ein Schritt für Rückgängig). */
  const change = (fn, record = true) => {
    const before = cur.current;
    const next = fn(before);
    if (next === before) return;
    if (record) remember(before);
    show({ ...next, angepasst: true });
  };
  /** Ziehen: grab() beim Anfassen, drag() bei jeder Bewegung – zählt als ein Schritt. */
  const grab = () => { grabbed.current = cur.current; };
  const drag = (fn) => {
    if (grabbed.current) { remember(grabbed.current); grabbed.current = null; }
    change(fn, false);
  };
  const undo = () => {
    if (!history.length) return;
    show(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
  };
  /** Zurück auf den Stand vom Server (nach Vorlagenwahl). */
  const reset = () => { setDraft(null); setHistory([]); setSel(null); };
  const discard = () => { clearTimeout(timer.current); pending.current = null; return chain.current; };
  const setLayer = (id, patch) => (m) => ({ ...m, layers: m.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) });

  useEffect(() => {
    if (!active) return;
    const on = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); undo(); return; }
      const l = cur.current?.layers.find((x) => x.id === sel);
      if (!l || !e.key.startsWith("Arrow")) return;
      e.preventDefault();
      const st = e.shiftKey ? 0.02 : 0.0025;
      const [x, y, w, h] = l.dst;
      const dx = e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0;
      const dy = e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0;
      change(setLayer(sel, { dst: [clamp(x + dx, 0, 1 - w), clamp(y + dy, 0, 1 - h), w, h] }));
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  return { mask, sel, setSel, change, grab, drag, undo, canUndo: history.length > 0, reset, discard, flush, setLayer };
}

const SRC_SNAP = snapper({ x: [0, 1], y: [0, 1] });

/** Quellvideo (läuft mit der Vorschau mit) und die Rahmen: was daraus in den Short kommt. */
export function SourceStage({ job, clip, md, source, locked }) {
  const { mask, sel, setSel } = md;
  const stage = useRef(null);
  const file = useRef(null);
  const [busy, setBusy] = useState("");
  const crops = mask.layers.filter((l) => l.type === "crop");
  const setCanvas = useMemo(() => (el) => { source.current.canvas = el; }, [source]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast(e.message, "bad"); } finally { setBusy(""); }
  };
  const findFacecam = () => run("face", async () => {
    const r = await api.maskFacecam(job.video, source.current.t || clip.start);
    if (!r.box) return toast("Keine Facecam gefunden – bitte den Rahmen von Hand ziehen.", "bad");
    const target = facecamTarget(md.mask, sel);
    md.change(md.setLayer(target.id, { src: r.box }));
    setSel(target.id);
    toast(`Facecam gefunden → „${target.name}“`);
  });
  const upload = (f) => f && run("upload", async () => {
    await md.flush(); // erst speichern: „Nur dieser Clip“ legt dabei seinen eigenen Bildordner an
    const { file: name } = await api.uploadClipMaskAsset(job.id, clip.id, f);
    const layer = await addImage(f, name);
    md.change((m) => ({ ...m, layers: [...m.layers, layer] }));
    setSel(layer.id);
  });

  return (
    <div className="src-col">
      <div className="mask-panel-head">
        <strong>Quelle</strong>
        <span className="muted small">Rahmen = was im Short zu sehen ist</span>
        <button className="icon-btn sm push" onClick={md.undo} disabled={!md.canUndo || locked} title="Rückgängig (Strg+Z)"><RotateCcw size={14} /></button>
      </div>
      <div className="src-stage" ref={stage} onPointerDown={() => setSel(null)}>
        <canvas ref={setCanvas} width={960} height={540} />
        {!locked && [...crops].sort((a, b) => b.src[2] * b.src[3] - a.src[2] * a.src[3]).map((l) => (
          <Box key={l.id} box={l.src} color={cropColor(mask, l)} label={l.name} selected={sel === l.id} container={stage} snap={SRC_SNAP}
            aspect={(source.current.w || 16) / (source.current.h || 9)}
            onSelect={() => { setSel(l.id); md.grab(); }} onChange={(b) => md.drag(md.setLayer(l.id, { src: b }))} />
        ))}
      </div>
      <div className="mask-add">
        <button className="btn sm" disabled={locked} onClick={() => { const l = addCrop(mask); md.change(l.apply); setSel(l.id); }}><Crop size={14} />Ausschnitt</button>
        <button className="btn sm" disabled={locked || !!busy} onClick={() => file.current?.click()}>
          {busy === "upload" ? <Loader2 size={14} className="spin" /> : <ImagePlus size={14} />}Bild / Logo</button>
        <button className="btn sm" disabled={locked || !!busy} onClick={findFacecam} title="Facecam an dieser Stelle suchen und den Rahmen darauf setzen">
          {busy === "face" ? <Loader2 size={14} className="spin" /> : <ScanFace size={14} />}Facecam suchen</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ""; }} />
      </div>
      <p className="muted small">Hier wählst du, <strong>was</strong> gezeigt wird, im Short daneben, <strong>wo</strong> es liegt. Gleiche Farbe = gleiches Element. Umschalt hält das Seitenverhältnis, Alt schaltet das Einrasten aus, Pfeiltasten schieben fein.</p>
    </div>
  );
}

const PRESETS = [
  { id: "auto", name: "Facecam oben, Spiel unten", hint: "automatisch erkannt" },
  { id: "fit", name: "Ganzes Bild", hint: "unscharfer Hintergrund" },
  { id: "center", name: "Mitte, bildfüllend", hint: "ohne Facecam-Aufteilung" },
];
const PRESET_ICON = {
  auto: { layers: [{ id: "a", type: "crop", dst: [0, 0, 1, 0.3333] }, { id: "b", type: "crop", dst: [0, 0.3333, 1, 0.6667] }] },
  fit: { layers: [{ id: "a", type: "crop", dst: [0, 0.3, 1, 0.4] }] },
  center: { layers: [{ id: "a", type: "crop", dst: [0, 0, 1, 1] }] },
};

export function LayoutStep({ job, clip, clips, pv, md, source, reload, flash, scope, setScope, locked }) {
  const [masks, setMasks] = useState(null);
  const [busy, setBusy] = useState(null);
  const [name, setName] = useState(null); // Textfeld „Als neue Vorlage“, null = zu
  const own = pv.scopes?.mask;
  const current = md.mask || {};
  const seen = useRef(null); // Vorlagen-Stand, der schon übernommen (oder gerade von hier gespeichert) wurde

  // Vorlagen laden – auch wieder, wenn man aus einem anderen Tab/Fenster zurückkommt
  useEffect(() => {
    const load = () => api.masks().then(setMasks).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  const choose = async (body, key, { to = scope, ok, ask = true } = {}) => {
    if (ask && !body.reset && current.angepasst !== false
      && !window.confirm(`Dein Layout ist nicht als Vorlage gespeichert. Trotzdem ersetzen?`)) return;
    setBusy(key);
    try {
      await md.discard();
      if (to === "clip") await api.setClipMask(job.id, clip.id, body);
      else {
        await api.setJobMask(job.id, body);
        if (own) await api.setClipMask(job.id, clip.id, { reset: true });
      }
      flash();
      toast(ok || (body.reset ? "Clip nutzt wieder das Layout des Videos" : to === "clip" ? "Layout nur für diesen Clip gesetzt" : "Layout für alle Clips gesetzt"));
      await reload();
      md.reset();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };

  // Vorlage wurde seitdem unter „Masken“ geändert? Unangetastete Layouts ziehen von selbst nach. Eigene Anpassungen und
  // schon gerenderte Clips werden nie still überschrieben – dann fragt ein Hinweis.
  const tpl = masks?.find((m) => m.id === current.id);
  const stamp = tpl && `${tpl.id}:${tpl.updated}`;
  const newer = !!tpl && !busy && tpl.updated > (current.updated || "") && seen.current !== stamp;
  const affected = own ? [clip] : clips.filter((c) => !c.look?.mask);
  const auto = newer && !locked && current.angepasst === false && !affected.some((c) => c.datei);
  const take = () => {
    seen.current = stamp;
    choose({ mask_id: tpl.id }, tpl.id, { to: own ? "clip" : "video", ok: `Neuer Stand von „${tpl.name}“ übernommen`, ask: false });
  };
  useEffect(() => { if (auto) take(); }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveTemplate = async (update) => {
    setBusy("tpl");
    try {
      await md.flush();
      const m = await api.saveClipMaskTemplate(job.id, clip.id, { name: update ? null : name.trim() || "Neue Maske", update, t: source.current.t || clip.start, sub_y: pv.look.subtitles?.y ?? null });
      seen.current = `${m.id}:${m.updated}`;
      setMasks(await api.masks());
      await reload();
      md.reset();
      setName(null);
      toast(update ? `Vorlage „${m.name}“ aktualisiert` : `Vorlage „${m.name}“ gespeichert`);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };

  const off = !!busy || locked;
  const isPreset = (p) => !current.id && (current.name || "").toLowerCase().startsWith(p.name.split(",")[0].toLowerCase());
  return (
    <>
      <Scope scope={scope} setScope={setScope} own={own} onReset={() => choose({ reset: true }, "reset")} />

      {newer && !auto && (
        <div className="banner warn small mask-newer">
          <span>Die Vorlage „{tpl.name}“ wurde geändert.</span>
          <button className="btn sm" disabled={off} onClick={take} title="Ersetzt das Layout durch den neuen Stand der Vorlage">Übernehmen</button>
        </div>
      )}

      <div className="field"><span>Vorlage</span>
        <div className="mask-pick">
          {(masks || []).map((m) => (
            <button key={m.id} className={`mask-opt ${current.id === m.id ? "on" : ""}`} onClick={() => choose({ mask_id: m.id }, m.id)} disabled={off} title={m.notiz || m.name}>
              <MaskIcon mask={m} size={36} />
              <span><strong>{m.name}</strong><span className="muted small block">{busy === m.id ? "wird übernommen …" : current.id === m.id && current.angepasst ? "angepasst" : "eigene Vorlage"}</span></span>
            </button>
          ))}
          {PRESETS.map((p) => (
            <button key={p.id} className={`mask-opt ${isPreset(p) ? "on" : ""}`} onClick={() => choose({ preset: p.id }, p.id)} disabled={off}>
              <MaskIcon mask={PRESET_ICON[p.id]} size={36} />
              <span><strong>{p.name}</strong><span className="muted small block">{busy === p.id ? "wird erkannt …" : p.hint}</span></span>
            </button>
          ))}
        </div>
      </div>

      <div className="mask-tpl">
        {name === null ? (
          <>
            {tpl && current.angepasst !== false && <button className="btn sm" disabled={off} onClick={() => saveTemplate(true)}><Save size={14} />„{tpl.name}“ aktualisieren</button>}
            <button className="btn sm" disabled={off} onClick={() => setName("")}><SquareDashed size={14} />Als neue Vorlage speichern</button>
          </>
        ) : (
          <>
            <input autoFocus value={name} placeholder="Name, z. B. Trophy Hour" onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !off) saveTemplate(false); if (e.key === "Escape") setName(null); }} />
            <button className="btn sm primary" disabled={off} onClick={() => saveTemplate(false)}>{busy === "tpl" ? <Loader2 size={14} className="spin" /> : <Save size={14} />}Speichern</button>
            <button className="btn sm ghost" onClick={() => setName(null)}>Abbrechen</button>
          </>
        )}
      </div>
      <p className="muted small">Änderungen gelten sofort für {scope === "clip" ? "diesen Clip" : "alle Clips dieses Videos"}. Eine Vorlage brauchst du nur, um das Layout in anderen Videos wieder zu nutzen.</p>

      {!locked && <LayerPanel mask={md.mask} sel={md.sel} setSel={md.setSel} change={md.change} srcSize={source.current}
        uploadBackground={async (f) => { await md.flush(); return (await api.uploadClipMaskAsset(job.id, clip.id, f)).file; }} />}
      {locked && <div className="muted small"><Play size={12} /> Während gerendert wird, lässt sich das Layout nicht ändern.</div>}
    </>
  );
}
