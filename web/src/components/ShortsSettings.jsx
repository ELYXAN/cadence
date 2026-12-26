import { useState } from "react";
import { AlignLeft, Megaphone } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import SocialIcon from "./SocialIcon.jsx";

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
    <>
    <Beschreibung data={data} onReload={onReload} />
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
    </section>
    </>
  );
}

/** Welche Kanäle unter der KI-Beschreibung stehen: Liste zum Anhaken, daneben die Adresse. */
function Beschreibung({ data, onReload }) {
  const t = data.settings.texte;
  const [links, setLinks] = useState(t.links);
  const save = async (patch) => {
    try {
      await api.saveSettings({ texte: patch });
      onReload();
    } catch (e) {
      setLinks(t.links);
      toast(e.message, "bad");
    }
  };
  const toggle = (id, on) => { const next = on ? [...links, id] : links.filter((k) => k !== id); setLinks(next); save({ links: next }); };
  return (
    <section className="card account-card">
      <div className="account-head">
        <AlignLeft size={20} />
        <div>
          <h2>Beschreibung unter jedem Short</h2>
          <p className="muted small">Die KI schreibt für jeden Short einen eigenen Text. Darunter kommen dein fester Satz, die angehakten Kanäle und die drei wichtigsten Hashtags.</p>
        </div>
      </div>
      <label className="field"><span>Fester Satz</span>
        <textarea rows={2} defaultValue={t.schluss} onBlur={(e) => e.target.value !== t.schluss && save({ schluss: e.target.value })} /></label>
      <div className="link-list">
        {["twitch", "discord", "youtube", "tiktok", "instagram", "facebook", "x", "kick", "spotify", "applepodcasts"].map((id) => {
          const label = id === "discord" ? "Discord" : PLATFORMS.find(([k]) => k === id)[1], where = data.link_adressen[id];
          return (
            <div key={id} className="link-row">
              <label><input type="checkbox" checked={links.includes(id)} onChange={(e) => toggle(id, e.target.checked)} /><SocialIcon id={id} />{label}</label>
              <input key={where} aria-label={`Adresse ${label}`} defaultValue={where} placeholder={id === "discord" ? "Einladungslink, z. B. https://discord.gg/…" : links.includes(id) ? "Adresse fehlt, erscheint so nicht" : "Adresse"}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v === where) return;
                  const next = v && !where && !links.includes(id) ? [...links, id] : links; // neu eingetragen: gleich anhaken
                  setLinks(next);
                  save({ links: next, links_url: { ...t.links_url, [id]: v } });
                }} />
            </div>
          );
        })}
      </div>
      <label className="field"><span>Zeile über den Kanälen</span>
        <input defaultValue={t.links_titel} onBlur={(e) => e.target.value !== t.links_titel && save({ links_titel: e.target.value })} /></label>
      <label className="field"><span>Feste YouTube-Tags <em>– mit Komma getrennt, die KI ergänzt passende je Short</em></span>
        <input defaultValue={t.tags} onBlur={(e) => e.target.value !== t.tags && save({ tags: e.target.value })} /></label>
      <label className="field"><span>Zielgruppe <em>– danach sucht die KI die Tags aus</em></span>
        <input defaultValue={t.zielgruppe} onBlur={(e) => e.target.value !== t.zielgruppe && save({ zielgruppe: e.target.value })} /></label>
    </section>
  );
}
