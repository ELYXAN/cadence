const rest = (s) => (s < 60 ? "unter 1 min" : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} h`);

/** Stand eines laufenden Downloads auf „Neu erstellen“ (YouTube und Twitch). */
export default function DownloadState({ dl, hint }) {
  const pct = Math.round((dl.progress || 0) * 100);
  return (
    <div className="upload-state">
      <strong className="ellipsis">{dl.title || "Video wird vorbereitet …"}</strong>
      <div className="progress"><div className="bar" style={{ width: `${pct}%` }} /></div>
      <div className="muted small">
        {dl.status === "zusammenführen" ? "Datei wird fertiggestellt …"
          : `${pct} %${dl.speed ? ` · ${(dl.speed / 1e6).toFixed(1).replace(".", ",")} MB/s` : ""}${dl.eta ? ` · noch ${rest(dl.eta)}` : ""}`}
        {` · ${hint}`}
      </div>
    </div>
  );
}
