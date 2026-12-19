import { useEffect, useState } from "react";
import { AudioLines, Check, KeyRound, Loader2, Unplug } from "lucide-react";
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

function Lexicon({ value, onSave }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <textarea className="lexicon" rows={8} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} spellCheck={false} />;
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
          <div className="muted small">Lokal mit Chatterbox (kostenlos) oder mit ElevenLabs (natürlicher, kostenpflichtig) – pro Stimme wählbar.</div>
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

      <div className="provider-box">
        <div className="row-between"><strong>Chatterbox (lokal)</strong><Badge tone="ok"><Check size={11} />kostenlos</Badge></div>
        <div className="slider-grid">
          <Slider label="Ausdruck" hint="höher = emotionaler" value={s.chatterbox.exaggeration} min={0.25} max={1} step={0.05} onChange={(v) => save("chatterbox", "exaggeration", v)} />
          <Slider label="Tempo-Steuerung" hint="niedriger = ruhiger und oft natürlicher" value={s.chatterbox.cfg_weight} min={0.1} max={1} step={0.05} onChange={(v) => save("chatterbox", "cfg_weight", v)} />
          <Slider label="Variation" hint="niedriger = weniger Versprecher und Störgeräusche" value={s.chatterbox.temperature} min={0.4} max={1} step={0.05} onChange={(v) => save("chatterbox", "temperature", v)} />
        </div>
        <label className="switch-row">
          <input type="checkbox" className="switch" checked={!!s.chatterbox.qc} onChange={(e) => save("chatterbox", "qc", e.target.checked)} />
          <span><strong>Selbstkontrolle</strong><span className="muted small block">Jeder Satz wird mit Whisper abgehört; weicht er vom Skript ab (Versprecher, Einschübe, Aussetzer), wird er bis zu zweimal neu gesprochen. Dauert etwas länger.</span></span>
        </label>
      </div>

      <div className="provider-box">
        <div className="row-between"><strong>Aussprache-Wörterbuch</strong><span className="muted small">gilt für die lokale Stimme</span></div>
        <p className="muted small">Eine Zeile pro Begriff: <code>Wort = so wird es gesprochen</code>. Hilft bei englischen Begriffen, Namen und Abkürzungen. Zahlen werden automatisch ausgeschrieben.</p>
        <Lexicon value={s.aussprache.eintraege} onSave={(v) => save("aussprache", "eintraege", v)} />
      </div>
    </section>
  );
}
