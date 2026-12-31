import { useEffect, useState } from "react";
import { CalendarClock, Download, Send, X, Zap } from "lucide-react";
import { api, clipDownload, toLocalInput } from "../api.js";
import { canPostHere } from "./Calendar.jsx";
import { PostTexte } from "./PostTexte.jsx";
import { PLATFORM_IDS, PLATFORMS, PlatformIcon } from "./Status.jsx";
import { DateTimePicker } from "./Pickers.jsx";
import PcPosten from "./PcPosten.jsx";
import TikTokHinweis from "./TikTokHinweis.jsx";

function nextSlot() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() < 17 ? 18 : 24 + 18);
  return d;
}

export default function PublishDialog({ job, clip, existing, onClose, onDone, onChanged }) {
  const [accounts, setAccounts] = useState(null);
  const [platforms, setPlatforms] = useState({});
  const [mode, setMode] = useState("later");
  const [when, setWhen] = useState(toLocalInput(nextSlot()));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.accounts().then((a) => {
      setAccounts(a);
      setPlatforms(Object.fromEntries(PLATFORM_IDS.map((p) => [p, !!a[p]?.connected && (a.settings.schedule.platforms?.includes(p) ?? true)])));
    }).catch((e) => setError(e.message));
  }, []); // nur einmal: onClose ist bei jeder Aktualisierung der Seite neu, das setzte sonst die Haken zurück
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const taken = new Set(existing.filter((p) => !["abgebrochen", "fehler", "verpasst"].includes(p.status)).map((p) => p.platform));
  const chosen = PLATFORM_IDS.filter((p) => platforms[p] && !taken.has(p));

  const set = accounts?.settings;
  const hinweise = [
    chosen.includes("youtube") && set.youtube.privacy !== "public" && `YouTube: ${set.youtube.privacy === "private" ? "privat" : "nicht gelistet"}.`,
  ].filter(Boolean);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createPost({ job_id: job.id, clip_id: clip.id, platforms: chosen, scheduled_at: mode === "now" ? null : when });
      api.saveSettings({ schedule: { platforms: PLATFORM_IDS.filter((p) => platforms[p]) } }).catch(() => {}); // Auswahl fürs nächste Mal
      onDone();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal publish" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong>Wo soll der Short erscheinen?</strong>
            <div className="muted small">{clip.title}</div>
          </div>
          <a className="btn sm ghost push" href={clipDownload(job.id, clip.id)}><Download size={14} />Herunterladen</a>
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

            <PostTexte job={job} clip={clip} only={chosen} />
            {hinweise.length > 0 && <p className="muted small">{hinweise.join(" ")}</p>}
            {chosen.includes("tiktok") && <TikTokHinweis settings={set.tiktok} />}
            {mode === "later" && chosen.some((p) => p !== "youtube") && <p className="muted small">Zum Termin müssen PC und Cadence laufen.</p>}

            {error && <div className="banner error">{error}</div>}
            <div className="actions-end">
              {(!taken.has("tiktok") || existing.some((p) => p.platform === "tiktok" && canPostHere(p))) && <PcPosten jobId={job.id} clipId={clip.id} title={clip.title} onDone={onChanged} className="btn push-left" label="TikTok am PC posten" />}
              <button className="btn primary" disabled={!chosen.length || busy} onClick={submit}><Send size={16} />
                {busy ? "…" : mode === "now" ? "Jetzt veröffentlichen" : "Einplanen"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
