import { useCallback, useEffect, useState } from "react";
import { Blocks, Check, FileText, FolderOpen, KeyRound, Loader2, Palette, Plus, Search, Sparkles, Star, Trash2, Tv, Users, Wand2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { ask } from "../ask.js";
import { api } from "../api.js";
import { FORMAT_LABEL, refThumb } from "./References.jsx";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";
import { Badge } from "./Status.jsx";
import { LONGFORM } from "../umfang.js";

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mio.` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? 0));

export default function Styles() {
  const [data, setData] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [newName, setNewName] = useState("");
  const [apiKey, setApiKey] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api.styles();
      if (!LONGFORM) d.styles = d.styles.filter((s) => s.format !== "long");
      setData(d);
      setActiveId((cur) => cur || d.styles[0]?.id || null);
    } catch (e) {
      toast(e.message, "bad");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = async () => {
    try {
      const s = await api.createStyle(newName || "Mein Stil");
      setNewName("");
      setActiveId(s.id);
      await load();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  if (!data) return <div className="page"><div className="skeleton hero-skeleton" /></div>;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Stile</h1>
        <p className="muted">
          Bau deinen Stil aus Referenzen zusammen – pro Aspekt (Hook, Schnitt, Untertitel, Motion Graphics …) die passenden
          Vorbilder. Dazu optional erfolgreiche Kanäle und eigene Videos. Der Stil fließt in Clip-Auswahl, Hooks,
          Titel{LONGFORM ? ", Untertitel und Long-Form-Skripte" : " und Untertitel"} ein.
        </p>
      </header>

      {!data.has_api_key && (
        <section className="card form-section">
          <div className="form-section-head"><span className="step-num"><KeyRound size={14} /></span><h2>YouTube-Daten-API-Schlüssel</h2></div>
          <p className="muted small">
            Für die Analyse fremder Kanäle braucht es einen kostenlosen API-Schlüssel: In der <a className="link inline" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud Console</a> im
            selben Projekt wie für YouTube unter „Anmeldedaten → Anmeldedaten erstellen → API-Schlüssel“. Die YouTube Data API v3 muss aktiviert sein.
            Es werden nur öffentliche Daten gelesen (Titel, Aufrufe, Länge) – keine Videos heruntergeladen.
          </p>
          <div className="inline-form">
            <input type="password" placeholder="API-Schlüssel (AIza…)" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            <button className="btn primary" disabled={!apiKey} onClick={async () => {
              try { await api.youtubeApiKey(apiKey); setApiKey(""); toast("API-Schlüssel gespeichert"); load(); } catch (e) { toast(e.message, "bad"); }
            }}><Check size={16} />Speichern</button>
          </div>
        </section>
      )}

      <div className="styles-layout">
        <aside className="style-list card">
          <div className="style-list-head">Deine Stile</div>
          {data.styles.map((s) => (
            <button key={s.id} className={`style-item ${s.id === activeId ? "active" : ""}`} onClick={() => setActiveId(s.id)}>
              <span className="style-icon"><Palette size={15} /></span>
              <span className="style-item-text">
                <span className="ellipsis">{s.name}</span>
                <span className="muted small">
                  {LONGFORM && `${FORMAT_LABEL[s.format || "beide"]} · `}{s.running ? "Analyse läuft …" : s.profile ? "analysiert" : Object.keys(s.aspekte || {}).length ? `${Object.keys(s.aspekte).length} Aspekte` : "leer"}
                </span>
              </span>
              {(LONGFORM ? Object.values(data.defaults || {}) : [data.defaults?.shorts]).includes(s.id) && <Star size={14} className="star" fill="currentColor" />}
            </button>
          ))}
          <div className="inline-form">
            <input placeholder="Neuer Stil, z. B. Gaming-Shorts" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
            <button className="icon-btn" onClick={create} title="Stil anlegen"><Plus size={16} /></button>
          </div>
        </aside>

        {activeId ? (
          <StyleDetail key={activeId} styleId={activeId} defaults={data.defaults || {}} hasKey={data.has_api_key} onChange={load} onDeleted={() => { setActiveId(null); load(); }} />
        ) : (
          <div className="empty">
            <Palette size={28} />
            <div>Leg einen Stil an und füge erfolgreiche Vorbild-Kanäle hinzu.</div>
          </div>
        )}
      </div>
    </div>
  );
}

function StyleDetail({ styleId, defaults, hasKey, onChange, onDeleted }) {
  const [s, setS] = useState(null);
  const [channel, setChannel] = useState("");
  const [busy, setBusy] = useState(false);
  const [pickFolder, setPickFolder] = useState(false);
  const [folderPath, setFolderPath] = useState("");

  const load = useCallback(async () => {
    try {
      setS(await api.style(styleId));
    } catch (e) {
      toast(e.message, "bad");
    }
  }, [styleId]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!s?.running) return;
    const t = setInterval(() => { load(); onChange(); }, 2000);
    return () => clearInterval(t);
  }, [s?.running, load, onChange]);

  const act = async (fn, ok) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r && r.id === styleId) setS(r);
      else await load();
      if (ok) toast(ok);
      onChange();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  if (!s) return <div className="skeleton hero-skeleton" />;
  const p = s.profile;
  const kinds = !LONGFORM ? ["shorts"] : (s.format || "beide") === "beide" ? ["shorts", "long"] : [s.format];
  const KIND = { shorts: "Shorts", long: "Long-Form" };
  const hasAspects = Object.keys(s.aspekte || {}).length > 0;
  const sub = s.subtitles || {};

  return (
    <div className="style-detail">
      <div className="row-between">
        <div className="style-title">
          <h2>{s.name}</h2>
          {s.running ? <Badge tone="busy" pulse>Analyse läuft</Badge> : s.status === "fertig" ? <Badge tone="ok">Analysiert</Badge> : s.status === "fehler" ? <Badge tone="bad">Fehler</Badge> : <Badge>Neu</Badge>}
          {Object.entries(defaults).filter(([k, id]) => id === styleId && kinds.includes(k)).map(([k]) => <Badge key={k} tone="warn">Standard {KIND[k]}</Badge>)}
        </div>
        <div className="job-actions">
          {(p || hasAspects || s.schnitt_manuell) && kinds.map((k) => defaults[k] === styleId ? (
            <button key={k} className="btn ghost" onClick={() => act(() => api.defaultStyle("keiner", k), `Kein Standard für ${KIND[k]} mehr`)}><X size={15} />Standard {KIND[k]} entfernen</button>
          ) : (
            <button key={k} className="btn ghost" onClick={() => act(() => api.defaultStyle(styleId, k), `Standard für ${KIND[k]}`)}><Star size={15} />Standard für {KIND[k]}</button>
          ))}
          <button className="icon-btn danger" title="Stil löschen" onClick={async () => {
            if (!(await ask({ title: `Stil „${s.name}“ löschen?`, ok: "Löschen", danger: true }))) return;
            await api.deleteStyle(styleId); toast("Stil gelöscht"); onDeleted();
          }}><Trash2 size={15} /></button>
        </div>
      </div>

      <StyleBuilder s={s} onSave={(patch) => act(() => api.updateStyle(styleId, patch))} />

      <section className="card form-section">
        <div className="form-section-head"><span className="step-num"><Users size={14} /></span><h2>Vorbild-Kanäle <span className="muted">(optional)</span></h2>
          <span className="muted small push">Kanäle, deren Erfolg du nachahmen willst – ähnliches Thema, gleiche Zielgruppe.</span></div>
        <div className="channel-grid">
          {s.channels.map((c) => (
            <div key={c.id} className="channel-card">
              {c.thumbnail ? <img src={c.thumbnail} alt="" /> : <span className="channel-ph"><Tv size={18} /></span>}
              <div className="channel-text">
                <strong className="ellipsis">{c.title}</strong>
                <span className="muted small">{fmt(c.subscribers)} Abos · {c.video_count_fetched} Videos gelesen</span>
              </div>
              <button className="icon-btn sm" title="Entfernen" onClick={() => act(() => api.removeStyleChannel(styleId, c.id))}><X size={14} /></button>
            </div>
          ))}
        </div>
        <div className="inline-form">
          <input placeholder={hasKey ? "@kanalname oder Kanal-Link" : "Erst API-Schlüssel hinterlegen"} disabled={!hasKey} value={channel}
            onChange={(e) => setChannel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && channel && act(async () => { const r = await api.addStyleChannel(styleId, channel); setChannel(""); return r; }, "Kanal hinzugefügt")} />
          <button className="btn" disabled={!channel || busy || !hasKey} onClick={() => act(async () => { const r = await api.addStyleChannel(styleId, channel); setChannel(""); return r; }, "Kanal hinzugefügt")}>
            {busy ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}Hinzufügen
          </button>
        </div>
      </section>

      <section className="card form-section">
        <div className="form-section-head"><span className="step-num"><FolderOpen size={14} /></span><h2>Videos aus Ordner <span className="muted">(optional)</span></h2></div>
        <p className="muted small">Eigene oder Referenz-Shorts als Dateien. Daraus lernt Cadence Hooks, Schnitttempo und den Untertitel-Stil (Die KI schaut sich Standbilder an).</p>
        {s.folder ? (
          <div className="chosen"><FolderOpen size={18} /><strong className="ellipsis">{s.folder.path}</strong><span className="chip-soft">{s.folder.count} Videos</span>
            <button className="icon-btn sm push" onClick={() => act(() => api.setStyleFolder(styleId, null))}><X size={14} /></button></div>
        ) : pickFolder ? (
          <>
            <FileBrowser selected={null} onSelect={() => {}} onFolder={setFolderPath} />
            <div className="inline-form">
              <input placeholder="Ordnerpfad" value={folderPath} onChange={(e) => setFolderPath(e.target.value)} />
              <button className="btn" disabled={!folderPath} onClick={() => act(() => api.setStyleFolder(styleId, folderPath), "Ordner übernommen")}><Check size={15} />Übernehmen</button>
            </div>
          </>
        ) : (
          <button className="btn sm" onClick={() => setPickFolder(true)}><FolderOpen size={15} />Ordner wählen</button>
        )}
      </section>

      <div className="analyze-bar">
        <span className="muted small">{s.running ? s.stage : p ? `Zuletzt analysiert: ${new Date(s.analyzed).toLocaleString("de-DE")}` : hasAspects ? "Der Baukasten wirkt schon. Mit der Analyse leitet Claude daraus konkrete Regeln ab." : "Füge Referenzen, Kanäle oder einen Ordner hinzu und starte die Analyse."}</span>
        <button className="btn primary" disabled={s.running || (!s.channels.length && !s.folder && !hasAspects)} onClick={() => act(() => api.analyzeStyle(styleId), "Analyse gestartet")}>
          {s.running ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}{p ? "Neu analysieren" : "Stil analysieren"}
        </button>
      </div>
      {s.error && <div className="banner error">{s.error}</div>}

      {p && (
        <div className="profile">
          <section className="card profile-summary">
            <div className="eyebrow"><Sparkles size={13} />Was diese Inhalte erfolgreich macht</div>
            <p>{p.zusammenfassung}</p>
            <div className="profile-facts">
              <div><span className="muted small">Shorts-Länge</span><strong>{p.shorts_laenge?.min}–{p.shorts_laenge?.max} s</strong></div>
              {LONGFORM && <div><span className="muted small">Langvideos</span><strong>{p.long_laenge?.min}–{p.long_laenge?.max} min</strong></div>}
              <div className="wide"><span className="muted small">Veröffentlichen</span><strong className="small">{p.veroeffentlichung}</strong></div>
            </div>
          </section>
          {p.aspekt_regeln && Object.values(p.aspekt_regeln).some((r) => r?.length) && (
            <div className="profile-grid">
              {Object.entries(p.aspekt_regeln).filter(([, r]) => r?.length).map(([k, r]) => (
                <section key={k} className="card"><h3 className="profile-h">{ASPECT_LABELS[k] || k}</h3><ul className="rules">{r.map((x) => <li key={x}>{x}</li>)}</ul></section>
              ))}
            </div>
          )}
          <div className="profile-grid">
            <section className="card"><h3 className="profile-h">Titelregeln</h3><ul className="rules">{p.titel_regeln.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Hook-Regeln</h3><ul className="rules">{p.hook_regeln.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Beispieltitel</h3><ul className="examples">{p.beispiel_titel.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Beispiel-Hooks</h3><ul className="examples">{p.beispiel_hooks.map((r) => <li key={r}>„{r}“</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Themen, die laufen</h3><div className="tags">{p.themen.map((t) => <span key={t} className="chip-soft">{t}</span>)}</div>
              {LONGFORM && <><h3 className="profile-h" style={{ marginTop: 16 }}>Aufbau von Langvideos</h3><p className="muted small">{p.long_struktur}</p></>}</section>
            <section className="card">
              <h3 className="profile-h">Untertitel-Stil</h3>
              <div className="sub-preview" data-pos={sub.position}>
                <span style={{ textTransform: sub.uppercase ? "uppercase" : "none", fontFamily: `"${sub.font || "Arial Black"}", sans-serif` }}>Das ist <em style={{ color: sub.highlight }}>dein</em> <em style={{ color: sub.emphasis_color || "#FF3B5C" }}>STIL</em></span>
              </div>
              <div className="form-grid compact">
                <label className="field"><span>Position</span>
                  <select value={sub.position} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { position: e.target.value } }))}>
                    <option value="oben">Oben</option><option value="mitte">Mitte</option><option value="unten">Unten</option>
                  </select></label>
                <label className="field"><span>Farbe aktives Wort</span>
                  <input type="color" value={sub.highlight || "#FFE500"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { highlight: e.target.value } }))} /></label>
                <label className="field"><span>Wörter je Einblendung</span>
                  <select value={sub.words} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { words: Number(e.target.value) } }))}>
                    {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select></label>
                <label className="field"><span>Animation</span>
                  <select value={sub.animation || "bunt"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { animation: e.target.value } }))}>
                    <option value="bunt">Bunt</option><option value="clean">Clean</option><option value="jump">Jump</option><option value="pop">Pop</option><option value="bounce">Bounce</option><option value="typewriter">Typewriter</option><option value="karaoke">Karaoke</option><option value="minimal">Minimal</option>
                  </select></label>
                <label className="field"><span>Schrift</span>
                  <select value={sub.font || "Montserrat Black"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { font: e.target.value } }))}>
                    {["Montserrat Black", "Montserrat ExtraBold", "Anton", "Inter Black", "Arial Black", "Impact", "Segoe UI Black", "Bahnschrift", "Verdana"].map((f) => <option key={f} value={f}>{f}</option>)}
                  </select></label>
                <label className="field"><span>Farbe Schlüsselwörter</span>
                  <input type="color" value={sub.emphasis_color || "#FF3B5C"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { emphasis_color: e.target.value } }))} /></label>
                <label className="field"><span>Größe</span>
                  <select value={sub.size} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { size: e.target.value } }))}>
                    <option value="klein">Klein</option><option value="mittel">Mittel</option><option value="gross">Groß</option>
                  </select></label>
              </div>
              <label className="switch-row"><input type="checkbox" className="switch" checked={!!sub.uppercase} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { uppercase: e.target.checked } }))} /><span>GROSSBUCHSTABEN</span></label>
            </section>
          </div>
          {s.channels.some((c) => c.top_videos?.length) && (
            <section className="card">
              <h3 className="profile-h">Erfolgreichste Videos der Vorbilder</h3>
              <div className="top-videos">
                {s.channels.flatMap((c) => c.top_videos.slice(0, 5).map((v) => ({ ...v, ch: c.title }))).sort((a, b) => b.views - a.views).slice(0, 12).map((v) => (
                  <a key={v.id} className="top-video" href={`https://youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer">
                    <img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" />
                    <span className="top-video-text"><span className="ellipsis2">{v.title}</span><span className="muted small">{fmt(v.views)} Aufrufe · {v.duration <= 180 ? `${v.duration}s` : `${Math.round(v.duration / 60)} min`} · {v.ch}</span></span>
                  </a>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {s.log?.length > 0 && s.running && <pre className="log">{s.log.join("\n")}</pre>}
    </div>
  );
}

