import { useState } from "react";
import GrafikEditor, { GRAFIKEN } from "./GrafikEditor.jsx";
import { BarChart3, Check, Clapperboard, ExternalLink, FolderOpen, MonitorPlay, Loader2, ScanSearch, Search, Trash2, Video, Wand2, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import BrollYouTube from "./BrollYouTube.jsx";
import FileBrowser from "./FileBrowser.jsx";
import { frameUrl } from "./Masks.jsx";

// Szenenplan eines Long-Form-Projekts: was ist wann zu sehen, woher kommt das Material (Backend: cadence/szenen.py).

const TYPES = { kamera: "Kamera", gameplay: "Gameplay", bild: "Standbild" };
const NO_SOURCE = { quelle_url: "", quelle_titel: "", quelle_kanal: "", quelle_start: 0 };
const fname = (p) => (p || "").split(/[\\/]/).pop();
const seconds = (text) => Math.max(2, Math.round((text.split(/\s+/).filter(Boolean).length / 140) * 60)); // wie WORDS_PER_MIN im Backend

/** KI baut die Vorschau: Szenen, Material, Selbstkontrolle, Ton. Gerendert wird erst danach im Studio. */
export function buildPreview(p, act) {
  const open = (p.scenes || []).filter((s) => !s.file).length;
  const chars = [p.script.hook, ...p.script.kapitel.flatMap((c) => c.abschnitte.map((a) => a.text))].join(" ").length;
  return act(() => api.autoProject(p.id), "Die KI baut die Vorschau",
    `Die KI ${p.scenes?.length && !p.scenes_stale ? `sucht für ${open} offene Szenen` : "plant die Szenen, sucht"} passende YouTube-Abschnitte, lädt sie und prüft ihre Auswahl.${!p.material.music && (p.material.auto_music ?? true) ? " Dazu sucht sie kurze Musikstücke auf YouTube." : ""} Selbst gewähltes Material bleibt. Danach siehst du die Vorschau und kannst Feedback geben, gerendert wird noch nichts. Das dauert etwa 10 Minuten.\n\n`
    + (p.material.mode === "stimme" && p.material.voice_id ? `ElevenLabs spricht das Skript, das verbraucht bis zu ${chars.toLocaleString("de-DE")} Zeichen deines Guthabens.\n\n` : "")
    + "Bild und Musik gehören anderen Kanälen: Prüf sie, bevor du das Video veröffentlichst.");
}

export default function Szenen({ p, running, dirty, act, onChange }) {
  const scenes = p.scenes || [];
  const plan = () => act(() => api.planScenes(p.id), "Claude plant die Szenen", scenes.length ? "Szenenplan neu erstellen? Gewähltes Material bleibt nur bei Szenen, deren Text gleich bleibt." : null);
  const auto = () => buildPreview(p, act);
  const patch = async (sid, data, msg) => {
    try {
      await api.updateScene(p.id, sid, data);
      if (msg) toast(msg);
      onChange();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  if (!scenes.length) {
    return (
      <section className="card empty">
        <Clapperboard size={26} />
        <div>Claude legt zu jeder Stelle im Skript fest, was zu sehen ist. Danach wählst du das Material, oder die KI baut gleich die ganze Vorschau.</div>
        <button className="btn primary" disabled={running || dirty} onClick={auto}><Wand2 size={15} />Vorschau bauen lassen</button>
        <button className="btn" disabled={running || dirty} onClick={plan}>{running ? <Loader2 size={15} className="spin" /> : <Clapperboard size={15} />}Szenenplan erstellen</button>
      </section>
    );
  }

  const needs = scenes.filter((s) => s.typ !== "kamera");
  const done = needs.filter((s) => s.file && s.status === "aktiv").length;
  const proposals = scenes.filter((s) => s.status === "vorschlag").length;
  return (
    <section className="card script-card">
      <div className="form-section-head">
        <h2>Szenen</h2>
        <span className="muted small">{done} von {needs.length} mit Material{proposals > 0 && ` · ${proposals} Vorschläge prüfen`}</span>
        <button className="btn primary sm push" disabled={running || dirty} title="Material für alle offenen Szenen suchen, laden und prüfen" onClick={auto}><Wand2 size={14} />{scenes.some((s) => !s.file) ? "KI wählt alles aus" : "Vorschau aktualisieren"}</button>
        <button className="btn sm" disabled={running || !p.material.broll.length} title={p.material.broll.length ? "Die KI sichtet deine Gameplay-Videos" : "Erst rechts unter „Gameplay / B-Roll“ eigene Videos hinzufügen"}
          onClick={() => act(() => api.matchScenes(p.id), "Deine Videos werden gesichtet")}><ScanSearch size={14} />Eigenes Material zuordnen</button>
        <a className="btn sm" href={`#/projekt/${p.id}/studio`}><MonitorPlay size={14} />Im Studio öffnen</a>
        <button className="btn ghost sm" disabled={running || dirty} onClick={plan}><Clapperboard size={14} />Neu planen</button>
      </div>
      {p.scenes_stale && !dirty && <div className="hint warn-hint">Das Skript wurde seit dem Szenenplan geändert. Kleine Änderungen sind unkritisch, sonst „Neu planen“.</div>}
      {!p.graphics_ready && scenes.some((s) => s.grafik) && <div className="hint warn-hint">Grafiken werden noch nicht gerendert: einmalig im Ordner <code>cadence/grafik</code> den Befehl <code>npm ci</code> ausführen.</div>}
      {scenes.map((s, i) => (
        <div key={s.id}>
          {(i === 0 || scenes[i - 1].kapitel !== s.kapitel) && <div className="scene-chapter">{s.kapitel < 0 ? "Hook" : p.script.kapitel[s.kapitel]?.titel || `Kapitel ${s.kapitel + 1}`}</div>}
          <Scene s={s} nr={i + 1} running={running} onPatch={(d, msg) => patch(s.id, d, msg)} />
        </div>
      ))}
    </section>
  );
}

export function Scene({ s, nr, running, onPatch, seconds_ }) {
  const [yt, setYt] = useState(false);
  const [pick, setPick] = useState(false);
  const [grafik, setGrafik] = useState(false);
  const isVideo = s.file && s.typ !== "bild";
  const dur = Math.min(seconds_ ? Math.ceil(seconds_) : seconds(s.text), 300);
  return (
    <div className={`scene ${s.status === "vorschlag" ? "proposal" : ""}`}>
      <div className="scene-thumb">
        {s.file ? <img src={frameUrl(s.file, isVideo ? s.src_start : 0)} alt="" loading="lazy" /> : <Video size={18} />}
        <span>{nr} · {dur} s</span>
      </div>
      <div className="scene-body">
        <p className="scene-text">{s.text}</p>
        {s.hinweis && <div className="hint warn-hint small">KI unsicher: {s.hinweis}</div>}
        <div className="scene-row">
          <select value={s.typ} disabled={running} aria-label="Art der Szene" onChange={(e) => onPatch({ typ: e.target.value, ...(s.file ? { file: null, ...NO_SOURCE } : {}) })}>
            {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className={`btn sm ${s.grafik ? "" : "ghost"}`} disabled={running} title={s.grafik ? "Grafik ansehen und ändern" : "Grafik über dieser Szene einblenden"} onClick={() => setGrafik(true)}>
            <BarChart3 size={13} />{s.grafik ? `${GRAFIKEN[s.grafik.vorlage]}: ${s.grafik.titel}` : "Grafik"}</button>
          <input key={s.beschreibung} defaultValue={s.beschreibung} disabled={running} aria-label="Was ist zu sehen?" title={s.beschreibung}
            onBlur={(e) => e.target.value !== s.beschreibung && onPatch({ beschreibung: e.target.value })} />
        </div>
        {s.typ === "kamera" && s.file && <span className="muted small ellipsis" title={s.file}>Ersatzbild, solange es keine Aufnahme gibt{s.quelle_kanal && ` · ${s.quelle_kanal}`}</span>}
        {s.typ !== "kamera" && (
          <div className="scene-row">
            {s.status === "vorschlag" && <>
              <button className="btn approve sm" disabled={running} onClick={() => onPatch({ status: "aktiv" }, "Übernommen")}><Check size={13} />Übernehmen</button>
              <span className="muted small ellipsis" title={s.grund}>{s.grund}</span>
            </>}
            {s.typ === "gameplay" && <button className="btn sm" disabled={running} onClick={() => setYt(true)}><Search size={13} />YouTube</button>}
            <button className="btn sm" disabled={running} onClick={() => setPick(true)}><FolderOpen size={13} />Datei</button>
            {s.file && <>
              {isVideo && <Num label="Start (s)" value={s.src_start} max={99999} step={0.5} disabled={running} onSave={(v) => onPatch({ src_start: v })} />}
              {isVideo && <Num label="Ton (%)" value={Math.round(s.volume * 100)} max={100} step={5} disabled={running} onSave={(v) => onPatch({ volume: v / 100 })} />}
              <span className="muted small ellipsis grow" title={s.file}>{s.quelle_kanal || fname(s.file)}</span>
              {s.quelle_url && <a className="icon-btn sm" href={`${s.quelle_url}&t=${Math.floor(s.quelle_start)}s`} target="_blank" rel="noreferrer" title="Original auf YouTube"><ExternalLink size={13} /></a>}
              <button className="icon-btn sm" disabled={running} title="Material entfernen" onClick={() => onPatch({ file: null, status: "aktiv", ...NO_SOURCE })}><Trash2 size={13} /></button>
            </>}
          </div>
        )}
      </div>
      {grafik && <GrafikEditor scene={s} onClose={() => setGrafik(false)}
        onSave={(g) => { onPatch({ grafik: g }, g ? "Grafik gespeichert" : "Grafik entfernt"); setGrafik(false); }} />}
      {yt && <BrollYouTube b={{ ...s, szene: s.beschreibung, dur }} onClose={() => setYt(false)}
        onDone={({ dur: _, ...d }) => { onPatch({ ...d, typ: "gameplay", status: "aktiv" }, "Abschnitt geladen und eingesetzt"); setYt(false); }} />}
      {pick && (
        <div className="modal-backdrop" onClick={() => setPick(false)}>
          <div className="modal publish" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><strong>Video oder Bild wählen</strong><div className="muted small">{s.beschreibung}</div></div>
              <button className="icon-btn" onClick={() => setPick(false)} title="Schließen"><X size={16} /></button>
            </div>
            <FileBrowser selected={s.file} images onSelect={(file) => { onPatch({ file, src_start: 0, status: "aktiv", ...NO_SOURCE }, "Material gesetzt"); setPick(false); }} />
          </div>
        </div>
      )}
    </div>
  );
}

function Num({ label, value, onSave, ...rest }) {
  return (
    <label className="scene-num"><span className="muted small">{label}</span>
      <input key={value} type="number" min="0" defaultValue={value} {...rest}
        onBlur={(e) => { const v = Math.min(Math.max(+e.target.value || 0, 0), rest.max); if (v !== value) onSave(v); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </label>
  );
}
