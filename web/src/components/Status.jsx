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
  "wird verarbeitet": { label: "TikTok verarbeitet", tone: "busy" },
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

export function EnergyMeter({ ton, compact }) {
  if (!ton) return null;
  const v = Math.min(100, ton.spitze);
  return (
    <span className={`energy ${compact ? "compact" : ""}`} title={`Ton-Energie: Durchschnitt ${ton.energie}/100, Spitze ${ton.spitze}/100 bei Sekunde ${ton.spitze_bei}`}>
      <svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M13 2 4 14h6l-1 8 9-12h-6z" /></svg>
      {v}
    </span>
  );
}
