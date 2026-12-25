import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check, ChevronRight, ExternalLink, Folder, FolderPlus, ImagePlus, Link2, Loader2, Merge, Plus, Search, Sparkles, StickyNote, Trash2, X,
} from "lucide-react";
import { api, refImageUrl } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import { LONGFORM } from "../umfang.js";

export const FORMAT_LABEL = { shorts: "Shorts", long: "Long-Form", beide: LONGFORM ? "Shorts + Long" : "Shorts", sonstiges: "Sonstiges" };
const FILTERS = [["alle", "Alle"], ["shorts", "Shorts"], ["long", "Long-Form"], ["sonstiges", "Sonstiges"]].filter(([k]) => LONGFORM || k !== "long");
const PLATFORM = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };

// Titelbild eines Ordners: erst eigene Screenshots, dann Vorschaubilder der Videos
export const refCovers = (r) => [
  ...(r.bilder || []).map(refImageUrl),
  ...(r.links || []).map((l) => l.meta?.vorschau).filter(Boolean),
];
export const refThumb = (r) => refCovers(r)[0] || null;
const fmtViews = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} Mio.` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : n ? String(n) : "");
const fmtLen = (s) => (!s ? "" : s < 180 ? `${s} s` : `${Math.round(s / 60)} min`);
const imageFiles = (list) => [...(list || [])].filter((f) => f.type?.startsWith("image/"));
const urlsIn = (t) => (t || "").match(/https?:\/\/[^\s,]+/gi) || [];
const typing = () => ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);

/**
 * Referenz-Board: Ordner (z. B. pro Creator) mit beliebig vielen Video-Links und Screenshots.
 * Jeder Ordner ist eine Datei content/references/<id>.md (eine Wahrheit für App und Agenten).
 */
export default function References({ folderId }) {
  return folderId ? <FolderPage key={folderId} folderId={folderId} /> : <Board />;
}

// ================================================================ Übersicht
function Board() {
  const [refs, setRefs] = useState(null);
  const [aspects, setAspects] = useState({});
  const [q, setQ] = useState("");
  const [format, setFormat] = useState("alle");
  const [aspectFilter, setAspectFilter] = useState([]);
  const [tagFilter, setTagFilter] = useState(null);
  const [creating, setCreating] = useState(null); // {titel, links, files}
  const [dragOver, setDragOver] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.references();
      setRefs(d.references.filter((r) => LONGFORM || r.format !== "long"));
      setAspects(d.aspects);
    } catch (e) {
      toast(e.message, "bad");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Strg+V aufs Board: Links/Screenshots -> Dialog „Neuer Ordner“ vorbefüllt
  useEffect(() => {
    const onPaste = (e) => {
      if (creating || typing()) return;
      const files = imageFiles(e.clipboardData?.files);
      const links = urlsIn(e.clipboardData?.getData("text"));
      if (files.length || links.length) { e.preventDefault(); setCreating({ titel: "", links: links.join("\n"), files }); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [creating]);

  const allTags = useMemo(() => [...new Set((refs || []).flatMap((r) => r.tags || []))].sort(), [refs]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (refs || []).filter((r) => {
      if (format !== "alle" && !(r.format === format || (r.format === "beide" && format !== "sonstiges"))) return false;
      if (aspectFilter.length && !aspectFilter.some((a) => r.aspekte?.includes(a))) return false;
      if (tagFilter && !r.tags?.includes(tagFilter)) return false;
      const hay = [r.titel, r.creator, r.gut, ...(r.tags || []), ...Object.values(r.bausteine || {}), ...(r.links || []).map((l) => `${l.titel} ${l.notiz}`)];
      return !needle || hay.join(" ").toLowerCase().includes(needle);
    });
  }, [refs, q, format, aspectFilter, tagFilter]);
  const counts = useMemo(() => {
    const c = { alle: refs?.length || 0, shorts: 0, long: 0, sonstiges: 0 };
    for (const r of refs || []) {
      if (r.format === "beide") { c.shorts++; c.long++; } else c[r.format] = (c[r.format] || 0) + 1;
    }
    return c;
  }, [refs]);

  const dropOnBoard = (e) => {
    e.preventDefault();
    setDragOver(false);
    const files = imageFiles(e.dataTransfer.files);
    const links = urlsIn(e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"));
    if (files.length || links.length) setCreating({ titel: "", links: links.join("\n"), files });
  };
  // Screenshots direkt auf eine Ordner-Kachel ziehen
  const dropOnFolder = async (e, r) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = imageFiles(e.dataTransfer.files);
    const links = urlsIn(e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"));
    try {
      for (const f of files) await api.addReferenceImage(r.id, f);
      if (links.length) await api.addReferenceLinks(r.id, links);
      if (files.length || links.length) toast(`Zu „${r.titel}“ hinzugefügt`);
      load();
    } catch (err) {
      toast(err.message, "bad");
    }
  };

  if (!refs) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  return (
    <div className={`page refs-page ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => { if (!creating) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
      onDrop={dropOnBoard}>
      <header className="page-head plan-head">
        <div className="plan-title">
          <h1>Referenzen</h1>
          <span className="chip-soft">{refs.length} Ordner</span>
        </div>
        <div className="plan-actions">
          <div className="search-box"><Search size={14} /><input placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <button className="btn primary" onClick={() => setCreating({ titel: "", links: "", files: [] })}><FolderPlus size={15} />Neuer Ordner</button>
        </div>
      </header>

      <div className="ref-filters">
        <div className="segmented">
          {FILTERS.map(([k, label]) => (
            <button key={k} className={format === k ? "active" : ""} onClick={() => setFormat(k)}>{label} <span className="count">{counts[k] || 0}</span></button>
          ))}
        </div>
        <div className="aspect-chips">
          {Object.entries(aspects).map(([k, label]) => (
            <button key={k} className={`aspect-chip ${aspectFilter.includes(k) ? "on" : ""}`}
              onClick={() => setAspectFilter(aspectFilter.includes(k) ? aspectFilter.filter((x) => x !== k) : [...aspectFilter, k])}>{label}</button>
          ))}
          {(aspectFilter.length > 0 || tagFilter) && <button className="link small" onClick={() => { setAspectFilter([]); setTagFilter(null); }}><X size={12} />Filter zurücksetzen</button>}
        </div>
        {allTags.length > 0 && (
          <div className="tag-row">
            {allTags.map((t) => <button key={t} className={`tag-chip ${tagFilter === t ? "on" : ""}`} onClick={() => setTagFilter(tagFilter === t ? null : t)}>#{t}</button>)}
          </div>
        )}
      </div>

      {refs.length === 0 ? (
        <div className="empty">
          <Folder size={28} />
          <div>Leg einen Ordner an, z. B. pro Creator, und kipp Links und Screenshots hinein.</div>
          <button className="btn primary" onClick={() => setCreating({ titel: "", links: "", files: [] })}><FolderPlus size={15} />Neuer Ordner</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-inline">Kein Ordner passt zu den Filtern.</div>
      ) : (
        <div className="ref-grid">
          {shown.map((r) => <FolderCard key={r.id} r={r} aspects={aspects} onDrop={(e) => dropOnFolder(e, r)} />)}
        </div>
      )}

      <p className="muted small footnote">Tipp: Links oder Screenshots einfach mit Strg+V einfügen oder hierher ziehen – auch direkt auf einen Ordner.</p>
      {dragOver && <div className="drop-overlay"><FolderPlus size={28 } />Auf einen Ordner ziehen – oder hier loslassen für einen neuen Ordner</div>}
      {creating && <CreateDialog initial={creating} onClose={() => setCreating(null)} onCreated={(r) => { setCreating(null); go(`/referenzen/${r.id}`); }} />}
    </div>
  );
}

function FolderCard({ r, aspects, onDrop }) {
  const covers = refCovers(r).slice(0, 4);
  const [over, setOver] = useState(false);
  return (
    <a className={`ref-card ${over ? "over" : ""}`} href={`#/referenzen/${r.id}`}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
      onDragLeave={() => setOver(false)} onDrop={(e) => { setOver(false); onDrop(e); }}>
      <div className={`ref-media mosaic n${covers.length}`}>
        {covers.length ? covers.map((c, i) => <img key={i} src={c} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />) : <Folder size={28} />}
        <span className="ref-format">{FORMAT_LABEL[r.format] || r.format}</span>
      </div>
      <div className="ref-body">
        <strong className="ellipsis">{r.titel}</strong>
        <span className="muted small ellipsis">
          {[r.links?.length ? `${r.links.length} ${r.links.length === 1 ? "Video" : "Videos"}` : null, r.bilder?.length ? `${r.bilder.length} ${r.bilder.length === 1 ? "Bild" : "Bilder"}` : null, r.creator && r.creator !== r.titel ? r.creator : null].filter(Boolean).join(" · ") || "leer"}
        </span>
        {r.aspekte?.length > 0 && (
          <div className="ref-aspects">
            {r.aspekte.slice(0, 4).map((a) => <span key={a} className="aspect-tag">{aspects[a] || a}</span>)}
            {r.aspekte.length > 4 && <span className="aspect-tag">+{r.aspekte.length - 4}</span>}
          </div>
        )}
      </div>
    </a>
  );
}

function CreateDialog({ initial, onClose, onCreated }) {
  const [titel, setTitel] = useState(initial.titel || "");
  const [links, setLinks] = useState(initial.links || "");
  const [files, setFiles] = useState(initial.files || []);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const n = urlsIn(links).length;

  const submit = async () => {
    setBusy(true);
    try {
      let r = await api.createReference({ titel, links: urlsIn(links) });
      for (const f of files) r = await api.addReferenceImage(r.id, f);
      toast(`Ordner „${r.titel}“ angelegt`);
      onCreated(r);
    } catch (e) {
      toast(e.message, "bad");
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setFiles([...files, ...imageFiles(e.dataTransfer.files)]); const u = urlsIn(e.dataTransfer.getData("text/plain")); if (u.length) setLinks((links ? links + "\n" : "") + u.join("\n")); }}>
        <div className="modal-head">
          <div><strong>Neuer Ordner</strong><div className="muted small">z. B. ein Creator, ein Format oder ein Thema</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <div className="field">
          <span>Name <em>– leer lassen: Cadence nimmt den Kanalnamen aus den Links</em></span>
          <input autoFocus value={titel} placeholder="z. B. Jagdwurst Janik" onChange={(e) => setTitel(e.target.value)} />
        </div>
        <div className="field">
          <span>Video-Links <em>– beliebig viele, einer pro Zeile</em></span>
          <textarea rows={5} value={links} placeholder={"https://www.youtube.com/watch?v=…\nhttps://www.tiktok.com/@…/video/…"} onChange={(e) => setLinks(e.target.value)} />
          <span className="muted small">{n ? `${n} Link${n === 1 ? "" : "s"} erkannt – Titel, Aufrufe, Länge und Vorschaubild holt Cadence automatisch.` : "Vorschaubilder von YouTube-Videos kommen automatisch – Screenshots brauchst du dafür nicht."}</span>
        </div>
        <div className="field">
          <span>Screenshots <em>(optional)</em></span>
          <div className="create-files">
            {files.map((f, i) => <span key={i} className="tag-chip on">{f.name || "Screenshot"}<button onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={11} /></button></span>)}
            <button className="btn ghost sm" onClick={() => fileRef.current?.click()}><ImagePlus size={14} />Bilder wählen</button>
            <span className="muted small">oder hierher ziehen</span>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { setFiles([...files, ...imageFiles(e.target.files)]); e.target.value = ""; }} />
          </div>
        </div>
        <div className="actions-end">
          <button className="btn ghost" onClick={onClose}>Abbrechen</button>
          <button className="btn primary" disabled={busy} onClick={submit}>{busy ? <Loader2 size={15} className="spin" /> : <FolderPlus size={15} />}{busy && n ? "Lade Video-Daten …" : "Ordner anlegen"}</button>
        </div>
      </div>
    </div>
  );
}

