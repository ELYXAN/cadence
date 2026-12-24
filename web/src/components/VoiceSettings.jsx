import { useEffect, useState } from "react";
import { AudioLines, KeyRound, Loader2, Unplug } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import { Badge, Progress } from "./Status.jsx";

function Slider({ label, hint, value, min, max, step, onChange }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="field slider">
      <span>{label} <em className="muted">{Number(v).toFixed(2)}</em></span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(e.target.value)} onMouseUp={() => onChange(Number(v))} onKeyUp={() => onChange(Number(v))} onTouchEnd={() => onChange(Number(v))} />
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}

// Karte „KI-Stimme“ auf der Kontoseite: ElevenLabs-Schlüssel, Guthaben, Modell, Klang-Regler
export default function VoiceSettings({ data, onReload }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState([]);
  const el = data.elevenlabs || {};
  const s = data.settings;
  const connected = el.configured && !el.error;

  useEffect(() => {
    if (connected) api.elevenlabsModels().then(setModels).catch(() => setModels([]));
  }, [connected]);

  const save = async (section, k, v) => {
    try {
      await api.saveSettings({ [section]: { [k]: v } });
      onReload();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const usage = el.character_limit ? el.character_count / el.character_limit : 0;

  return (
    <section className="card account-card">
      <div className="account-head">
        <span className="voice-icon big"><AudioLines size={20} /></span>
        <div>
          <h2>KI-Stimme</h2>
          <div className="muted small">Optional über ElevenLabs (kostenpflichtig). Eigene Aufnahmen brauchen das nicht.</div>
        </div>
      </div>

      <div className="provider-box">
        <div className="row-between">
          <strong>ElevenLabs</strong>
          {connected ? <Badge tone="ok">Verbunden · {el.tier}</Badge> : el.configured ? <Badge tone="bad">Fehler</Badge> : <Badge>Nicht verbunden</Badge>}
        </div>
        {connected ? (
          <>
            <div className="usage">
              <div className="row-between small"><span>Zeichen diesen Monat</span><span className="muted">{el.character_count?.toLocaleString("de-DE")} / {el.character_limit?.toLocaleString("de-DE")}</span></div>
              <Progress value={usage} />
              <div className="muted small">
                ≈ {Math.max(0, Math.round((el.character_limit - el.character_count) / 1000))} Minuten Sprache übrig
                {el.reset_unix ? ` · erneuert am ${new Date(el.reset_unix * 1000).toLocaleDateString("de-DE")}` : ""}
                {!el.can_clone && " · Stimmklon erst ab dem Starter-Abo"}
              </div>
            </div>
            <div className="form-grid">
              <label className="field"><span>Modell</span>
                <select value={s.elevenlabs.model} onChange={(e) => save("elevenlabs", "model", e.target.value)}>
                  <option value="">Automatisch (bestes mit Deutsch{models[0] ? `: ${models[0].name}` : ""})</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select></label>
            </div>
            <div className="slider-grid">
              <Slider label="Stabilität" hint="niedriger = lebendiger, höher = gleichmäßiger" value={s.elevenlabs.stability} min={0} max={1} step={0.05} onChange={(v) => save("elevenlabs", "stability", v)} />
              <Slider label="Ähnlichkeit" hint="Nähe zur Originalstimme" value={s.elevenlabs.similarity} min={0} max={1} step={0.05} onChange={(v) => save("elevenlabs", "similarity", v)} />
              <Slider label="Ausdruck" hint="stärkere Betonung, kostet etwas Stabilität" value={s.elevenlabs.style} min={0} max={1} step={0.05} onChange={(v) => save("elevenlabs", "style", v)} />
              <Slider label="Tempo" value={s.elevenlabs.speed} min={0.7} max={1.2} step={0.05} onChange={(v) => save("elevenlabs", "speed", v)} />
            </div>
            <button className="btn ghost sm danger" onClick={async () => { await api.removeElevenlabs(); toast("ElevenLabs getrennt"); onReload(); }}><Unplug size={14} />Schlüssel entfernen</button>
          </>
        ) : (
          <>
            <p className="muted small">
              Auf <a className="link inline" href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">elevenlabs.io</a> unter
              „API Keys“ einen Schlüssel erstellen und hier eintragen. Für einen Klon deiner Stimme und kommerzielle Nutzung brauchst du mindestens das Starter-Abo.
            </p>
            {el.error && <div className="error-text small">{el.error}</div>}
            <div className="inline-form">
              <input type="password" placeholder="ElevenLabs-API-Schlüssel" value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="btn primary sm" disabled={!key || busy} onClick={async () => {
                setBusy(true);
                try { await api.elevenlabsKey(key); setKey(""); toast("ElevenLabs verbunden"); onReload(); } catch (e) { toast(e.message, "bad"); } finally { setBusy(false); }
              }}>{busy ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />}Verbinden</button>
            </div>
          </>
        )}
      </div>

    </section>
  );
}
