import { useState } from "react";
import { Megaphone } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

const PLATFORMS = [
  ["youtube", "YouTube", "@deinkanal"],
  ["twitch", "Twitch", "deinname"],
  ["tiktok", "TikTok", "@deinname"],
  ["instagram", "Instagram", "@deinname"],
  ["facebook", "Facebook", "Name deiner Seite"],
  ["x", "X", "@deinname"],
  ["kick", "Kick", "deinname"],
  ["spotify", "Spotify", "Name deines Podcasts"],
  ["applepodcasts", "Apple Podcasts", "Name deines Podcasts"],
];

export const ANIMATIONS = [
  ["bunt", "Bunt – aktives Wort ploppt auf, wechselnde Farben (empfohlen)"],
  ["clean", "Clean – 1–2 Wörter, Schlüsselwort farbig"],
  ["jump", "Jump – Zeile springt von unten rein"],
  ["pop", "Pop – springt federnd auf"],
  ["bounce", "Bounce – gleitet von unten rein"],
  ["typewriter", "Typewriter – Wort für Wort"],
  ["karaoke", "Karaoke – ruhig, Wort wird eingefärbt"],
  ["minimal", "Minimal – ohne Effekte"],
];

/** Ein Feld je Plattform, gespeichert beim Verlassen (Einstellungen und Clip-Studio → Feinschliff). */
export function SocialFields({ saved, onSave, only }) {
  const [handles, setHandles] = useState(saved);
  return PLATFORMS.filter(([k]) => !only || only.includes(k)).map(([k, label, ph]) => (
    <label key={k} className="field"><span>{label}</span>
      <input value={handles[k] || ""} placeholder={ph}
        onChange={(e) => setHandles({ ...handles, [k]: e.target.value })}
        onBlur={() => (handles[k] || "") !== (saved[k] || "") && onSave(handles)} />
    </label>
  ));
}

/** Shorts-Voreinstellungen: Socials-Einblendung, Standard-Animation. */
export default function ShortsSettings({ data, onReload }) {
  const s = data.settings.shorts;
  const [text, setText] = useState(s.socials_text);
  const [desc, setDesc] = useState(data.settings.texte.description);
  const saveDesc = async () => {
    if (desc === data.settings.texte.description) return;
    try {
      await api.saveSettings({ texte: { description: desc } });
      toast("Beschreibung für alle Videos gespeichert");
      onReload();
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  const save = async (patch, msg) => {
    try {
      await api.saveSettings({ shorts: patch });
      if (msg) toast(msg);
      onReload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  return (
    <section className="card account-card">
      <div className="account-head">
        <Megaphone size={20} />
        <div>
          <h2>Shorts – Socials & Standard</h2>
          <p className="muted small">Am Ende jedes Shorts deine Kanäle einblenden. Leere Felder werden nicht angezeigt.</p>
        </div>
      </div>
      <label className="switch-row compact">
        <input type="checkbox" className="switch" checked={s.socials_on} onChange={(e) => save({ socials_on: e.target.checked })} />
        <span><strong>Socials einblenden</strong><span className="muted small block">Gilt für neue Renderings; beim Anlegen eines Jobs einzeln abschaltbar</span></span>
      </label>
      <div className="form-grid settings">
        <SocialFields saved={s.socials} onSave={(socials) => save({ socials }, "Gespeichert")} />
        <label className="field"><span>Überschrift</span>
          <input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== s.socials_text && save({ socials_text: text }, "Gespeichert")} />
        </label>
        <label className="field"><span>Wann</span>
          <select value={s.socials_mode} onChange={(e) => save({ socials_mode: e.target.value })}>
            <option value="overlay">Über die letzten Sekunden (empfohlen – Clip läuft weiter, Loop bleibt)</option>
            <option value="outro">Kurzer Abspann danach (2,5 s, Bild abgedunkelt)</option>
          </select>
        </label>
        <label className="field"><span>Standard-Animation der Untertitel</span>
          <select value={s.animation} onChange={(e) => save({ animation: e.target.value })}>
            {ANIMATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      <label className="field"><span>Beschreibung für alle Videos <em>– z. B. Links zu deinen Socials; leer = jeder Clip nutzt seinen eigenen Text</em></span>
        <textarea rows={6} value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={saveDesc} />
      </label>
    </section>
  );
}
