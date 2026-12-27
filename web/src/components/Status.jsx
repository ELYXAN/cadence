import { Zap } from "lucide-react";

// Alle Plattformen, auf die Cadence hochladen kann (Reihenfolge = Anzeige). `konto` = Anzeigename des verbundenen Kontos
export const PLATFORMS = [
  { id: "youtube", name: "YouTube", long: "YouTube Shorts", konto: (a) => a.channel },
  { id: "tiktok", name: "TikTok", long: "TikTok", konto: (a) => a.username && `@${a.username}` },
  { id: "instagram", name: "Instagram", long: "Instagram Reels", konto: (a) => a.username && `@${a.username}` },
  { id: "facebook", name: "Facebook", long: "Facebook Reels", konto: (a) => a.page },
];
export const PLATFORM_IDS = PLATFORMS.map((p) => p.id);
export const PLATFORM_NAME = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.name]));

const JOB_STATUS = {
  wartet: { label: "Wartet", tone: "muted" },
  transkribiert: { label: "Transkribiert", tone: "busy" },
  "sucht clips": { label: "KI sucht Clips", tone: "busy" },
  rendert: { label: "Rendert", tone: "busy" },
  fertig: { label: "Fertig", tone: "ok" },
  fehler: { label: "Fehler", tone: "bad" },
  unterbrochen: { label: "Unterbrochen", tone: "warn" },
  unbekannt: { label: "Unbekannt", tone: "muted" },
};

const CLIP_STATUS = {
  vorgeschlagen: { label: "Vorschlag", tone: "muted" },
  gerendert: { label: "Zu prüfen", tone: "info" },
  freigegeben: { label: "Freigegeben", tone: "ok" },
  verworfen: { label: "Verworfen", tone: "bad" },
};

const POST_STATUS = {
  geplant: { label: "Geplant", tone: "muted" },
  "lädt hoch": { label: "Lädt hoch", tone: "busy" },
  "bei youtube geplant": { label: "Bei YouTube geplant", tone: "info" },
  "bei tiktok geplant": { label: "In TikTok Studio geplant", tone: "info" },
  "wird verarbeitet": { label: "Wird verarbeitet", tone: "busy" },
  "im tiktok-postfach": { label: "Im TikTok-Postfach", tone: "info" },
  veröffentlicht: { label: "Veröffentlicht", tone: "ok" },
  fehler: { label: "Fehler", tone: "bad" },
  verpasst: { label: "Verpasst", tone: "warn" },
  abgebrochen: { label: "Abgebrochen", tone: "muted" },
};

export const isRunning = (status) => ["wartet", "transkribiert", "sucht clips", "rendert"].includes(status);

export function Badge({ tone = "muted", children, title, pulse }) {
  return (
    <span className={`badge ${tone}`} title={title}>
      <span className={`dot ${pulse ? "pulse" : ""}`} />
      {children}
    </span>
  );
}

export function JobBadge({ status }) {
  const s = JOB_STATUS[status] || { label: status, tone: "muted" };
  return <Badge tone={s.tone} pulse={isRunning(status) && status !== "wartet"}>{s.label}</Badge>;
}

export const jobTone = (status) => (JOB_STATUS[status] || { tone: "muted" }).tone;

export function ClipBadge({ status }) {
  const s = CLIP_STATUS[status] || { label: status, tone: "muted" };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function PostBadge({ post }) {
  const s = POST_STATUS[post.status] || { label: post.status, tone: "muted" };
  const uploading = post.status === "lädt hoch";
  return (
    <Badge tone={s.tone} title={post.error || ""} pulse={uploading}>
      {s.label}
      {uploading && post.progress > 0 ? ` ${Math.round(post.progress * 100)} %` : ""}
    </Badge>
  );
}

export function PlatformIcon({ platform, size = 22 }) {
  if (platform === "youtube") {
    return (
      <span className="platform-logo yt" style={{ width: size, height: size }} title="YouTube">
        <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62}><path fill="currentColor" d="M8 5.5v13l10.5-6.5z" /></svg>
      </span>
    );
  }
  if (platform === "instagram") {
    return (
      <span className="platform-logo ig" style={{ width: size, height: size }} title="Instagram">
        <svg viewBox="0 0 24 24" width={size * 0.68} height={size * 0.68} fill="none" stroke="currentColor" strokeWidth="2.2">
          <rect x="3" y="3" width="18" height="18" rx="5.5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.2" cy="6.8" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }
  if (platform === "facebook") {
    return (
      <span className="platform-logo fb" style={{ width: size, height: size }} title="Facebook">
        <svg viewBox="0 0 24 24" width={size * 0.72} height={size * 0.72}><path fill="currentColor" d="M13.6 22v-8.4h2.9l.5-3.5h-3.4V7.9c0-1 .4-1.7 1.8-1.7h1.7V3.1C16.8 3 15.9 3 14.9 3c-2.7 0-4.5 1.6-4.5 4.5v2.6H7.5v3.5h2.9V22z" /></svg>
      </span>
    );
  }
  return (
    <span className="platform-logo tt" style={{ width: size, height: size }} title="TikTok">
      <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62}>
        <path fill="currentColor" d="M16.6 3c.3 2.2 1.6 3.6 3.9 3.8v3.1c-1.4.1-2.6-.3-3.9-1.1v5.9c0 3.9-3 6.3-6.4 6.3-3.6 0-6.2-2.9-5.9-6.2.3-3.2 3.1-5.5 6.6-5v3.2c-1.6-.4-3.4.5-3.4 2.1 0 1.3 1 2.3 2.5 2.3 1.6 0 2.7-1 2.7-3.1V3z" />
      </svg>
    </span>
  );
}

export function Progress({ value, slim }) {
  return (
    <div className={`progress ${slim ? "slim" : ""}`}>
      <div className="bar" style={{ width: `${Math.round((value || 0) * 100)}%` }} />
    </div>
  );
}

/** Energie eines Clips aus der Tonspur (audio_features.clip_mood). `text`: ausgeschrieben statt nur Symbol und Zahl. */
export function EnergyMeter({ value, text }) {
  if (!value) return null;
  const n = (k, one, many) => value[k] > 0 && `${value[k]} ${value[k] === 1 ? one : many}`;
  const found = [n("lachen", "Lacher", "Lacher"), n("ausruf", "Ausruf", "Ausrufe"), n("laut", "laute Stelle", "laute Stellen")].filter(Boolean).join(", ");
  return (
    <span className="energy" title={`Energie ${value.wert} von 100: lebhafter als ${value.wert} % des Videos, gemessen am Ton.${found ? `\n${found}` : ""}`}>
      <Zap size={12} fill="currentColor" />{text && "Energie "}{value.wert}
      {text && <><i><i style={{ width: `${value.wert}%` }} /></i>{found && <em>{found}</em>}</>}
    </span>
  );
}
