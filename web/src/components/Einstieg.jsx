import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarClock, Check, ChartLine, Clapperboard, Palette, PanelsTopLeft, Rocket, Sparkles, SquareDashed, UploadCloud, X } from "lucide-react";
import { api } from "../api.js";
import { go } from "../router.js";
import { toast } from "../toast.js";
import { STILE } from "../umfang.js";
import KiSettings from "./KiSettings.jsx";
import Logo from "./Logo.jsx";
import { SocialFields } from "./ShortsSettings.jsx";

const FLOW = [
  [UploadCloud, "Video rein", "Aufnahme vom PC, Twitch-Stream oder YouTube-Link."],
  [Sparkles, "KI sucht die besten Stellen", "Sie bewertet jede Stelle von 0 bis 100. Du legst fest, ab welcher Wertung ein Clip vorgeschlagen wird."],
  [PanelsTopLeft, "Im Clip-Studio anpassen", "Kürzen, Texte setzen, Layout wählen. Du siehst jede Änderung sofort."],
  [CalendarClock, "Freigeben und einplanen", "Cadence lädt zur gewählten Zeit auf YouTube, TikTok, Instagram und Facebook hoch."],
];
const PLACES = [
  [Clapperboard, "Videos", "Alle importierten Videos und ihre Clips."],
  [PanelsTopLeft, "Clip-Studio", "Clips bearbeiten, rendern und freigeben. Hier bist du am meisten."],
  [CalendarClock, "Planung", "Kalender: freigegebene Clips auf einen Tag ziehen."],
  [ChartLine, "Analyse", "Was gut läuft, sobald ein paar Shorts online sind."],
  ...(STILE ? [[Palette, "Stile", "Look und Tonfall festlegen, damit alle Shorts zusammenpassen."]] : []),
  [SquareDashed, "Masken", "Vorlagen dafür, wo Facecam und Spiel im Hochformat sitzen."],
];
const STEPS = ["Willkommen bei Cadence", "KI verbinden", "Deine Kanäle", "Wo finde ich was?"];

const Rows = ({ items, numbered }) => (
  <div className="intro-rows">
    {items.map(([Icon, title, text], i) => (
      <div key={title} className="intro-row">
        <span className="kind-icon"><Icon size={18} /></span>
        <span><strong>{numbered ? `${i + 1}. ` : ""}{title}</strong><span className="muted small block">{text}</span></span>
      </div>
    ))}
  </div>
);

