import { useEffect, useState } from "react";
import { CalendarClock, Send, X, Zap } from "lucide-react";
import { api, toLocalInput } from "../api.js";
import { postDescription } from "./DescriptionField.jsx";
import { PLATFORM_IDS, PLATFORMS, PlatformIcon } from "./Status.jsx";
import { DateTimePicker } from "./Pickers.jsx";

function nextSlot() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() < 17 ? 18 : 24 + 18);
  return d;
}

export default function PublishDialog({ job, clip, existing, onClose, onDone }) {
  const [accounts, setAccounts] = useState(null);
  const [platforms, setPlatforms] = useState({});
  const [mode, setMode] = useState("later");
  const [when, setWhen] = useState(toLocalInput(nextSlot()));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.accounts().then((a) => {
      setAccounts(a);
      setPlatforms(Object.fromEntries(PLATFORM_IDS.map((p) => [p, !!a[p]?.connected])));
    }).catch((e) => setError(e.message));
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const taken = new Set(existing.filter((p) => !["abgebrochen", "fehler", "verpasst"].includes(p.status)).map((p) => p.platform));
  const chosen = PLATFORM_IDS.filter((p) => platforms[p] && !taken.has(p));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createPost({ job_id: job.id, clip_id: clip.id, platforms: chosen, scheduled_at: mode === "now" ? null : when });
      onDone();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const ytTitle = (() => {
    const t = clip.title || "";
    return t.toLowerCase().includes("#shorts") || t.length + 8 > 100 ? t.slice(0, 100) : `${t} #shorts`;
  })();
  const description = postDescription(clip, accounts?.settings);
  const ytText = [description, (clip.hashtags || []).join(" ")].map((t) => (t || "").trim()).filter(Boolean).join("\n\n");
  // wie meta.build_text (Titel, Beschreibung, Hashtags)
  const metaText = [clip.title, description, (clip.hashtags || []).slice(0, 30).join(" ")].map((t) => (t || "").trim()).filter(Boolean).join("\n\n");
  const ttCaption = `${clip.title} ${(clip.hashtags || []).join(" ")}`.trim();

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong>Veröffentlichen</strong>
            <div className="muted small">{clip.title}</div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>

        {!accounts ? <div className="muted">Lade …</div> : (
          <>
            <div className="platform-pick">
              {PLATFORMS.map(({ id, long: label, konto }) => [id, label, accounts[id] || {}, konto]).map(([id, label, acc, konto]) => (
                <label key={id} className={`platform-option ${platforms[id] && !taken.has(id) ? "active" : ""} ${!acc.connected || taken.has(id) ? "disabled" : ""}`}>
                  <input type="checkbox" disabled={!acc.connected || taken.has(id)} checked={platforms[id] && !taken.has(id)} onChange={(e) => setPlatforms({ ...platforms, [id]: e.target.checked })} />
                  <PlatformIcon platform={id} />
                  <span>
                    <strong>{label}</strong>
                    <span className="muted small block">
                      {taken.has(id) ? "Schon eingeplant" : acc.connected ? konto(acc) || "Verbunden" : <>Nicht verbunden – <a href={`#/einstellungen?bereich=${id}`} onClick={onClose}>Einstellungen</a></>}
                    </span>
                  </span>
                </label>
              ))}
            </div>

            <div className="segmented wide">
              <button className={mode === "later" ? "active" : ""} onClick={() => setMode("later")}><CalendarClock size={15} />Einplanen</button>
              <button className={mode === "now" ? "active" : ""} onClick={() => setMode("now")}><Zap size={15} />Sofort</button>
            </div>
            {mode === "later" && (
              <div className="field">
                <span>Veröffentlichen am</span>
                <DateTimePicker value={when} onChange={setWhen} min={new Date().toLocaleDateString("sv-SE")} />
              </div>
            )}

            <div className="preview-texts">
              {chosen.includes("youtube") && (
                <div>
                  <div className="muted small">YouTube-Titel · {accounts.settings.youtube.privacy === "public" ? "öffentlich" : accounts.settings.youtube.privacy}</div>
                  <div className="preview-text">{ytTitle}</div>
                  {ytText && <><div className="muted small">YouTube-Beschreibung</div><div className="preview-text">{ytText}</div></>}
                </div>
              )}
              {chosen.includes("tiktok") && (
                <div>
                  <div className="muted small">TikTok-Text · {accounts.settings.tiktok.mode === "inbox" ? "als Entwurf ins Postfach" : accounts.settings.tiktok.privacy === "SELF_ONLY" ? "nur für dich sichtbar" : accounts.settings.tiktok.privacy}</div>
                  <div className="preview-text">{ttCaption}</div>
                </div>
              )}
              {chosen.some((p) => p === "instagram" || p === "facebook") && (
                <div>
                  <div className="muted small">{PLATFORMS.filter((p) => ["instagram", "facebook"].includes(p.id) && chosen.includes(p.id)).map((p) => p.name).join(" und ")} · öffentlich</div>
                  <div className="preview-text">{metaText}</div>
                </div>
              )}
            </div>
            <div className="muted small">Texte änderst du im Clip-Studio unter „Posten“. Maßgeblich ist der Stand beim Hochladen. Standard-Sichtbarkeit unter „Einstellungen“.{mode === "later" && chosen.some((p) => p !== "youtube") && " TikTok, Instagram und Facebook lädt Cadence zum Termin hoch – PC und Cadence müssen dann laufen."}</div>

            {error && <div className="banner error">{error}</div>}
            <div className="actions-end">
              <button className="btn primary" disabled={!chosen.length || busy} onClick={submit}><Send size={16} />
                {busy ? "…" : mode === "now" ? `Jetzt auf ${chosen.length} Plattform(en) veröffentlichen` : `Auf ${chosen.length} Plattform(en) einplanen`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
