import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, AtSign, Captions, Check, ChevronLeft, ChevronRight, Clapperboard, Download, Eye, LayoutTemplate, Loader2,
  RefreshCw, RotateCcw, Scissors, Send, Sparkles, SlidersHorizontal, Type, Undo2, X,
} from "lucide-react";
import Restpausen from "./Restpausen.jsx";
import { StudioTipp } from "./Einstieg.jsx";
import { api, clipDownload, fileUrl, mediaUrl, sourceUrl } from "../api.js";
import { go } from "../router.js";
import { anchorAt, applyChange, entries, findCut, moveCut, placeAt, r2, r3, sourceSpan, spanAt, zoomBlocks } from "../timeline.js";
import { toast } from "../toast.js";
import BrollPanel from "./BrollPanel.jsx";
import Fuellwoerter from "./Fuellwoerter.jsx";
import KiFeinschnitt, { Auswahl, Endkontrolle, Slider } from "./KiFeinschnitt.jsx";
import CaptionStep, { Ideas } from "./CaptionStep.jsx";
import { CorrectionPanel, HookControls } from "./ClipTools.jsx";
import LivePreview from "./LivePreview.jsx";
import Scope, { Block, ClipCount, Menu, Toggle } from "./Panel.jsx";
import { LayoutStep, SourceStage, useMaskDraft } from "./MaskStudio.jsx";
import { PostTexte } from "./PostTexte.jsx";
import PublishDialog from "./PublishDialog.jsx";
import { ANIMATIONS, SocialFields } from "./ShortsSettings.jsx";
import SourcePreview from "./SourcePreview.jsx";
import { thumbUrl } from "./Sidebar.jsx";
import { PlatformIcon, PostBadge, Progress, isRunning } from "./Status.jsx";
import { rememberClip } from "./StudioEntry.jsx";

// Clip-Studio: ein Clip auf einer ganzen Seite. Mitte: Live-Vorschau (LivePreview, so sieht der fertige Short aus) und darunter die
// Zeitleiste, in der alles liegt, was im Short passiert. Rechts die Werkzeuge in Bereichen ohne feste Reihenfolge; wer in der Zeitleiste
// etwas anklickt, bekommt dort das passende Werkzeug. Oben rechts steht immer genau eine Hauptaktion: rendern, freigeben oder einplanen.
// Maske, Untertitel-Look, Schnitt und Extras gelten fürs ganze Video, ein Clip kann abweichen (cadence/look.py).
// decisions/2026-12-19-clip-studio-live

export const studioUrl = (jobId, clipId, step) => `/job/${encodeURIComponent(jobId)}/clip/${clipId}${step ? `?schritt=${step}` : ""}`;

const STEPS = [
  { id: "schnitt", label: "Schnitt", icon: Scissors },
  { id: "layout", label: "Layout", icon: LayoutTemplate },
  { id: "caption", label: "Caption", icon: Type },
  { id: "untertitel", label: "Untertitel", icon: Captions },
  { id: "extras", label: "Extras", icon: SlidersHorizontal },
  { id: "posten", label: "Posten", icon: Send },
];
const OLD_STEPS = { zuschnitt: "schnitt", broll: "extras", feinschliff: "extras" }; // frühere Adressen
const stepOf = (x) => (STEPS.some((s) => s.id === x) ? x : OLD_STEPS[x] || null);
const TOOL_OF = { caption: "caption", socials: "extras", broll: "extras" }; // gewähltes Element → Werkzeuge
const FONTS = ["Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black", "Arial Black", "Impact", "Segoe UI Black", "Bahnschrift", "Verdana"];
const isOpen = (c) => c.status === "gerendert" || c.status === "vorgeschlagen";

const fields = (c) => ({
  emphasis: (c.emphasis || []).join(", "), title: c.title || "", description: c.description || "", hashtags: (c.hashtags || []).join(" "), tags: (c.tags || []).join(", "),
});

/** Felder eines Clips mit Autospeichern beim Verlassen; tippt man gerade, überschreiben Serverdaten nichts. */
function useClipFields(job, clip, onSaved) {
  const [draft, setDraft] = useState(() => fields(clip));
  const [dirty, setDirty] = useState({});
  const [saveState, setSaveState] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    const fresh = fields(clip);
    setDraft((d) => Object.fromEntries(Object.keys(fresh).map((k) => [k, dirty[k] ? d[k] : fresh[k]])));
  }, [clip]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = () => {
    setSaveState("saved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaveState(null), 1600);
  };
  const save = async (patch, ok) => {
    setSaveState("saving");
    try {
      await api.updateClip(job.id, clip.id, patch);
      setDirty((d) => { const n = { ...d }; Object.keys(patch).forEach((k) => delete n[k]); return n; });
      flash();
      if (ok) toast(ok);
      onSaved();
    } catch (e) {
      setSaveState(null);
      toast(e.message, "bad");
    }
  };
  const edit = (k, v) => { setDraft((d) => ({ ...d, [k]: v })); setDirty((d) => ({ ...d, [k]: true })); };
  const saveField = (k) => {
    if (!dirty[k]) return;
    return save({ [k]: draft[k] });
  };
  return { draft, edit, save, saveField, saveState, setSaveState, flash };
}

const TAGS_MAX = 500, TAGS_FULL = 480; // wie cadence/tags.py