/** Einführung beim ersten Start (später über „Einführung“ in der Seitenleiste). Jeder Schritt lässt sich überspringen. */
export default function Einstieg({ onClose }) {
  const [i, setI] = useState(0);
  const [shorts, setShorts] = useState(null);
  useEffect(() => { api.accounts().then((d) => setShorts(d.settings.shorts)).catch(() => {}); }, []);
  useEffect(() => {
    const key = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const save = async (patch) => {
    try { setShorts((await api.saveSettings({ shorts: patch })).shorts); } catch (e) { toast(e.message, "bad"); }
  };
  const last = i === STEPS.length - 1;

  return (
    <div className="modal-backdrop">
      <div className="modal intro" role="dialog" aria-modal="true" aria-label="Einführung">
        <div className="modal-head">
          <div className="intro-title"><Logo size={30} /><div><span className="muted small">Schritt {i + 1} von {STEPS.length}</span><h2>{STEPS[i]}</h2></div></div>
          <button className="icon-btn" onClick={onClose} title="Einführung schließen"><X size={16} /></button>
        </div>
        {i === 0 && <><p className="muted">Aus einem langen Video werden fertige Shorts. So läuft das ab:</p><Rows items={FLOW} numbered /></>}
        {i === 1 && <><p className="muted">Ohne KI kann Cadence keine Stellen suchen. Dein normales Abo reicht.</p><KiSettings /></>}
        {i === 2 && (
          <>
            <p className="muted">Trag ein, was du hast. Den Twitch-Namen nutzt Cadence auch für den Stream-Import. Hochladen kannst du später in den Einstellungen verbinden.</p>
            {shorts && (
              <>
                <div className="form-grid"><SocialFields saved={shorts.socials} only={["twitch", "youtube", "tiktok", "instagram"]} onSave={(socials) => save({ socials })} /></div>
                <label className="switch-row">
                  <input type="checkbox" className="switch" checked={shorts.socials_on} onChange={(e) => save({ socials_on: e.target.checked })} />
                  <span><strong>Am Ende jedes Shorts einblenden</strong><span className="muted small block">Lässt sich pro Video und Clip ändern</span></span>
                </label>
              </>
            )}
          </>
        )}
        {last && <><Rows items={PLACES} /><p className="muted small">Die Einführung findest du jederzeit unten in der Seitenleiste wieder.</p></>}
        <div className="intro-foot">
          <span className="intro-dots">{STEPS.map((s, n) => <span key={s} className={n === i ? "on" : ""} />)}</span>
          {i > 0 && <button className="btn ghost" onClick={() => setI(i - 1)}><ArrowLeft size={15} />Zurück</button>}
          {last ? <button className="btn primary" onClick={() => onClose("/neu")}><Rocket size={15} />Erstes Video importieren</button>
            : <button className="btn primary" onClick={() => setI(i + 1)}>Weiter<ArrowRight size={15} /></button>}
        </div>
      </div>
    </div>
  );
}

/** Übersicht: die ersten Aufgaben, haken sich von selbst ab. Verschwindet, wenn alles erledigt oder ausgeblendet ist. */
export function ErsteSchritte({ jobs, posts, accounts, ki, onHide }) {
  const items = [
    ["KI verbinden", ki, "#/einstellungen?bereich=ki"],
    ["Erstes Video importieren", jobs.length > 0, "#/neu"],
    ["Ersten Clip im Clip-Studio freigeben", jobs.some((j) => j.approved_count > 0), "#/studio"],
    ["Einen Kanal zum Hochladen verbinden", ["youtube", "tiktok", "instagram", "facebook"].some((p) => accounts[p]?.connected), "#/einstellungen?bereich=youtube"],
    ["Ersten Short einplanen", posts.length > 0, "#/plan"],
  ];
  const done = items.filter(([, ok]) => ok).length;
  if (done === items.length) return null;
  const next = items.findIndex(([, ok]) => !ok);
  return (
    <section className="card first-steps">
      <div className="row-between"><h2>Erste Schritte <span className="muted small">{done} von {items.length}</span></h2><button className="btn sm ghost" onClick={onHide}>Ausblenden</button></div>
      <div className="first-steps-list">
        {items.map(([label, ok, href], n) => (
          <a key={label} href={href} className={`first-step ${ok ? "done" : n === next ? "next" : ""}`}>
            <span className="step-num">{ok && <Check size={12} />}</span>{label}
          </a>
        ))}
      </div>
    </section>
  );
}

const TIP_KEY = "cadence.studioTipp2";
/** Kurzer Hinweis beim ersten Besuch im Clip-Studio. */
export function StudioTipp() {
  const [open, setOpen] = useState(() => { try { return !localStorage.getItem(TIP_KEY); } catch { return false; } });
  if (!open) return null;
  const close = () => { try { localStorage.setItem(TIP_KEY, "1"); } catch { /* privat-Modus */ } setOpen(false); };
  return (
    <div className="studio-tip" role="note">
      <strong>So geht’s im Clip-Studio</strong>
      <ol>
        <li>Unten in der Zeitleiste liegt alles, was im Short passiert. Anklicken öffnet es, Ziehen verschiebt es.</li>
        <li>An den weißen Enden der Video-Spur ziehst du den Clip kürzer oder länger.</li>
        <li>Zufrieden? Oben rechts rendern und freigeben.</li>
      </ol>
      <button className="btn sm primary" onClick={close}>Alles klar</button>
    </div>
  );
}
