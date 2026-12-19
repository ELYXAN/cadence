import { useCallback, useEffect, useState } from "react";
import { Check, FolderOpen, KeyRound, Loader2, Palette, Plus, Sparkles, Star, Trash2, Tv, Users, Wand2, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";
import { Badge } from "./Status.jsx";

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mio.` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? 0));

export default function Styles() {
  const [data, setData] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [newName, setNewName] = useState("");
  const [apiKey, setApiKey] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api.styles();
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
        <h1>Stil-Lernen</h1>
        <p className="muted">
          Lass Cadence von erfolgreichen Kanälen lernen: Titelformeln, Hooks, ideale Längen und Posting-Zeiten.
          Optional zusätzlich aus eigenen oder Referenz-Videos – dann wird auch der Untertitel-Stil übernommen.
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
                  {s.running ? "Analyse läuft …" : s.profile ? `${s.channels.length} Kanäle${s.folder ? " + Ordner" : ""}` : "noch nicht analysiert"}
                </span>
              </span>
              {data.default === s.id && <Star size={14} className="star" fill="currentColor" />}
            </button>
          ))}
          <div className="inline-form">
            <input placeholder="Neuer Stil, z. B. Gaming-Shorts" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
            <button className="icon-btn" onClick={create} title="Stil anlegen"><Plus size={16} /></button>
          </div>
        </aside>

        {activeId ? (
          <StyleDetail key={activeId} styleId={activeId} isDefault={data.default === activeId} hasKey={data.has_api_key} onChange={load} onDeleted={() => { setActiveId(null); load(); }} />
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

function StyleDetail({ styleId, isDefault, hasKey, onChange, onDeleted }) {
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
  const sub = s.subtitles || {};

  return (
    <div className="style-detail">
      <div className="row-between">
        <div className="style-title">
          <h2>{s.name}</h2>
          {s.running ? <Badge tone="busy" pulse>Analyse läuft</Badge> : s.status === "fertig" ? <Badge tone="ok">Analysiert</Badge> : s.status === "fehler" ? <Badge tone="bad">Fehler</Badge> : <Badge>Neu</Badge>}
          {isDefault && <Badge tone="warn">Standard</Badge>}
        </div>
        <div className="job-actions">
          {p && !isDefault && <button className="btn ghost" onClick={() => act(() => api.defaultStyle(styleId), "Als Standard gesetzt")}><Star size={15} />Als Standard</button>}
          {isDefault && <button className="btn ghost" onClick={() => act(() => api.defaultStyle("keiner"), "Kein Standardstil mehr")}><X size={15} />Standard entfernen</button>}
          <button className="icon-btn danger" title="Stil löschen" onClick={async () => {
            if (!window.confirm(`Stil „${s.name}“ löschen?`)) return;
            await api.deleteStyle(styleId); toast("Stil gelöscht"); onDeleted();
          }}><Trash2 size={15} /></button>
        </div>
      </div>

      <section className="card form-section">
        <div className="form-section-head"><span className="step-num"><Users size={14} /></span><h2>Vorbild-Kanäle</h2>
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
        <p className="muted small">Eigene oder Referenz-Shorts als Dateien. Daraus lernt Cadence Hooks, Schnitttempo und den Untertitel-Stil (Claude schaut sich Standbilder an).</p>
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
        <span className="muted small">{s.running ? s.stage : p ? `Zuletzt analysiert: ${new Date(s.analyzed).toLocaleString("de-DE")}` : "Füge Quellen hinzu und starte die Analyse."}</span>
        <button className="btn primary" disabled={s.running || (!s.channels.length && !s.folder)} onClick={() => act(() => api.analyzeStyle(styleId), "Analyse gestartet")}>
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
              <div><span className="muted small">Shorts-Länge</span><strong>{p.shorts_laenge.min}–{p.shorts_laenge.max} s</strong></div>
              <div><span className="muted small">Langvideos</span><strong>{p.long_laenge.min}–{p.long_laenge.max} min</strong></div>
              <div className="wide"><span className="muted small">Veröffentlichen</span><strong className="small">{p.veroeffentlichung}</strong></div>
            </div>
          </section>
          <div className="profile-grid">
            <section className="card"><h3 className="profile-h">Titelregeln</h3><ul className="rules">{p.titel_regeln.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Hook-Regeln</h3><ul className="rules">{p.hook_regeln.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Beispieltitel</h3><ul className="examples">{p.beispiel_titel.map((r) => <li key={r}>{r}</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Beispiel-Hooks</h3><ul className="examples">{p.beispiel_hooks.map((r) => <li key={r}>„{r}“</li>)}</ul></section>
            <section className="card"><h3 className="profile-h">Themen, die laufen</h3><div className="tags">{p.themen.map((t) => <span key={t} className="chip-soft">{t}</span>)}</div>
              <h3 className="profile-h" style={{ marginTop: 16 }}>Aufbau von Langvideos</h3><p className="muted small">{p.long_struktur}</p></section>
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
                  <select value={sub.animation || "jump"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { animation: e.target.value } }))}>
                    <option value="jump">Jump</option><option value="pop">Pop</option><option value="bounce">Bounce</option><option value="typewriter">Typewriter</option><option value="karaoke">Karaoke</option><option value="minimal">Minimal</option>
                  </select></label>
                <label className="field"><span>Schrift</span>
                  <select value={sub.font || "Arial Black"} onChange={(e) => act(() => api.updateStyle(styleId, { subtitles: { font: e.target.value } }))}>
                    {["Arial Black", "Impact", "Segoe UI Black", "Bahnschrift", "Verdana"].map((f) => <option key={f} value={f}>{f}</option>)}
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
