import { useEffect, useState } from "react";
import { CalendarClock, Check, Copy, Download, ExternalLink, Monitor, X } from "lucide-react";
import { api, clipDownload, toLocalInput } from "../api.js";
import { toast } from "../toast.js";
import { DateTimePicker } from "./Pickers.jsx";
import { PlatformIcon } from "./Status.jsx";

const STUDIO = "https://www.tiktok.com/tiktokstudio/upload";

/** Knopf „Am PC posten“: Short laden, Text kopieren, TikTok Studio öffnen. Danach hakt man den Post hier ab (cadence/posts.py: by_hand). */
export default function PcPosten({ jobId, clipId, title, onDone, className = "btn", label = "Am PC posten" }) {
  const [text, setText] = useState(null);
  const [open, setOpen] = useState(false);
  // vorab laden: Kopieren und Öffnen erlaubt der Browser nur direkt nach dem Klick
  useEffect(() => {
    let alive = true;
    api.clipTexts(jobId, clipId).then((t) => alive && setText(t.tiktok.text)).catch(() => alive && setText(""));
    return () => { alive = false; };
  }, [jobId, clipId]);
  const start = async () => {
    setOpen(true);
    if (text) await navigator.clipboard.writeText(text).catch(() => toast("Text ließ sich nicht kopieren, bitte unten noch einmal", "bad"));
    const a = document.createElement("a");
    a.href = clipDownload(jobId, clipId);
    a.download = "";
    a.click();
    window.open(STUDIO, "_blank", "noopener");
  };
  return (<>
    <button className={className} disabled={text === null} onClick={start} title="Short laden, Text kopieren und TikTok Studio öffnen"><Monitor size={14} />{label}</button>
    {open && <Dialog jobId={jobId} clipId={clipId} title={title} text={text} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone?.(); }} />}
  </>);
}

function Dialog({ jobId, clipId, title, text, onClose, onDone }) {
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => { const d = new Date(Date.now() + 86400_000); d.setHours(18, 0, 0, 0); return toLocalInput(d); });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Escape schließt nur dieses Fenster, nicht auch das Einplanen-Fenster dahinter
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const copy = () => navigator.clipboard.writeText(text).then(() => toast("Text kopiert"), () => toast("Kopieren ging nicht", "bad"));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.postByHand({ job_id: jobId, clip_id: clipId, scheduled_at: later ? when : null });
      toast(later ? "Termin eingetragen" : "Als gepostet eingetragen");
      onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={(e) => e.stopPropagation()}>
      <div className="modal publish">
        <div className="modal-head">
          <div className="row-gap"><PlatformIcon platform="tiktok" /><div><strong>In TikTok Studio posten</strong><div className="muted small">{title}</div></div></div>
          <button className="icon-btn" onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>
        <ol className="pc-steps">
          <li><span>Zieh den Short aus deinen Downloads in TikTok Studio.</span><a className="btn sm ghost" href={clipDownload(jobId, clipId)}><Download size={13} />Noch mal laden</a></li>
          <li><span>Füg den Text ein, er ist schon kopiert.</span><button className="btn sm ghost" disabled={!text} onClick={copy}><Copy size={13} />Noch mal kopieren</button></li>
          <li><span>Stell die Sichtbarkeit auf „Alle“ und poste oder plane ihn dort.</span><a className="btn sm ghost" href={STUDIO} target="_blank" rel="noreferrer"><ExternalLink size={13} />TikTok Studio</a></li>
        </ol>
        <div className="segmented wide">
          <button className={later ? "" : "active"} onClick={() => setLater(false)}><Check size={15} />Gepostet</button>
          <button className={later ? "active" : ""} onClick={() => setLater(true)}><CalendarClock size={15} />Dort geplant</button>
        </div>
        {later && <div className="field"><span>Termin in TikTok Studio</span><DateTimePicker value={when} onChange={setWhen} min={new Date().toLocaleDateString("sv-SE")} /></div>}
        {error && <div className="banner error">{error}</div>}
        <div className="actions-end">
          <button className="btn ghost" onClick={onClose}>Doch nicht</button>
          <button className="btn primary" disabled={busy} onClick={save}><Check size={15} />{later ? "Termin eintragen" : "Als gepostet abhaken"}</button>
        </div>
      </div>
    </div>
  );
}