// ================================================================ Ordner-Ansicht
function FolderPage({ folderId }) {
  const [r, setR] = useState(null);
  const [aspects, setAspects] = useState({});
  const [saveState, setSaveState] = useState(null);
  const [linkText, setLinkText] = useState("");
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [openLink, setOpenLink] = useState(null);
  const [merging, setMerging] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const timer = useRef(null);

  useEffect(() => {
    api.reference(folderId).then(setR).catch((e) => toast(e.message, "bad"));
    api.references().then((d) => setAspects(d.aspects)).catch(() => {});
  }, [folderId]);

  const save = async (patch) => {
    setSaveState("saving");
    try {
      const next = await api.updateReference(folderId, patch);
      setR(next);
      setSaveState("saved");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaveState(null), 1500);
    } catch (e) {
      setSaveState(null);
      toast(e.message, "bad");
    }
  };

  const addImages = useCallback(async (files) => {
    const list = imageFiles(files);
    if (!list.length) return;
    for (const f of list) {
      try { setR(await api.addReferenceImage(folderId, f)); } catch (e) { toast(e.message, "bad"); }
    }
    toast(`${list.length} Bild${list.length === 1 ? "" : "er"} hinzugefügt`);
  }, [folderId]);

  const addLinks = useCallback(async (text) => {
    const urls = urlsIn(text);
    if (!urls.length) return;
    setAdding(true);
    try {
      const before = r?.links.length || 0;
      const next = await api.addReferenceLinks(folderId, urls);
      setR(next);
      setLinkText("");
      toast(`${next.links.length - before} Video${next.links.length - before === 1 ? "" : "s"} hinzugefügt`);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setAdding(false);
    }
  }, [folderId, r?.links.length]);

  useEffect(() => {
    const onPaste = (e) => {
      if (openLink || merging) return;
      const files = imageFiles(e.clipboardData?.files);
      if (files.length) { e.preventDefault(); addImages(files); return; }
      if (!typing()) {
        const urls = urlsIn(e.clipboardData?.getData("text"));
        if (urls.length) { e.preventDefault(); addLinks(urls.join("\n")); }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addImages, addLinks, openLink, merging]);

  if (!r) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  const toggleAspect = (k) => {
    const on = r.aspekte.includes(k);
    const patch = { aspekte: on ? r.aspekte.filter((a) => a !== k) : [...r.aspekte, k] };
    if (on && r.bausteine[k]) patch.bausteine = { [k]: "" };
    save(patch);
  };
  const addTag = () => {
    const t = tagInput.trim().replace(/^#/, "").toLowerCase();
    if (!t) return;
    setTagInput("");
    save({ tags: [...new Set([...(r.tags || []), t])] });
  };
  const saveLinks = (links) => save({ links: links.map((l) => ({ url: l.url, notiz: l.notiz, format: l.format })) });
  const totalViews = r.links.reduce((n, l) => n + (l.meta?.aufrufe || 0), 0);

  return (
    <div className={`page refs-page ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
      onDrop={(e) => {
        e.preventDefault(); setDragOver(false);
        addImages(e.dataTransfer.files);
        const urls = urlsIn(e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"));
        if (urls.length) addLinks(urls.join("\n"));
      }}>
      <div className="crumbs"><a href="#/referenzen">Referenzen</a><ChevronRight size={13} /><span>{r.titel}</span></div>

      <header className="folder-head">
        <div className="folder-title">
          <Folder size={20} className="muted" />
          <input className="folder-name" value={r.titel} onChange={(e) => setR({ ...r, titel: e.target.value })} onBlur={(e) => save({ titel: e.target.value })} />
          <span className={`save-state ${saveState === "saved" ? "saved" : ""}`}>
            {saveState === "saving" ? <><Loader2 size={12} className="spin" />Speichert …</> : saveState === "saved" ? <><Check size={12} />Gespeichert</> : null}
          </span>
        </div>
        <div className="job-actions">
          {LONGFORM && <div className="segmented">
            {["shorts", "long", "beide", "sonstiges"].map((f) => (
              <button key={f} className={r.format === f ? "active" : ""} onClick={() => save({ format: f })}>{{ shorts: "Shorts", long: "Long-Form", beide: "Beides", sonstiges: "Andere" }[f]}</button>
            ))}
          </div>}
          <button className="btn ghost" onClick={() => setMerging(true)} title="Andere Ordner in diesen übernehmen"><Merge size={15} />Zusammenführen</button>
          <button className="icon-btn danger" title="Ordner löschen" onClick={() => setConfirmDelete(true)}><Trash2 size={15} /></button>
        </div>
      </header>
      {confirmDelete && (
        <div className="confirm-box" style={{ marginBottom: 16 }}>
          <div><strong>Ordner „{r.titel}“ löschen?</strong><p className="muted small">Die Datei <code>content/references/{r.id}.md</code> und alle {r.bilder.length} Screenshots werden gelöscht.</p></div>
          <div className="actions-end">
            <button className="btn ghost" onClick={() => setConfirmDelete(false)}>Behalten</button>
            <button className="btn destructive" onClick={async () => { await api.deleteReference(folderId); toast("Ordner gelöscht"); go("/referenzen"); }}><Trash2 size={14} />Löschen</button>
          </div>
        </div>
      )}

      <div className="folder-layout">
        <div className="folder-main">
          <div className="folder-add card">
            <textarea rows={2} value={linkText} placeholder="Video-Links einfügen – beliebig viele, einer pro Zeile (oder einfach Strg+V auf der Seite)"
              onChange={(e) => setLinkText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) addLinks(linkText); }} />
            <div className="folder-add-actions">
              <button className="btn ghost sm" onClick={() => fileRef.current?.click()}><ImagePlus size={15} />Screenshots</button>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addImages(e.target.files); e.target.value = ""; }} />
              <button className="btn primary sm" disabled={!urlsIn(linkText).length || adding} onClick={() => addLinks(linkText)}>
                {adding ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}{urlsIn(linkText).length > 1 ? `${urlsIn(linkText).length} Links hinzufügen` : "Link hinzufügen"}
              </button>
            </div>
          </div>

          <section>
            <div className="section-head">
              <h2>Videos <span className="muted">{r.links.length}</span></h2>
              {totalViews > 0 && <span className="muted small">zusammen {fmtViews(totalViews)} Aufrufe</span>}
            </div>
            {r.links.length === 0 ? (
              <div className="empty-inline muted small">Noch keine Videos. Links oben einfügen.</div>
            ) : (
              <div className="video-grid">
                {r.links.map((l) => (
                  <div key={l.url} className="video-card" role="button" tabIndex={0} onClick={() => setOpenLink(l.url)} onKeyDown={(e) => e.key === "Enter" && setOpenLink(l.url)}>
                    <div className="video-thumb">
                      {l.meta?.vorschau ? <img src={l.meta.vorschau} alt="" loading="lazy" /> : <Link2 size={20} />}
                      {l.meta?.laenge_s ? <span className="clip-duration">{fmtLen(l.meta.laenge_s)}</span> : null}
                      {l.notiz && <span className="video-note-dot" title={l.notiz}><StickyNote size={12} /></span>}
                    </div>
                    <div className="video-text">
                      <span className="ellipsis2">{l.titel || l.url}</span>
                      <span className="muted small ellipsis">{[PLATFORM[l.meta?.plattform], l.meta?.aufrufe ? `${fmtViews(l.meta.aufrufe)} Aufrufe` : null, l.format && l.format !== r.format ? FORMAT_LABEL[l.format] : null].filter(Boolean).join(" · ")}</span>
                    </div>
                    <button className="icon-btn sm video-x" title="Aus Ordner entfernen" onClick={(e) => { e.stopPropagation(); saveLinks(r.links.filter((x) => x.url !== l.url)); }}><X size={12} /></button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="section-head"><h2>Screenshots <span className="muted">{r.bilder.length}</span></h2></div>
            <div className="shot-grid">
              {r.bilder.map((b) => (
                <div key={b} className="shot">
                  <a href={refImageUrl(b)} target="_blank" rel="noreferrer"><img src={refImageUrl(b)} alt="" loading="lazy" /></a>
                  <button className="icon-btn sm" title="Bild entfernen" onClick={() => save({ bilder: r.bilder.filter((x) => x !== b) })}><X size={12} /></button>
                </div>
              ))}
              <button className="shot-add" onClick={() => fileRef.current?.click()}>
                <ImagePlus size={18} /><span>Screenshots</span><span className="muted small">klicken, ziehen oder Strg+V</span>
              </button>
            </div>
          </section>
          {r.rest?.length > 0 && (
            <details className="ref-rest">
              <summary className="muted small">Weitere Abschnitte aus der Datei ({r.rest.map((x) => x[0]).join(", ")})</summary>
              {r.rest.map(([h, c]) => <div key={h}><strong className="small">{h}</strong><pre>{c}</pre></div>)}
            </details>
          )}
        </div>

        <aside className="folder-side card">
          <div className="row-between">
            <h2>Gilt für den ganzen Ordner</h2>
            <button className="btn sm" disabled={suggesting} onClick={async () => {
              setSuggesting(true);
              try { setR(await api.suggestReference(folderId)); toast("KI-Vorschlag übernommen – bitte prüfen"); } catch (e) { toast(e.message, "bad"); } finally { setSuggesting(false); }
            }} title="Die KI schaut sich Screenshots, Vorschaubilder und Video-Titel an und füllt leere Felder">
              {suggesting ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}{suggesting ? "Analysiert …" : "KI-Vorschlag"}
            </button>
          </div>
          <div className="field">
            <span>Creator / Kanal</span>
            <input value={r.creator} onChange={(e) => setR({ ...r, creator: e.target.value })} onBlur={(e) => save({ creator: e.target.value })} />
          </div>
          <div className="field">
            <span>Was genau ist daran gut? <em>– das Wichtigste für die KI</em></span>
            <textarea rows={4} value={r.gut} placeholder="z. B. „Titel übertreiben den Schmerz, Thumbnails: Gesicht + 3 Wörter, Hook als steile These“"
              onChange={(e) => setR({ ...r, gut: e.target.value })} onBlur={(e) => save({ gut: e.target.value })} />
          </div>
          <div className="field">
            <span>Aspekte <em>– wofür steht dieser Ordner?</em></span>
            <div className="aspect-list">
              {Object.entries(aspects).map(([k, label]) => {
                const on = r.aspekte.includes(k);
                return (
                  <div key={k} className={`aspect-row ${on ? "on" : ""}`}>
                    <button className={`aspect-chip ${on ? "on" : ""}`} onClick={() => toggleAspect(k)}>{on && <Check size={12} />}{label}</button>
                    {on && (
                      <textarea rows={2} value={r.bausteine[k] || ""} placeholder={`Was genau am ${label} ist gut?`}
                        onChange={(e) => setR({ ...r, bausteine: { ...r.bausteine, [k]: e.target.value } })}
                        onBlur={(e) => save({ bausteine: { [k]: e.target.value } })} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="field">
            <span>Tags</span>
            <div className="tag-edit">
              {(r.tags || []).map((t) => <span key={t} className="tag-chip on">#{t}<button onClick={() => save({ tags: r.tags.filter((x) => x !== t) })} title="Entfernen"><X size={11} /></button></span>)}
              <input value={tagInput} placeholder="Tag + Enter" onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(); } }} onBlur={addTag} />
            </div>
          </div>
          <span className="muted small">Gespeichert in <code>content/references/{r.id}.md</code></span>
        </aside>
      </div>

      {dragOver && <div className="drop-overlay"><ImagePlus size={28} />Loslassen, um Screenshots oder Links hinzuzufügen</div>}
      {openLink && (
        <LinkDialog link={r.links.find((l) => l.url === openLink)} folderFormat={r.format}
          onSave={(patch) => saveLinks(r.links.map((l) => (l.url === openLink ? { ...l, ...patch } : l)))}
          onRemove={() => { saveLinks(r.links.filter((l) => l.url !== openLink)); setOpenLink(null); }}
          onClose={() => setOpenLink(null)} />
      )}
      {merging && <MergeDialog target={r} onClose={() => setMerging(false)} onMerged={(next) => { setR(next); setMerging(false); }} />}
    </div>
  );
}

function LinkDialog({ link, folderFormat, onSave, onRemove, onClose }) {
  const [notiz, setNotiz] = useState(link?.notiz || "");
  if (!link) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div><strong>{link.titel || "Video"}</strong><div className="muted small">{[link.creator, PLATFORM[link.meta?.plattform], link.meta?.aufrufe ? `${fmtViews(link.meta.aufrufe)} Aufrufe` : null, fmtLen(link.meta?.laenge_s), link.meta?.veroeffentlicht && new Date(link.meta.veroeffentlicht).toLocaleDateString("de-DE")].filter(Boolean).join(" · ")}</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        {link.meta?.vorschau && <img className="link-preview" src={link.meta.vorschau} alt="" />}
        <div className="field">
          <span>Notiz zu diesem Video <em>(optional – z. B. „Hook ab 0:05 genau so“)</em></span>
          <textarea rows={3} autoFocus value={notiz} onChange={(e) => setNotiz(e.target.value)} />
        </div>
        {LONGFORM && <div className="field">
          <span>Format</span>
          <div className="segmented">
            {[["", `wie Ordner (${FORMAT_LABEL[folderFormat]})`], ["shorts", "Short"], ["long", "Long-Form"]].map(([f, label]) => (
              <button key={f || "x"} className={(link.format || "") === f ? "active" : ""} onClick={() => onSave({ format: f, notiz })}>{label}</button>
            ))}
          </div>
        </div>}
        <div className="actions-end">
          <button className="btn ghost danger push-left" onClick={onRemove}><Trash2 size={14} />Entfernen</button>
          <a className="btn ghost" href={link.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Öffnen</a>
          <button className="btn primary" onClick={() => { onSave({ notiz }); onClose(); }}><Check size={14} />Speichern</button>
        </div>
      </div>
    </div>
  );
}

function MergeDialog({ target, onClose, onMerged }) {
  const [refs, setRefs] = useState([]);
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.references().then((d) => setRefs(d.references.filter((x) => x.id !== target.id))).catch(() => {}); }, [target.id]);
  // gleicher Creator zuerst
  const sorted = [...refs].sort((a, b) => ((b.creator && b.creator === target.creator) - (a.creator && a.creator === target.creator)));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div><strong>In „{target.titel}“ zusammenführen</strong><div className="muted small">Videos, Screenshots, Aspekte, Tags und Texte der gewählten Ordner wandern hierher, die alten Ordner werden gelöscht.</div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <div className="merge-list">
          {sorted.map((x) => {
            const thumb = refThumb(x);
            const on = picked.includes(x.id);
            return (
              <label key={x.id} className={`merge-item ${on ? "on" : ""}`}>
                <input type="checkbox" checked={on} onChange={() => setPicked(on ? picked.filter((p) => p !== x.id) : [...picked, x.id])} />
                {thumb ? <img src={thumb} alt="" /> : <span className="ph"><Folder size={14} /></span>}
                <span className="merge-text">
                  <span className="ellipsis">{x.titel}</span>
                  <span className="muted small">{x.links?.length || 0} Videos · {x.bilder?.length || 0} Bilder{x.creator && x.creator === target.creator ? " · gleicher Creator" : ""}</span>
                </span>
              </label>
            );
          })}
          {!sorted.length && <div className="empty-small">Keine weiteren Ordner.</div>}
        </div>
        <div className="actions-end">
          <button className="btn ghost" onClick={onClose}>Abbrechen</button>
          <button className="btn primary" disabled={!picked.length || busy} onClick={async () => {
            setBusy(true);
            try { const next = await api.mergeReferences(target.id, picked); toast(`${picked.length} Ordner übernommen`); onMerged(next); } catch (e) { toast(e.message, "bad"); setBusy(false); }
          }}>{busy ? <Loader2 size={14} className="spin" /> : <Merge size={14} />}{picked.length ? `${picked.length} Ordner übernehmen` : "Ordner wählen"}</button>
        </div>
      </div>
    </div>
  );
}
