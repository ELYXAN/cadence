import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Clapperboard, Cloud, Cpu, Headphones, Lightbulb, Loader2, Mic, Play, Plus, ShieldCheck, Sparkles, Square, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import FileBrowser from "./FileBrowser.jsx";
import { Badge, Progress } from "./Status.jsx";

export const PROJECT_STATUS = {
  wartet: { label: "Wartet", tone: "muted" },
  "skript wird geschrieben": { label: "Skript entsteht", tone: "busy" },
  skript: { label: "Skript bereit", tone: "info" },
  stimme: { label: "KI-Stimme spricht", tone: "busy" },
  transkribiert: { label: "Transkribiert", tone: "busy" },
  schneidet: { label: "Schneidet", tone: "busy" },
  rendert: { label: "Rendert", tone: "busy" },
  fertig: { label: "Fertig", tone: "ok" },
  fehler: { label: "Fehler", tone: "bad" },
  unterbrochen: { label: "Unterbrochen", tone: "warn" },
};
export const projectRunning = (s) => ["wartet", "skript wird geschrieben", "stimme", "transkribiert", "schneidet", "rendert"].includes(s);

export function ProjectBadge({ status }) {
  const s = PROJECT_STATUS[status] || { label: status, tone: "muted" };
  return <Badge tone={s.tone} pulse={projectRunning(status) && status !== "wartet"}>{s.label}</Badge>;
}