// ---------------------------------------------------------------- Stil-Baukasten

const ASPECT_LABELS = {
  hook: "Hook", schnitt: "Schnitt/Tempo", untertitel: "Untertitel", motion: "Motion Graphics", gestaltung: "Gestaltung/Farben",
  titel: "Titel/Thumbnail", story: "Story/Aufbau", ton: "Ton/Musik", ende: "Ende/CTA",
};
const ASPECT_HINT = {
  hook: "Erste 1–3 Sekunden, Hook-Text",
  schnitt: "Tempo, Jump-Cuts, Zooms – wird beim Rendern umgesetzt",
  untertitel: "Position, Farben, Wörter, Animation – wird beim Rendern übernommen",
  motion: "Einblendungen, Grafiken, Effekte (noch nicht automatisiert – nur Vorgabe für die KI)",
  gestaltung: "Layout, Farben, Look (noch nicht automatisiert)",
  titel: "Titelformeln, Thumbnails",
  story: "Aufbau, Spannungsbogen, Kapitel",
  ton: "Musik, Soundeffekte (noch nicht automatisiert)",
  ende: "Schluss, Loop, Call-to-Action",
};

function StyleBuilder({ s, onSave }) {
  const [refs, setRefs] = useState([]);
  const [picker, setPicker] = useState(null); // { aspect, rect }
  const [notes, setNotes] = useState({});
  const aspekte = s.aspekte || {};

  useEffect(() => {
    api.references().then((d) => setRefs(d.references.filter((r) => LONGFORM || r.format !== "long" || Object.values(aspekte).some((a) => a.refs?.includes(r.id))))).catch(() => {});
  }, []);
  useEffect(() => {
    setNotes(Object.fromEntries(Object.entries(aspekte).map(([k, v]) => [k, v.notiz || ""])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);

  const byId = Object.fromEntries(refs.map((r) => [r.id, r]));
  const setAspect = (k, val) => {
    const next = { ...aspekte, [k]: { refs: [], notiz: "", ...aspekte[k], ...val } };
    onSave({ aspekte: next });
  };

  return (
    <section className="card form-section builder">
      <div className="form-section-head">
        <span className="step-num"><Blocks size={14} /></span><h2>Stil-Baukasten</h2>
        {LONGFORM && <div className="segmented push">
          {["shorts", "long", "beide"].map((f) => (
            <button key={f} className={(s.format || "beide") === f ? "active" : ""} onClick={() => onSave({ format: f })}>{{ shorts: "Shorts", long: "Long-Form", beide: "Beides" }[f]}</button>
          ))}
        </div>}
      </div>
      <p className="muted small">Pro Aspekt Referenz-Ordner aus dem <a className="link inline" href="#/referenzen">Referenz-Board</a> wählen und optional eine eigene Vorgabe schreiben. Leere Aspekte bleiben dem Playbook überlassen.</p>
      <div className="builder-rows">
        {Object.entries(ASPECT_LABELS).map(([k, label]) => {
          const a = aspekte[k] || { refs: [], notiz: "" };
          return (
            <div key={k} className={`builder-row ${a.refs.length || a.notiz ? "filled" : ""}`}>
              <div className="builder-label">
                <strong>{label}</strong>
                <span className="muted small">{ASPECT_HINT[k]}</span>
              </div>
              <div className="builder-content">
                <div className="builder-refs">
                  {a.refs.map((id) => {
                    const r = byId[id];
                    const thumb = r && refThumb(r);
                    return (
                      <span key={id} className="ref-pill" title={r?.bausteine?.[k] || r?.gut || ""}>
                        {thumb ? <img src={thumb} alt="" /> : <FileText size={13} />}
                        <span className="ellipsis">{r ? r.titel : `${id} (fehlt)`}</span>
                        <button onClick={() => setAspect(k, { refs: a.refs.filter((x) => x !== id) })} title="Entfernen"><X size={12} /></button>
                      </span>
                    );
                  })}
                  <button className="btn ghost sm" onClick={(e) => setPicker({ aspect: k, rect: e.currentTarget.getBoundingClientRect() })}><Plus size={14} />Ordner</button>
                </div>
                <input className="builder-note" placeholder="Eigene Vorgabe (optional), z. B. „immer provokante These, max. 6 Wörter“"
                  value={notes[k] ?? ""} onChange={(e) => setNotes({ ...notes, [k]: e.target.value })}
                  onBlur={(e) => e.target.value !== (a.notiz || "") && setAspect(k, { notiz: e.target.value })} />
                {k === "schnitt" && <CutControls s={s} onSave={onSave} />}
              </div>
            </div>
          );
        })}
      </div>
      {picker && (
        <RefPicker refs={refs} aspect={picker.aspect} rect={picker.rect} chosen={(aspekte[picker.aspect] || {}).refs || []}
          format={s.format || "beide"}
          onPick={(id) => { const a = aspekte[picker.aspect] || { refs: [] }; setAspect(picker.aspect, { refs: [...(a.refs || []), id] }); setPicker(null); }}
          onClose={() => setPicker(null)} />
      )}
    </section>
  );
}

function RefPicker({ refs, aspect, rect, chosen, format, onPick, onClose }) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const needle = q.trim().toLowerCase();
  const fits = (r) => format === "beide" || r.format === format || r.format === "beide";
  const list = refs
    .filter((r) => !chosen.includes(r.id))
    .filter((r) => !needle || `${r.titel} ${r.creator} ${(r.tags || []).join(" ")}`.toLowerCase().includes(needle))
    .sort((a, b) => (b.aspekte?.includes(aspect) - a.aspekte?.includes(aspect)) || (fits(b) - fits(a)));
  const top = Math.min(rect.bottom + 6, window.innerHeight - 380);
  const left = Math.min(rect.left, window.innerWidth - 340);
  return createPortal(
    <>
      <div className="picker-backdrop" onClick={onClose} />
      <div className="popover ref-picker" style={{ top, left }}>
        <div className="search-box"><Search size={14} /><input autoFocus placeholder="Ordner suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="ref-picker-list">
          {list.length === 0 && <div className="empty-small">Keine passende Referenz. Leg sie im <a className="link inline" href="#/referenzen">Referenz-Board</a> an.</div>}
          {list.map((r) => {
            const thumb = refThumb(r);
            return (
              <button key={r.id} className="ref-picker-item" onClick={() => onPick(r.id)}>
                {thumb ? <img src={thumb} alt="" /> : <span className="ph"><FileText size={14} /></span>}
                <span className="ref-picker-text">
                  <span className="ellipsis">{r.titel}</span>
                  <span className="muted small ellipsis">{FORMAT_LABEL[r.format]} · {r.links?.length || 0} Videos{r.aspekte?.includes(aspect) ? ` · passt: ${ASPECT_LABELS[aspect]}` : ""}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </>,
    document.body,
  );
}

// ---------------------------------------------------------------- Schnitt/Tempo (Renderer)

const CUT_DEFAULT = { jumpcuts: "normal", zoom_alle: 0, zoom_staerke: 8 };

function CutControls({ s, onSave }) {
  const cut = { ...CUT_DEFAULT, ...(s.schnitt || {}) };
  const [strength, setStrength] = useState(cut.zoom_staerke);
  useEffect(() => setStrength(cut.zoom_staerke), [cut.zoom_staerke]);
  const set = (patch) => onSave({ schnitt: { ...cut, ...patch } });
  return (
    <div className="cut-controls">
      <div className="cut-row">
        <span className="cut-label">Jump-Cuts</span>
        <div className="segmented">
          {[["aus", "Aus"], ["sanft", "Sanft"], ["normal", "Normal"], ["stark", "Stark"]].map(([v, l]) => (
            <button key={v} className={cut.jumpcuts === v ? "active" : ""} onClick={() => set({ jumpcuts: v })}>{l}</button>
          ))}
        </div>
        <span className="muted small">{{ aus: "keine Pausen entfernen", sanft: "nur lange Pausen (ab ~0,9 s)", normal: "Pausen ab ~0,6 s", stark: "auch kurze Pausen (ab ~0,35 s) – schnelles Tempo" }[cut.jumpcuts]}</span>
      </div>
      <div className="cut-row">
        <span className="cut-label">Punch-in-Zooms</span>
        <div className="segmented">
          {[[0, "Aus"], [2, "2 s"], [3, "3 s"], [4, "4 s"], [6, "6 s"]].map(([v, l]) => (
            <button key={v} className={Number(cut.zoom_alle) === v ? "active" : ""} onClick={() => set({ zoom_alle: v })}>{l}</button>
          ))}
        </div>
        {Number(cut.zoom_alle) > 0 && (
          <label className="cut-strength">
            <input type="range" min={3} max={20} value={strength} onChange={(e) => setStrength(Number(e.target.value))} onMouseUp={() => set({ zoom_staerke: strength })} onKeyUp={() => set({ zoom_staerke: strength })} />
            <span className="range-value">{strength} %</span>
          </label>
        )}
      </div>
      <span className="muted small">
        Geschnitten wird nur in echter Stille – nie mitten im Wort. Zooms wechseln an jedem Jump-Cut und spätestens nach der gewählten Zeit; der Ton läuft durch.
        {s.schnitt_manuell ? " Von Hand gesetzt – die Analyse überschreibt das nicht." : s.schnitt ? " Von der Analyse vorgeschlagen." : ""}
      </span>
    </div>
  );
}