/** YouTube-Tags: Zeichen, wie YouTube sie zählt (Kommas und Anführungszeichen um Wortgruppen), und Auffüllen durch die KI. */
function useTags(job, clip, f, reload) {
  const [busy, setBusy] = useState(false);
  const [fixed, setFixed] = useState([]);
  const running = useRef(false);
  useEffect(() => { api.accounts().then((a) => setFixed(a.settings.texte.tags.split(","))).catch(() => {}); }, []);
  const all = [...new Map([...fixed, ...f.draft.tags.split(",")].map((t) => t.replace(/#/g, "").trim()).filter(Boolean).map((t) => [t.toLowerCase(), t])).values()];
  const used = all.reduce((n, t) => n + t.length + (t.includes(" ") ? 2 : 0), Math.max(0, all.length - 1));
  const fill = async (fresh = false) => {
    if (running.current || (!fresh && used >= TAGS_FULL)) return;
    running.current = true;
    setBusy(true);
    try {
      await f.saveField("tags");
      await api.suggestTags(job.id, clip.id, fresh);
      await reload();
    } catch (e) { toast(e.message, "bad"); } finally { running.current = false; setBusy(false); }
  };
  return { busy, used, full: used >= TAGS_FULL, fill };
}

export default function ClipStudio({ jobId, clipId, query, onChange }) {
  const [job, setJob] = useState(null);
  const [posts, setPosts] = useState([]);
  const [error, setError] = useState(null);
  const [step, setStep] = useState(stepOf(query?.schritt) || "schnitt");

  const load = useCallback(async () => {
    try {
      const [j, p] = await Promise.all([api.job(jobId), api.posts(jobId)]);
      setJob(j);
      setPosts(p);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [jobId]);
  const running = job && isRunning(job.status);
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 1500 : 5000);
    return () => clearInterval(t);
  }, [load, running]);
  useEffect(() => rememberClip(jobId, clipId), [jobId, clipId]);
  useEffect(() => { if (stepOf(query?.schritt)) setStep(stepOf(query.schritt)); }, [query?.schritt]);
  useEffect(() => {
    const url = `#${studioUrl(jobId, clipId, step)}`;
    if (window.location.hash !== url) window.history.replaceState(null, "", url);
  }, [jobId, clipId, step]);

  if (error && !job) return <div className="page"><div className="banner error">{error}</div></div>;
  if (!job) return <div className="page"><div className="skeleton hero-skeleton" /></div>;
  const clips = job.clips || [];
  const clip = clips.find((c) => String(c.id) === String(clipId));
  if (!clip) return <div className="page"><div className="banner error">Clip {clipId} gibt es in diesem Job nicht. <a className="link" href={`#/job/${encodeURIComponent(job.id)}`}>Zum Job</a></div></div>;

  return <StudioInner key={clip.id} job={job} clip={clip} clips={clips} posts={posts} running={running}
    step={step} setStep={setStep} reload={async () => { await load(); onChange?.(); }} />;
}

function StudioInner({ job, clip, clips, posts, running, step, setStep, reload }) {
  const f = useClipFields(job, clip, reload);
  const tags = useTags(job, clip, f, reload);
  const [pv, setPv] = useState(null);
  const [pvError, setPvError] = useState(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [corrV, setCorrV] = useState(0);
  const [capScopeSel, setCapScope] = useState(null); // Caption: „alle Clips“/„nur dieser“, auch für den Griff in der Zeitleiste
  const capScope = capScopeSel || (pv?.scopes?.caption?.length ? "clip" : "video");
  const [subScopeSel, setSubScope] = useState(null);
  const subScope = subScopeSel || (pv?.scopes?.subtitles?.length ? "clip" : "video");
  const [optScopeSel, setOptScope] = useState(null); // Feinschliff, auch für den Socials-Griff in der Zeitleiste
  const optScope = optScopeSel || (pv?.scopes?.cut?.length || pv?.scopes?.opts?.length ? "clip" : "video");
  const [maskScopeSel, setMaskScope] = useState(null);
  const maskScope = maskScopeSel || (pv?.scopes?.mask ? "clip" : "video");
  const md = useMaskDraft({ job, clip, pv, scope: maskScope, active: step === "layout" && !running, reload, setSaveState: f.setSaveState, flash: f.flash });
  const source = useRef({ canvas: null, t: 0 }); // Quellbild neben der Vorschau (Schritt „Layout“)
  const [showRendered, setShowRendered] = useState(false);
  const [preview, setPreview] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const clipPosts = posts.filter((p) => p.clip_id === clip.id && p.status !== "abgebrochen");

  // Vorschau-Daten neu holen, sobald sich etwas Sichtbares ändert (Schnitt, Texte, Look, Maske, Korrekturen)
  const sig = JSON.stringify([clip.start, clip.end, clip.teaser, clip.teaser_aus, clip.teaser_manuell, clip.hook_text,
    clip.broll, clip.fueller, clip.feinschnitt, clip.handschnitt, clip.untertitel, clip.emphasis, clip.look, job.look, job.mask, job.style_id, corrV]);
  const pending = useRef(0); // laufende Speichervorgänge: solange gilt der Stand auf dem Bildschirm
  const edits = useRef(0); // zählt Änderungen: eine Vorschau, die vor der letzten angefragt wurde, ist veraltet
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    setPvBusy(true);
    const t = setTimeout(() => {
      if (pending.current) return; // nach dem Speichern kommt ohnehin eine neue Anfrage
      const at = edits.current;
      api.preview(job.id, clip.id)
        .then((d) => { if (alive && at === edits.current) { setPv({ ...d, zooms: zoomBlocks(latest.current.clip.feinschnitt, d.pieces, d.total) }); setPvError(null); } })
        .catch((e) => alive && setPvError(e.message))
        .finally(() => alive && setPvBusy(false));
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [sig, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zeitleiste: Änderungen gelten sofort (setPv), gespeichert wird der Reihe nach im Hintergrund
  const latest = useRef({});
  latest.current = { job, clip };
  const chain = useRef(Promise.resolve());
  const enqueue = (fn) => {
    pending.current += 1;
    edits.current += 1;
    f.setSaveState("saving");
    chain.current = chain.current.then(async () => {
      let ok = true;
      try { await fn(); } catch (e) { ok = false; toast(e.message, "bad"); }
      pending.current -= 1;
      if (ok) f.flash(); else f.setSaveState(null);
      await reload();
      await new Promise((res) => { setTimeout(res, 0); }); // nächster Schritt sieht den neuen Stand
      if (!pending.current) setRev((n) => n + 1);
      return ok;
    });
    return chain.current;
  };
  const hist = useRef({ undo: [], redo: [] });
  const [, setHistV] = useState(0);
  const remember = (undo, redo) => { hist.current.undo = [...hist.current.undo.slice(-49), { undo, redo }]; hist.current.redo = []; setHistV((n) => n + 1); };
  const timeTravel = (from, to) => {
    const h = hist.current[from].pop();
    if (!h) return;
    hist.current[to].push(h);
    h[from]();
    setHistV((n) => n + 1);
  };

  const brollRef = useRef(clip.broll || []);
  const brollSig = JSON.stringify(clip.broll || []);
  useEffect(() => { if (!pending.current) brollRef.current = clip.broll || []; }, [brollSig, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Einblendungen speichern (Zeitleiste, Bild, Liste rechts): sofort sichtbar, mit Strg+Z zurück. */
  const saveBroll = (next, ok, record = true) => {
    const before = brollRef.current;
    const put = (items) => {
      brollRef.current = items;
      setPv((d) => (d ? { ...d, broll: entries(items, d.pieces, d.total) } : d));
      return enqueue(() => api.updateClip(job.id, clip.id, { broll: items }));
    };
    if (record) remember(() => put(before), () => put(next));
    return put(next).then((good) => { if (good && ok) toast(ok); return good; });
  };

  const [sel, setSelRaw] = useState(null); // gewähltes Element der Zeitleiste {kind, id}
  const setSel = (x) => { setSelRaw(x); if (TOOL_OF[x?.kind]) setStep(TOOL_OF[x.kind]); };
  const openStep = (id) => { setSelRaw(null); setStep(id); };
  const feinRef = useRef(clip.feinschnitt);
  useEffect(() => { if (!pending.current) feinRef.current = clip.feinschnitt; }, [clip.feinschnitt, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  /** KI-Feinschnitt speichern (Liste rechts, Texte in der Zeitleiste), mit Strg+Z zurück. */
  const saveFein = (next, ok) => {
    const before = feinRef.current;
    const put = (f2) => { feinRef.current = f2; return enqueue(() => api.updateClip(job.id, clip.id, { feinschnitt: f2 })); };
    remember(() => put(before), () => put(next));
    return put(next).then((good) => { if (good && ok) toast(ok); return good; });
  };
  /** Eigener Text oder Zoom an der Abspielposition; „eigene“ bleibt, wenn die KI neu vorschlägt (feinschnitt.EIGEN). */
  const addFein = (art, t) => {
    const fein = feinRef.current || { start: clip.start, end: clip.end, fazit: "", items: [] };
    const from = Math.max(0, Math.min(t, pv.total - 1)), id = Math.random().toString(36).slice(2, 10);
    const own = { id, art, grund: "eigene", hinweis: "", aktiv: true };
    const more = [];
    if (art === "text") {
      const { at, vorab } = placeAt(from, pv.pieces);
      if (vorab != null) return toast("Während des Einstiegs geht das nicht, erst im Clip danach.", "bad");
      more.push({ ...own, start: at, end: r2(at + 0.3), text: "Dein Text", dur: 2.5, stil: "text", y: null });
    } else {
      if (placeAt(from, pv.pieces).vorab != null) return toast("Während des Einstiegs geht das nicht, erst im Clip danach.", "bad");
      if (pv.zooms.some((z) => from >= z.t0 - 0.05 && from < z.t1)) return toast("Hier ist schon ein Zoom.", "bad");
      // Zooms im festen Takt würden mit dem ersten eigenen verschwinden: als einzelne Blöcke übernehmen
      if (!pv.zoom?.ki) for (const p of pv.pieces) for (const [a, b] of p.src === "main" ? p.zooms : []) if (b <= from || a >= from + 2) more.push({ ...own, id: Math.random().toString(36).slice(2, 10), ...spanAt(a, b, pv.pieces), text: "Zoom" });
      const until = Math.min(pv.total, from + 2, ...pv.zooms.map((z) => z.t0).filter((x) => x > from));
      more.push({ ...own, ...spanAt(from, until, pv.pieces), text: "Zoom" });
    }
    setSel({ kind: art, id });
    return saveFein({ ...fein, staerke: fein.staerke || pv.look.cut.zoom_staerke || undefined, items: [...fein.items, ...more] });
  };
  const patchFein = (id, patch, ok) => saveFein({ ...feinRef.current, items: feinRef.current.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }, ok);

  /** Clip-Felder speichern, mit Strg+Z zurück. before: Stand davor für dieselben Felder. */
  const saveClip = (patch, before, ok) => {
    const put = (p) => { if ("feinschnitt" in p) feinRef.current = p.feinschnitt; return enqueue(() => api.updateClip(job.id, clip.id, p)); };
    remember(() => put(before), () => put(patch));
    return put(patch).then((good) => { if (good && ok) toast(ok); return good; });
  };
  const saveTrim = (side, value) => saveClip({ [side]: value }, { [side]: clip[side] });
  /** Schnitt aus der Schnitt-Lupe: Kanten auf `next` {a, b}. Ohne Schnitt am Clip-Rand wandert der Ausschnitt selbst. */
  const saveCut = (cut, next) => {
    if (cut.rand === "einstieg") return saveClip({ teaser: { start: next.a, end: next.b, genau: true } }, { teaser: clip.teaser });
    if (cut.rand && cut.b - cut.a < 0.02) {
      const k = cut.rand === "start" ? "start" : "end";
      return saveClip({ [k]: r2(k === "start" ? next.b : next.a) }, { [k]: clip[k] });
    }
    if (!cut.rand) setSel({ kind: "cut", id: r2((next.a + next.b) / 2) });
    return saveClip({ handschnitt: moveCut(pv.hand, pv.auto, cut, next) }, { handschnitt: pv.hand ?? null });
  };
  /** Schnitt ganz aufheben: Vorschläge und Füllwörter darin abschalten, den Rest (Pausen, eigene) von Hand zurückholen. */
  const restoreCut = (cut) => {
    const patch = { handschnitt: moveCut(pv.hand, pv.auto, cut, { a: cut.a, b: cut.a }) }, before = { handschnitt: pv.hand ?? null };
    const inside = (i) => i.aktiv && Math.min(i.end, cut.b) - Math.max(i.start, cut.a) > 0.5 * (i.end - i.start);
    for (const [key, is] of [["feinschnitt", (i) => i.art === "schnitt" && inside(i)], ["fueller", inside]]) {
      const v = key === "feinschnitt" ? feinRef.current : clip[key];
      if (v?.items?.some(is)) { patch[key] = { ...v, items: v.items.map((i) => (is(i) ? { ...i, aktiv: false } : i)) }; before[key] = v; }
    }
    setSel(null);
    return saveClip(patch, before, "Schnitt aufgehoben. Strg+Z macht ihn wieder.");
  };
  /** Übrig gebliebene Pause herausnehmen, mit derselben Luft um die Wörter wie beim Schnittgrad „Normal“ (render.JUMP_LEVELS). */
  const cutRest = (i) => {
    const a = i.start + 0.14, b = i.end - 0.08;
    return saveClip({ handschnitt: moveCut(pv.hand, pv.auto, { a, b: a }, { a, b }) }, { handschnitt: pv.hand ?? null }, "Pause herausgeschnitten. Strg+Z holt sie zurück.");
  };
  const removeTeaser = () => {
    setSel(null);
    return saveClip({ teaser_aus: true, teaser_manuell: false }, { teaser_aus: !!clip.teaser_aus, teaser_manuell: !!clip.teaser_manuell }, "Einstieg entfernt. Strg+Z holt ihn zurück.");
  };
  const splitAt = (t) => {
    const near = pv.cuts.find((c) => !c.rand && Math.abs(c.o - t) < 0.1);
    if (near) return setSel({ kind: "cut", id: r2((near.a + near.b) / 2) });
    const { at, vorab } = placeAt(t, pv.pieces);
    const p = pv.pieces.find((x) => x.src === "main" && at >= x.start && at < x.end);
    if (vorab != null || !p) return toast("Im Einstieg kannst du nicht schneiden, nur im Clip danach.", "bad");
    const a = Math.max(p.start + 0.1, at - 0.1), b = Math.min(p.end - 0.1, a + 0.2);
    if (b - a < 0.05) return toast("Das Stück ist hier zu kurz für einen weiteren Schnitt.", "bad");
    setSel({ kind: "cut", id: r2((a + b) / 2) });
    return saveClip({ handschnitt: moveCut(pv.hand, pv.auto, { a, b: a }, { a, b }) }, { handschnitt: pv.hand ?? null }, "0,2 s herausgeschnitten. Zieh die Kanten, bis es passt.");
  };
  const timeRef = useRef(0);
  const [dock, setDock] = useState(null);

  /** Ergebnis eines Ziehens in Zeitleiste oder Bild speichern. */
  const applyTimeline = (c) => {
    if (c.kind === "broll" || c.kind === "box") {
      const shown = applyChange(pv, c.kind === "broll" ? c : null).broll;
      const lane = Object.fromEntries(shown.map((b) => [b.id, b.spur]));
      return saveBroll(brollRef.current.map((b) => {
        const n = b.id in lane ? { ...b, spur: lane[b.id] } : b;
        if (b.id !== c.id) return n;
        if (c.kind === "box") return { ...n, box: c.box, fit: c.fit || n.fit };
        const pos = placeAt(c.t0, pv.pieces);
        return { ...n, ...pos, anchor: anchorAt(pos.at, pv.words) || b.anchor, dur: r2(c.t1 - c.t0), src_start: c.src_start };
      }));
    }
    if (c.kind === "textY") return patchFein(c.id, { y: Math.round(c.y * 10000) / 10000 });
    setPv((d) => applyChange(d, { ...c, keepOutro: false }));
    if (c.kind === "zoom") return patchFein(c.id, spanAt(c.t0, c.t1, pv.pieces));
    if (c.kind === "text") {
      const { at } = placeAt(c.t0, pv.pieces);
      return patchFein(c.id, { start: at, end: r2(at + 0.3), dur: r2(c.t1 - c.t0) });
    }
    // Verschieben gilt nur für diesen Clip (jeder Clip ist anders lang), reine Länge wie im Schritt eingestellt
    const atEnd = c.t1 >= pv.total - 0.05;
    if (c.kind === "caption") {
      const moved = c.t0 > 0 || pv.caption.from > 0;
      return saveLook(moved ? "clip" : capScope, "caption", { ...(moved ? { start: c.t0 } : {}), seconds: atEnd ? 0 : r2(c.t1 - c.t0) },
        moved || capScope === "clip" ? null : "Caption-Dauer für alle Clips gesetzt");
    }
    const o = pv.look.opts;
    const patch = { socials_seconds: r2(c.t1 - c.t0) };
    const mode = c.mode !== o.socials_mode && (c.mode === "outro" || o.socials_mode === "outro");
    if (mode) patch.socials_mode = c.mode;
    const start = c.mode === "outro" || atEnd ? null : c.t0;
    const own = mode || start !== null || o.socials_start != null;
    if (own) patch.socials_start = start;
    return saveLook(own ? "clip" : optScope, "opts", patch, mode ? "Socials liegen jetzt über dem Clip statt im Abspann" : own || optScope === "clip" ? null : "Socials-Dauer für alle Clips gesetzt");
  };
  const removeElement = (x) => {
    if (x.kind === "cut") { const c = findCut(pv.cuts, x.id); if (c?.rand === "einstieg") return removeTeaser(); return c && c.b - c.a >= 0.02 ? restoreCut(c) : undefined; }
    setSel(null);
    if (x.kind === "sub") return x.line && saveLines([[x.line, { text: "" }]], "Untertitel entfernt. Strg+Z holt ihn zurück.");
    if (x.kind === "broll") return saveBroll(brollRef.current.filter((b) => b.id !== x.id), "Entfernt. Strg+Z holt es zurück.");
    if (x.kind === "text") {
      setPv((d) => ({ ...d, texts: d.texts.filter((o) => o.id !== x.id) }));
      return patchFein(x.id, { aktiv: false }, "Text entfernt. Strg+Z holt ihn zurück.");
    }
    if (x.kind === "zoom") {
      setPv((d) => ({ ...d, zooms: d.zooms.filter((o) => o.id !== x.id) }));
      return patchFein(x.id, { aktiv: false }, "Zoom entfernt. Strg+Z holt ihn zurück.");
    }
    setPv((d) => ({ ...d, ...(x.kind === "caption" ? { caption: null } : { socials: null, outro: 0 }) }));
    return x.kind === "caption" ? saveLook("clip", "caption", { on: false }, "Caption in diesem Clip ausgeblendet. Strg+Z holt sie zurück.")
      : saveLook("clip", "opts", { socials: false }, "Socials in diesem Clip ausgeblendet. Strg+Z holt sie zurück.");
  };
  const openElement = (b) => { if (TOOL_OF[b.kind]) setStep(TOOL_OF[b.kind]); };
  const newItem = (t, more) => {
    const pos = placeAt(Math.max(0, Math.min(t, pv.total - 0.6)), pv.pieces);
    return { id: Math.random().toString(36).slice(2, 10), file: null, src_start: 0, dur: 4, ...pos, anchor: anchorAt(pos.at, pv.words),
      spur: null, box: [0, 0, 1, 1], fit: "cover", volume: 0.2, status: "vorschlag", spiel: "", szene: "", suche: "", grund: "", ...more };
  };
  const addImage = async (file, t = timeRef.current) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast("Hier gehen PNG, JPG und WebP. Videos fügst du über „Footage“ hinzu.", "bad");
    try {
      const { path } = await api.uploadBrollImage(file);
      const item = newItem(t, { file: path, status: "aktiv", box: [0.1, 0.1, 0.8, 0.36], fit: "contain", volume: 0, szene: file.name.replace(/\.[^.]+$/, "") });
      setSel({ kind: "broll", id: item.id });
      return saveBroll([...brollRef.current, item]);
    } catch (e) {
      return toast(e.message, "bad");
    }
  };
  /** Bild in einen Platzhalter der KI: Zeit, Bewegung und Whoosh bleiben, das Feld passt sich dem Seitenverhältnis an. */
  const fillImage = async (id, file) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast("Hier gehen PNG, JPG und WebP.", "bad");
    try {
      const [{ path }, im] = await Promise.all([api.uploadBrollImage(file), createImageBitmap(file)]);
      const fit = ([x, y, w, h]) => {
        let nh = h, nw = (h * 1920 * im.width) / im.height / 1080;
        if (nw > 0.88) { nh *= 0.88 / nw; nw = 0.88; }
        return [Math.min(1 - nw, Math.max(0, x + w / 2 - nw / 2)), y + (h - nh) / 2, nw, nh].map((v) => Math.round(v * 10000) / 10000);
      };
      setSel({ kind: "broll", id });
      return saveBroll(brollRef.current.map((b) => (b.id === id ? { ...b, file: path, status: "aktiv", box: fit(b.box) } : b)), "Bild eingesetzt");
    } catch (e) {
      return toast(e.message, "bad");
    }
  };
  const addFootage = (t = timeRef.current) => {
    const item = newItem(t);
    setSel({ kind: "broll", id: item.id });
    return saveBroll([...brollRef.current, item]);
  };

  const idx = clips.findIndex((c) => c.id === clip.id);
  const prev = clips[idx - 1];
  const next = clips[idx + 1];
  const nextOpen = useMemo(() => clips.slice(idx + 1).find(isOpen) || clips.slice(0, idx).find(isOpen), [clips, idx]);
  const open = (c, s = "schnitt") => go(studioUrl(job.id, c.id, s));

  const act = async (fn, ok, then) => {
    try {
      await fn();
      if (ok) toast(ok);
      await reload();
      then?.();
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const setStatus = (status, ok, advance) => act(() => api.updateClip(job.id, clip.id, { status }), ok, advance && nextOpen ? () => open(nextOpen) : undefined);
  const render = () => act(async () => { openStep("posten"); await md.flush(); await api.render(job.id, [clip.id]); }, clip.datei ? "Clip wird neu gerendert" : "Clip wird gerendert. Prüf so lange Titel und Beschreibung.");

  /** Look speichern: fürs ganze Video (Abweichung dieses Clips für dieselben Werte wird entfernt) oder nur für den Clip. */
  const saveLook = (scope, part, patch, ok) => {
    const write = async (video, own) => {
      if (video) await api.setJobLook(job.id, { [part]: video });
      if (own && Object.keys(own).length) await api.setClipLook(job.id, clip.id, { [part]: own });
    };
    return enqueue(async () => {
      const keys = Object.keys(patch), old = latest.current;
      const was = (look) => Object.fromEntries(keys.map((k) => [k, look?.[part]?.[k] ?? null]));
      const ownBefore = was(old.clip.look), videoBefore = scope === "clip" ? null : was(old.job.look);
      const clear = Object.fromEntries(keys.filter((k) => ownBefore[k] !== null).map((k) => [k, null]));
      const video = scope === "clip" ? null : patch, own = scope === "clip" ? patch : clear;
      await write(video, own);
      remember(() => enqueue(() => write(videoBefore, ownBefore)), () => enqueue(() => write(video, own)));
      if (ok) toast(ok);
    });
  };

  /** Untertitelzeile aus der Vorschau speichern (kleine Korrekturen an genau dieser Stelle). */
  const editLine = async (changes) => {
    try {
      for (const c of changes) await api.addCorrection(job.id, clip.id, c.falsch, c.richtig, c.stelle);
      toast("Untertitel geändert");
      return true;
    } catch (e) {
      toast(e.message, "bad");
      return false;
    } finally {
      setCorrV((n) => n + 1);
      reload();
    }
  };

  const subRef = useRef(clip.untertitel || []);
  useEffect(() => { if (!pending.current) subRef.current = clip.untertitel || []; }, [clip.untertitel, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Untertitelzeile von Hand: neue Zeit und/oder neuer Text. Eine erkannte Zeile wird dabei zur eigenen und ersetzt ihre Wörter (untertitel.py). */
  const lineItem = (list, l, { text = l.text, t0 = l.t0, t1 = l.t1 }) => {
    const old = l.zeile && list.find((i) => i.id === l.zeile), last = l.words[l.words.length - 1];
    const moved = t0 !== l.t0 || t1 !== l.t1;
    const item = { id: old?.id || Math.random().toString(36).slice(2, 10), text, ...(old && !moved ? { start: old.start, end: old.end } : sourceSpan(t0, t1, pv.pieces)),
      statt: old ? old.statt : l.words.length ? [l.words[0].src, r3(last.src + Math.max(0.05, last.end - last.start) - 0.005)] : null };
    return [...list.filter((i) => i !== old), ...(text || item.statt ? [item] : [])];
  };
  /** changes: [[Zeile, {text?, t0?, t1?}], …], zusammen ein Schritt für Strg+Z. */
  const saveLines = (changes, ok) => {
    const before = subRef.current, next = changes.reduce((list, [l, c]) => lineItem(list, l, c), before);
    const put = (items) => { subRef.current = items; return enqueue(() => api.updateClip(job.id, clip.id, { untertitel: items })); };
    remember(() => put(before), () => put(next));
    return put(next).then((good) => { if (good && ok) toast(ok); return good; });
  };

  const approved = clip.status === "freigegeben";
  const rejected = clip.status === "verworfen";
  const resetTo = clip.datei ? "gerendert" : "vorgeschlagen";
  const renderingThis = running && job.status === "rendert";
  const ready = clip.datei && !clip.veraendert; // fertiges Video zeigt den aktuellen Stand
  const rendered = useRef(clip.rendered_at);
  useEffect(() => { // gerade fertig gerendert: gleich zeigen
    if (clip.rendered_at && clip.rendered_at !== rendered.current) setShowRendered(true);
    rendered.current = clip.rendered_at;
  }, [clip.rendered_at]);
  const center = step === "posten" && showRendered && clip.datei;
  const picked = sel?.kind === "text" || sel?.kind === "zoom";

  const main = rejected ? <button className="btn" onClick={() => setStatus(resetTo, "Clip wiederhergestellt")}><Undo2 size={15} />Wiederherstellen</button>
    : running ? <button className="btn" disabled title={job.stage}><Loader2 size={15} className="spin" />{renderingThis ? `Rendert …${job.progress ? ` ${Math.round(job.progress * 100)} %` : ""}` : "Arbeitet …"}</button>
      : approved && ready ? <button className="btn primary" onClick={() => setPublishing(true)}><Send size={15} />Einplanen</button>
        : ready ? <button className="btn approve" onClick={() => setStatus("freigegeben", nextOpen ? "Freigegeben, weiter zum nächsten Clip" : "Clip freigegeben", true)}><Check size={15} />Freigeben</button>
          : <button className="btn primary" onClick={render}>{clip.datei ? <RefreshCw size={15} /> : <Sparkles size={15} />}{clip.datei ? "Neu rendern" : "Rendern"}</button>;

  return (
    <ClipCount.Provider value={clips.length}>
    <div className="studio">
      <StudioTipp />
      <header className="studio-head">
        <a className="icon-btn" href={`#/job/${encodeURIComponent(job.id)}`} title="Zurück zum Video"><ArrowLeft size={16} /></a>
        <div className="studio-name">
          <h1 title={[clip.title, clip.reason].filter(Boolean).join("\n\n")}>{clip.title}</h1>
          <span className="muted small ellipsis" title={job.name}>{job.name}</span>
        </div>
        <span className={`save-state ${f.saveState || ""}`}>{f.saveState === "saving" ? "Speichert …" : f.saveState === "saved" ? <><Check size={13} /> Gespeichert</> : ""}</span>
        {clips.length > 1 && <div className="studio-nav">
          <button className="icon-btn" disabled={!prev} onClick={() => open(prev, step)} title="Vorheriger Clip"><ChevronLeft size={16} /></button>
          <span className="small muted">{idx + 1} / {clips.length}</span>
          <button className="icon-btn" disabled={!next} onClick={() => open(next, step)} title="Nächster Clip"><ChevronRight size={16} /></button>
        </div>}
        <Menu items={[
          { label: "Stelle im Original ansehen", icon: Eye, onClick: () => setPreview(true) },
          ready && !running && !rejected && { label: "Noch einmal rendern", icon: RefreshCw, onClick: render },
          approved && { label: "Freigabe zurücknehmen", icon: RotateCcw, onClick: () => setStatus(resetTo, "Freigabe zurückgenommen") },
        ]} />
        {clip.datei && <a className="icon-btn" title={`Short herunterladen${clip.veraendert ? " (alter Stand)" : ""}`} href={clipDownload(job.id, clip.id)}><Download size={16} /></a>}
        {!rejected && !approved && <button className="btn ghost" onClick={() => setStatus("verworfen", "Clip verworfen", true)}><X size={15} />Verwerfen</button>}
        {main}
        {running && <Progress value={job.progress} slim />}
      </header>

      <div className={`studio-body ${step === "layout" ? "layout-mode" : ""} ${clips.length > 1 ? "" : "single"}`}>
        {clips.length > 1 && <aside className="studio-clips">
          {clips.map((c) => (
            <button key={c.id} className={`studio-clip ${c.id === clip.id ? "on" : ""} ${c.status}`} onClick={() => open(c, step)} title={c.title}>
              <Thumb job={job} clip={c} />
              <span className="studio-clip-title">{c.title}</span>
              {c.status === "freigegeben" && <Check size={14} className="ok-text" aria-label="freigegeben" />}
            </button>
          ))}
        </aside>}

        <section className="studio-center">
          <div className="studio-main">
          {step === "posten" && clip.datei && (
            <div className="segmented small studio-view">
              <button className={!showRendered ? "active" : ""} onClick={() => setShowRendered(false)}>Vorschau</button>
              <button className={showRendered ? "active" : ""} onClick={() => setShowRendered(true)}>Fertiges Video{clip.veraendert ? " (alter Stand)" : ""}</button>
            </div>
          )}
          {pvError && <div className="banner error">{pvError}</div>}
          <div className="studio-stage">
            {step === "layout" && md.mask && <SourceStage job={job} clip={clip} md={md} source={source} locked={running} />}
            {center ? (
              <div className="studio-video">
                <video key={`${clip.datei}-${clip.rendered_at || ""}`} src={fileUrl(job.id, clip.datei, `?v=${clip.rendered_at || 0}`)} controls playsInline preload="metadata" />
              </div>
            ) : pv ? (
              <LivePreview jobId={job.id} clip={clip} onCut={saveCut} onSplit={splitAt} onTrim={saveTrim} limit={job.duration || undefined} data={pv} sourceUrl={sourceUrl(job.id)} mediaUrl={mediaUrl} onEditLine={running ? undefined : editLine} onLine={running ? undefined : saveLines}
                edit={running ? null : step === "layout" ? "mask" : step === "untertitel" || step === "caption" ? "text" : null}
                md={md} source={source} onTextFrame={(part, patch) => saveLook(part === "caption" ? capScope : subScope, part, patch)}
                dock={dock} sel={sel} setSel={setSel} locked={running} busy={pvBusy} initialTime={timeRef.current} timeRef={timeRef}
                onChange={applyTimeline} onOpen={openElement} onRemove={removeElement} onAddText={(t) => addFein("text", t)} onAddZoom={(t) => addFein("zoom", t)} onAddImage={addImage} onFillImage={fillImage} onAddFootage={addFootage}
                onUndo={() => timeTravel("undo", "redo")} onRedo={() => timeTravel("redo", "undo")}
                canUndo={hist.current.undo.length > 0} canRedo={hist.current.redo.length > 0} />
            ) : !pvError && (
              <div className="sb-loading"><Loader2 size={18} className="spin" />Vorschau wird vorbereitet …</div>
            )}
          </div>
          </div>
          <div className="studio-dock" ref={setDock} />
        </section>

        <aside className="studio-tools">
          <nav className="studio-tabs" aria-label="Werkzeuge">
            {STEPS.map(({ id, label, icon: Icon }) => (
              <button key={id} className={step === id && !picked ? "active" : ""} aria-current={step === id && !picked ? "true" : undefined} onClick={() => openStep(id)}><Icon size={17} />{label}</button>
            ))}
          </nav>
          <div className="studio-tool-body">
            {picked ? <Auswahl key={sel.id} sel={sel} fein={clip.feinschnitt} locked={running} patch={patchFein} save={saveFein} onRemove={() => removeElement(sel)} onClose={() => setSel(null)} /> : <>
            {step === "schnitt" && (
              <>
                <KiFeinschnitt job={job} clip={clip} pv={pv} locked={running} save={saveFein} reload={reload} setSel={setSel} />
                <Fuellwoerter job={job} clip={clip} locked={running} onSaved={reload} />
                {pv && <Tempo pv={pv} saveLook={saveLook} scope={optScope} setScope={setOptScope}><Restpausen job={job} items={pv.restpausen} locked={running} onCut={cutRest} /></Tempo>}
                {pv && <HookControls onAdjust={() => setSel({ kind: "cut", id: "einstieg" })} job={job} clip={clip} data={pv} locked={running} save={(patch, ok) => f.save(patch, ok)} />}
              </>
            )}

            {step === "layout" && pv && <LayoutStep job={job} clip={clip} clips={clips} pv={pv} md={md} source={source} locked={running}
              reload={reload} flash={f.flash} scope={maskScope} setScope={setMaskScope} />}

            {step === "untertitel" && pv && (
              <>
                <SubtitleLook pv={pv} saveLook={saveLook} scope={subScope} setScope={setSubScope}>
                  <label className="field"><span>Betonte Wörter</span>
                    <input value={f.draft.emphasis} placeholder="mit Komma trennen" onChange={(e) => f.edit("emphasis", e.target.value)} onBlur={() => f.saveField("emphasis")} /></label>
                </SubtitleLook>
                <CorrectionPanel job={job} clip={clip} locked={running} version={corrV} autoCheck onChanged={() => { reload(); setCorrV((n) => n + 1); }} />
              </>
            )}

            {step === "caption" && pv && (
              <CaptionStep job={job} clip={clip} pv={pv} save={f.save} saveLook={saveLook} reload={reload} scope={capScope} setScope={setCapScope} />
            )}

            {step === "extras" && pv && (
              <>
                <BrollPanel job={job} clip={clip} pieces={pv.pieces} locked={running} onSaved={reload} saveItems={saveBroll} fillImage={fillImage} sel={sel} setSel={setSel} />
                <Extras pv={pv} saveLook={saveLook} scope={optScope} setScope={setOptScope} refresh={() => setRev((n) => n + 1)} />
              </>
            )}

            {step === "posten" && (
              <>
                <Block>
                  <label className="field"><span>Titel</span>
                    <input className="title-field" maxLength={100} value={f.draft.title} onChange={(e) => f.edit("title", e.target.value)} onBlur={() => f.saveField("title")} /></label>
                  <Ideas job={job} clip={clip} kind="titel" current={f.draft.title} before={() => f.saveField("title")} also={() => tags.fill()} reload={reload} onPick={(v) => f.save({ title: v.replaceAll("*", "") })} />
                  <label className="field"><span>Beschreibung</span>
                    <textarea rows={5} value={f.draft.description} onChange={(e) => f.edit("description", e.target.value)} onBlur={() => f.saveField("description")} /></label>
                  <label className="field"><span>Hashtags <em>– die ersten drei werden gepostet</em></span>
                    <input value={f.draft.hashtags} onChange={(e) => f.edit("hashtags", e.target.value)} onBlur={() => f.saveField("hashtags")} placeholder="#tag #tag" /></label>
                  <label className="field"><span>YouTube-Tags <em>– {tags.used} von {TAGS_MAX} Zeichen</em></span>
                    <textarea rows={9} value={f.draft.tags} onChange={(e) => f.edit("tags", e.target.value)} onBlur={() => f.saveField("tags")} placeholder="Platintrophäe, PlayStation, …" /></label>
                  <button className="btn sm self-start" disabled={tags.busy} onClick={() => tags.fill(tags.full)}>
                    {tags.busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}{tags.busy ? "KI sucht Tags …" : tags.full ? "Neue Tags" : "Mit KI auffüllen"}
                  </button>
                </Block>
                <Block title="So wird es gepostet"><PostTexte job={job} clip={clip} /></Block>
                <Endkontrolle job={job} clip={clip} locked={running} goto={openStep} reload={reload} />
                {clipPosts.length > 0 && <Block title="Eingeplant">
                  <div className="post-chips">
                    {clipPosts.map((p) => (
                      <a key={p.id} className="post-chip" href={p.url || "#/plan"} target={p.url ? "_blank" : undefined} rel="noreferrer" title={p.error || ""}>
                        <PlatformIcon platform={p.platform} size={20} />
                        <span>{new Date(p.scheduled_at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                        <PostBadge post={p} />
                      </a>
                    ))}
                  </div>
                </Block>}
              </>
            )}
            </>}
          </div>
        </aside>
      </div>

      {preview && <SourcePreview job={job} clip={clip} onClose={() => setPreview(false)} />}
      {publishing && (
        <PublishDialog job={job} clip={clip} existing={clipPosts} onClose={() => setPublishing(false)} onChanged={reload}
          onDone={() => { setPublishing(false); toast("Veröffentlichung eingeplant"); reload(); }} />
      )}
    </div>
    </ClipCount.Provider>
  );
}

/** Kleines Bild eines Clips: aus dem fertigen Short, sonst aus dem Original. */
export function Thumb({ job, clip }) {
  const [gone, setGone] = useState(false);
  const src = `${thumbUrl(job.id, clip.id)}&v=${clip.rendered_at || `h${Math.round(clip.start)}`}`;
  useEffect(() => setGone(false), [src]);
  return <span className="clip-thumb">{gone ? <Clapperboard size={14} /> : <img src={src} alt="" loading="lazy" onError={() => setGone(true)} />}</span>;
}

// ---------------------------------------------------------------- Bereich „Untertitel“

function SubtitleLook({ pv, saveLook, scope, setScope, children }) {
  const ownKeys = pv.scopes?.subtitles || [];
  const s = pv.look.subtitles || {};
  const set = (patch) => saveLook(scope, "subtitles", patch);
  const generic = !["bunt", "clean"].includes(s.animation), words = s.words || (s.animation === "clean" ? 2 : 3);
  return (
    <Block title="Aussehen" action={<Scope scope={scope} setScope={setScope} own={ownKeys.length > 0} onReset={() => saveLook("clip", "subtitles", Object.fromEntries(ownKeys.map((k) => [k, null])), "Wieder wie die anderen Clips")} />}>
      <label className="field"><span>Animation</span>
        <select value={s.animation || "bunt"} onChange={(e) => set({ animation: e.target.value })}>
          {ANIMATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></label>
      <div className="look-grid">
        <label className="field"><span>Schrift</span>
          <select value={s.font || "Montserrat Black"} onChange={(e) => set({ font: e.target.value })}>
            {FONTS.map((x) => <option key={x}>{x}</option>)}
          </select></label>
        <label className="field"><span>Wörter auf einmal <em>{words}</em></span>
          <input type="range" min="1" max="6" value={words} onChange={(e) => set({ words: +e.target.value })} /></label>
        {s.animation !== "bunt" && (
          <label className="field"><span>{s.animation === "clean" ? "Farbe Schlüsselwort" : "Farbe aktives Wort"}</span>
            <input type="color" value={s.highlight || (s.animation === "clean" ? "#FFD21F" : "#FFE500")} onChange={(e) => set({ highlight: e.target.value })} /></label>
        )}
        {generic && (
          <label className="field"><span>Farbe Betonung</span>
            <input type="color" value={s.emphasis_color || "#FF3B5C"} onChange={(e) => set({ emphasis_color: e.target.value })} /></label>
        )}
      </div>
      {generic && <Toggle label="Großbuchstaben" checked={!!s.uppercase} onChange={(uppercase) => set({ uppercase })} />}
      {children}
      <button className="btn sm ghost self-start" onClick={() => set({ y: null, scale: null })} title="Im Bild ziehst du die Untertitel an ihrem Rahmen, die Ecken ändern die Größe"><Undo2 size={13} />Größe und Position zurücksetzen</button>
    </Block>
  );
}

// ---------------------------------------------------------------- Bereich „Schnitt“: Pausen und Zooms

function Tempo({ pv, saveLook, scope, setScope, children }) {
  const { cut, opts } = pv.look, own = pv.scopes?.cut || [];
  const level = opts.jumpcuts ? cut.jumpcuts : "aus";
  const setJump = async (v) => {
    if (v === "aus") await saveLook(scope, "opts", { jumpcuts: false });
    else {
      await saveLook(scope, "cut", { jumpcuts: v });
      if (!opts.jumpcuts) await saveLook(scope, "opts", { jumpcuts: true });
    }
  };
  const reset = async () => {
    if (own.length) await saveLook("clip", "cut", Object.fromEntries(own.map((k) => [k, null])));
    if (pv.scopes?.opts?.includes("jumpcuts")) await saveLook("clip", "opts", { jumpcuts: null });
  };
  return (
    <Block title="Tempo" action={<Scope scope={scope} setScope={setScope} own={own.length > 0 || pv.scopes?.opts?.includes("jumpcuts")} onReset={reset} />}>
      <div className="field"><span>Sprechpausen kürzen {pv.removed?.length > 0 && <em>{pv.removed.reduce((a, r) => a + r.end - r.start, 0).toFixed(1).replace(".", ",")} s raus</em>}</span>
        <div className="segmented wide">
          {[["aus", "Aus"], ["sanft", "Sanft"], ["normal", "Normal"], ["stark", "Stark"]].map(([v, l]) => (
            <button key={v} className={level === v ? "active" : ""} onClick={() => setJump(v)}>{l}</button>
          ))}
        </div>
      </div>
      {children}
      {!pv.zoom?.ki && <div className="field"><span>Heranzoomen</span>
        <div className="segmented wide">
          {[[0, "Aus"], [3, "Alle 3 s"], [5, "Alle 5 s"], [8, "Alle 8 s"]].map(([v, l]) => (
            <button key={v} className={(cut.zoom_alle || 0) === v ? "active" : ""} onClick={() => saveLook(scope, "cut", { zoom_alle: v })}>{l}</button>
          ))}
        </div>
      </div>}
      {!pv.zoom?.ki && cut.zoom_alle > 0 && <Slider label="Zoomstärke" value={cut.zoom_staerke || 8} min={3} max={25} onSave={(v) => saveLook(scope, "cut", { zoom_staerke: v })} />}
    </Block>
  );
}

// ---------------------------------------------------------------- Bereich „Extras“: Kanäle und Fortschrittsbalken

function Extras({ pv, saveLook, scope, setScope, refresh }) {
  const own = (pv.scopes?.opts || []).filter((k) => k !== "jumpcuts"), { opts } = pv.look;
  const set = (patch) => saveLook(scope, "opts", patch);
  return (
    <Block title="Einblenden" action={<Scope scope={scope} setScope={setScope} own={own.length > 0} onReset={() => saveLook("clip", "opts", Object.fromEntries(own.map((k) => [k, null])), "Wieder wie die anderen Clips")} />}>
      <Toggle label="Fortschrittsbalken" checked={!!opts.progress_bar} onChange={(v) => set({ progress_bar: v })} />
      <Toggle label="Meine Kanäle" checked={!!opts.socials} onChange={(v) => set({ socials: v })} />
      {opts.socials && <>
        <div className="segmented wide">
          <button className={opts.socials_mode !== "outro" ? "active" : ""} onClick={() => set({ socials_mode: "overlay", socials_seconds: null, socials_start: null })}>Über dem Clip</button>
          <button className={opts.socials_mode === "outro" ? "active" : ""} onClick={() => set({ socials_mode: "outro", socials_seconds: null, socials_start: null })}>Abspann danach</button>
        </div>
        {pv.socials && (!!opts.socials_seconds || opts.socials_start != null) && <button className="btn sm ghost self-start" onClick={() => set({ socials_seconds: 0, socials_start: null })}><Undo2 size={13} />Zeit automatisch</button>}
        <SocialNames missing={!pv.socials} refresh={refresh} />
      </>}
    </Block>
  );
}

/** Kanalnamen direkt im Studio eintragen. Ohne Namen blenden Vorschau und Render nichts ein. */
function SocialNames({ missing, refresh }) {
  const [saved, setSaved] = useState(null);
  const [open, setOpen] = useState(missing); // bleibt offen, wenn der erste Name gespeichert ist
  useEffect(() => { if (missing) setOpen(true); }, [missing]);
  useEffect(() => { api.accounts().then((d) => setSaved(d.settings.shorts.socials)).catch((e) => toast(e.message, "bad")); }, []);
  const save = async (socials) => {
    try {
      const res = await api.saveSettings({ shorts: { socials } });
      setSaved(res.shorts.socials);
      toast("Gespeichert, gilt für alle Videos");
      refresh();
    } catch (e) { toast(e.message, "bad"); }
  };
  return (
    <>
      {missing && <p className="small warn-text">Trag mindestens einen Kanalnamen ein, sonst erscheint nichts.</p>}
      {!open && <button className="btn sm ghost self-start" onClick={() => setOpen(true)}><AtSign size={13} />Kanalnamen ändern</button>}
      {open && saved && <div className="form-grid compact"><SocialFields saved={saved} onSave={save} /></div>}
    </>
  );
}