/** Neue Long-Form-Idee → Projekt anlegen (unter „Neu erstellen“). */
export function LongFormIdea() {
  const [styles, setStyles] = useState({ styles: [] });
  const [idea, setIdea] = useState("");
  const [minutes, setMinutes] = useState(8);
  const [styleId, setStyleId] = useState("standard");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.styles().then(setStyles).catch(() => {}); }, []);

  const create = async () => {
    setBusy(true);
    try {
      const p = await api.createProject({ idea, target_minutes: Number(minutes), style_id: styleId });
      go(`/projekt/${p.id}`);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card idea-card">
      <div className="form-section-head"><span className="step-num"><Lightbulb size={14} /></span><h2>Worum geht es?</h2></div>
      <textarea rows={3} placeholder="z. B. „Diese PS3-Platins musst du vor der Server-Abschaltung noch holen“" value={idea} onChange={(e) => setIdea(e.target.value)} />
      <div className="idea-row">
        <label className="field"><span>Ziellänge</span>
          <div className="range"><input type="range" min="2" max="30" value={minutes} onChange={(e) => setMinutes(e.target.value)} /><strong className="range-value">{minutes}′</strong></div>
        </label>
        <label className="field"><span>Stil</span>
          <select value={styleId} onChange={(e) => setStyleId(e.target.value)}>
            <option value="standard">Standard{styles.defaults?.long ? ` (${styles.styles.find((s) => s.id === styles.defaults.long)?.name || ""})` : " (keiner)"}</option>
            {styles.styles.filter((s) => (s.profile || Object.keys(s.aspekte || {}).length || s.schnitt_manuell) && s.format !== "shorts").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="keiner">Kein Stilprofil</option>
          </select>
        </label>
        <button className="btn primary lg" disabled={idea.trim().length < 10 || busy} onClick={create}>
          {busy ? <Loader2 size={17} className="spin" /> : <Sparkles size={17} />}Skript schreiben lassen
        </button>
      </div>
    </section>
  );
}

/** Alle Long-Form-Projekte (Tab unter „Videos“). */
export function ProjectList({ query = "" }) {
  const [list, setList] = useState(null);
  const load = useCallback(() => api.projects().then(setList).catch((e) => toast(e.message, "bad")), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);
  const q = query.trim().toLowerCase();
  const shown = (list || []).filter((p) => !q || `${p.title} ${p.idea}`.toLowerCase().includes(q));

  if (list === null) return <div className="skeleton hero-skeleton" />;
  if (list.length === 0) return (
    <div className="empty"><Clapperboard size={26} /><div>Noch keine Long-Form-Projekte.</div>
      <button className="btn primary" onClick={() => go("/neu?art=long")}><Plus size={16} />Erstes Long-Form-Video</button></div>
  );
  return (
    <div className="project-list">
      {shown.length === 0 && <div className="empty-small">Nichts gefunden.</div>}
      {shown.map((p) => (
        <a key={p.id} className="project-row card" href={`#/projekt/${p.id}`}>
          <span className="project-thumb">
            {p.output ? <img src={`/api/projects/${p.id}/files/thumbnail.jpg?v=${p.output.rendered_at}`} alt="" /> : <Clapperboard size={20} />}
          </span>
          <span className="project-text">
            <strong className="ellipsis">{p.title}</strong>
            <span className="muted small ellipsis">{p.idea}</span>
            {projectRunning(p.status) && <Progress value={p.progress} slim />}
          </span>
          <span className="project-meta">
            <ProjectBadge status={p.status} />
            <span className="muted small">{p.output ? `${Math.round(p.output.duration / 60)} min` : `Ziel ${p.target_minutes} min`} · {p.material?.mode === "stimme" ? "KI-Stimme" : "Aufnahme"}</span>
          </span>
        </a>
      ))}
    </div>
  );
}

export function voiceOptions(data) {
  // Gruppierte Auswahl für Projekte: Chatterbox lokal / ElevenLabs
  const local = (data?.voices || []).filter((v) => (v.provider || "chatterbox") === "chatterbox");
  const elOwn = (data?.voices || []).filter((v) => v.provider === "elevenlabs");
  const elAcc = data?.elevenlabs_voices || [];
  return { local, elOwn, elAcc };
}

function PreviewButton({ voice, text }) {
  const [state, setState] = useState("idle");
  const audio = useRef(null);
  const play = async () => {
    setState("loading");
    try {
      const url = await api.previewVoice(voice, text);
      if (audio.current) audio.current.pause();
      audio.current = new Audio(url);
      audio.current.onended = () => setState("idle");
      await audio.current.play();
      setState("playing");
    } catch (e) {
      toast(e.message, "bad");
      setState("idle");
    }
  };
  return (
    <button className="btn sm" onClick={state === "playing" ? () => { audio.current?.pause(); setState("idle"); } : play} disabled={state === "loading"}>
      {state === "loading" ? <Loader2 size={14} className="spin" /> : state === "playing" ? <Square size={13} /> : <Play size={14} />}
      {state === "playing" ? "Stopp" : "Anhören"}
    </button>
  );
}

function ProviderBadge({ provider }) {
  return provider === "elevenlabs" ? <Badge tone="info">ElevenLabs</Badge> : <Badge>Chatterbox · lokal</Badge>;
}

/** Eigene Stimmen (Klone) – unter „Einstellungen → Eigene Stimmen“. */
export function Voices() {
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const empty = { name: "Meine Stimme", source: "", start: 0, duration: 30, consent: false, provider: "chatterbox" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState("Hey Leute, willkommen zurück! Heute habe ich etwas richtig Spannendes für euch vorbereitet.");
  const [showAccount, setShowAccount] = useState(false);
  const load = useCallback(() => api.voices().then(setData).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  const el = data?.elevenlabs || {};
  const elReady = el.configured && !el.error;

  const create = async () => {
    setBusy(true);
    try {
      await api.createVoice({ ...form, start: Number(form.start), duration: Number(form.duration) });
      toast(form.provider === "elevenlabs" ? "Stimme bei ElevenLabs geklont" : "Stimme angelegt");
      setAdding(false);
      setForm(empty);
      load();
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const { local, elOwn, elAcc } = voiceOptions(data);

  return (
    <section className="section">
      <div className="section-head">
        <h2>Eigene Stimmen</h2>
        {!adding && <button className="btn sm" onClick={() => setAdding(true)}><Plus size={14} />Stimme klonen</button>}
      </div>
      {data && !data.available && <div className="banner error">Die lokale Sprachausgabe ist nicht installiert (.venv-tts fehlt). Siehe README → KI-Stimme.</div>}

      {adding && (
        <div className="card form-section">
          <div className="segmented wide">
            <button className={form.provider === "chatterbox" ? "active" : ""} onClick={() => setForm({ ...form, provider: "chatterbox", duration: Math.min(form.duration, 30) })}><Cpu size={15} />Lokal (Chatterbox, kostenlos)</button>
            <button className={form.provider === "elevenlabs" ? "active" : ""} disabled={!elReady} title={elReady ? "" : "Erst unter Einstellungen → KI-Stimme mit ElevenLabs verbinden"}
              onClick={() => setForm({ ...form, provider: "elevenlabs", duration: Math.max(form.duration, 60) })}><Cloud size={15} />ElevenLabs</button>
          </div>
          {!elReady && <p className="muted small">ElevenLabs ist noch nicht verbunden – <a className="link inline" href="#/einstellungen?bereich=ki-stimme">unter Einstellungen → KI-Stimme den API-Schlüssel eintragen</a>.</p>}
          {form.provider === "elevenlabs" && el.can_clone === false && <div className="hint warn-hint">Dein ElevenLabs-Abo ({el.tier}) enthält keinen Stimmklon. Mindestens das Starter-Abo ist nötig.</div>}
          <p className="muted small">
            Wähle eine Aufnahme, in der du <strong>allein und ohne Musik</strong> sprichst – ruhig und natürlich, so wie in deinen Videos.
            {form.provider === "elevenlabs" ? " Für ElevenLabs sind 1–2 Minuten ideal." : " Für Chatterbox reichen 15–30 Sekunden."}
          </p>
          <FileBrowser selected={form.source} audio onSelect={(path) => setForm({ ...form, source: path })} />
          <div className="form-grid">
            <label className="field"><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>Start (Sekunde)</span><input type="number" min="0" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></label>
            <label className="field"><span>Länge (Sekunden)</span><input type="number" min="6" max={form.provider === "elevenlabs" ? 180 : 40} value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} /></label>
          </div>
          <label className="switch-row consent">
            <input type="checkbox" className="switch" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
            <span><strong><ShieldCheck size={14} className="inline-ico" /> Das ist meine eigene Stimme</strong><span className="muted small block">oder die Person hat ausdrücklich eingewilligt, dass ihre Stimme geklont wird.</span></span>
          </label>
          <div className="actions-end">
            <button className="btn ghost" onClick={() => setAdding(false)}>Abbrechen</button>
            <button className="btn primary" disabled={!form.source || !form.consent || busy || (form.provider === "elevenlabs" && !elReady)} onClick={create}>
              {busy ? <Loader2 size={16} className="spin" /> : <Mic size={16} />}Stimme anlegen
            </button>
          </div>
        </div>
      )}

      <div className="card compare-card">
        <div className="form-section-head"><span className="step-num"><Headphones size={14} /></span><h2>Stimmen vergleichen</h2>
          <span className="muted small push">Gleicher Satz, verschiedene Stimmen – einfach nacheinander anhören.</span></div>
        <input value={sample} onChange={(e) => setSample(e.target.value)} />
        <div className="compare-row">
          <span className="compare-item"><span className="ellipsis">Neutrale Chatterbox-Stimme</span><ProviderBadge provider="chatterbox" /><PreviewButton voice="" text={sample} /></span>
          {[...local, ...elOwn].map((v) => (
            <span key={v.id} className="compare-item"><span className="ellipsis">{v.name}</span><ProviderBadge provider={v.provider || "chatterbox"} /><PreviewButton voice={v.id} text={sample} /></span>
          ))}
        </div>
        <p className="muted small">Hörproben mit ElevenLabs verbrauchen Zeichen deines Kontingents (ca. {sample.length} pro Probe). Die erste lokale Probe dauert ~20 s (Modell lädt).</p>
      </div>

      <div className="voice-grid">
        {data?.voices.map((v) => (
          <div key={v.id} className="voice-card card">
            <span className="voice-icon"><AudioLines size={18} /></span>
            <div className="voice-text">
              <div className="row-between"><strong className="ellipsis">{v.name}</strong><ProviderBadge provider={v.provider || "chatterbox"} /></div>
              <span className="muted small">Sprachprobe: {Math.round(v.duration)} s · angelegt {new Date(v.created).toLocaleDateString("de-DE")}</span>
              <audio controls preload="none" src={`/api/voices/${v.id}/sample`} />
            </div>
            <button className="icon-btn sm danger" title="Stimme löschen" onClick={async () => {
              const extra = v.provider === "elevenlabs" ? " Der Klon wird auch in deinem ElevenLabs-Konto gelöscht." : "";
              if (!window.confirm(`Stimme „${v.name}“ löschen?${extra}`)) return;
              await api.deleteVoice(v.id); load();
            }}><Trash2 size={14} /></button>
          </div>
        ))}
        {data && data.voices.length === 0 && !adding && <div className="empty-inline"><Mic size={18} /><span>Noch keine eigene Stimme. Ohne Klon spricht eine neutrale KI-Stimme.</span></div>}
      </div>

      {elAcc.length > 0 && (
        <div className="account-voices">
          <button className="link" onClick={() => setShowAccount(!showAccount)}>{showAccount ? "▾" : "▸"} {elAcc.length} Stimmen aus deinem ElevenLabs-Konto</button>
          {showAccount && (
            <div className="compare-row">
              {elAcc.map((v) => (
                <span key={v.voice_id} className="compare-item">
                  <span className="ellipsis">{v.name}</span>
                  <span className="muted small">{v.category}</span>
                  <PreviewButton voice={`el:${v.voice_id}`} text={sample} />
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
