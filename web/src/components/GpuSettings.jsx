import { useEffect, useState } from "react";
import { Cpu, Download, Loader2 } from "lucide-react";
import { api } from "../api.js";

const gb = (b) => `${(b / 1e9).toFixed(1).replace(".", ",")} GB`;

/** Einstellungen → Grafikkarte: Zusatzdateien für die Transkription auf der NVIDIA-Karte laden (cadence/gpu.py). */
export default function GpuSettings() {
  const [g, setG] = useState(null);
  const [error, setError] = useState(null);
  const loading = g?.download.status === "läuft";
  useEffect(() => { api.gpu().then(setG).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (!loading) return undefined;
    const t = setInterval(() => api.gpu().then(setG).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [loading]);
  const start = async () => {
    setError(null);
    try { setG(await api.gpuDownload()); } catch (e) { setError(e.message); }
  };

  const pct = Math.round((g?.download.progress || 0) * 100);
  return (
    <section className="card account-card">
      <div className="account-head"><Cpu size={20} /><div>
        <h2>Grafikkarte</h2>
        <p className="muted small">{!g ? "Lade …" : g.card || "Keine NVIDIA-Karte gefunden"}</p>
      </div></div>
      {error && <div className="banner error">{error}</div>}
      {g && !g.card && <p className="muted small">Die Transkription läuft auf dem Prozessor. Das klappt genauso, dauert aber länger. Falls doch eine NVIDIA-Karte eingebaut ist: aktuellen NVIDIA-Treiber installieren und Cadence neu starten.</p>}
      {g?.card && g.ready && <p className="muted small">Alles bereit, die Transkription läuft auf der Grafikkarte.</p>}
      {g?.card && !g.ready && !loading && <p className="muted small">Mit einem einmaligen Download ({gb(g.size)}) transkribiert Cadence auf der Grafikkarte, das geht deutlich schneller. Bis dahin rechnet der Prozessor. Updates lassen die Dateien unberührt.</p>}
      {loading && (
        <div className="upload-state">
          <div className="progress"><div className="bar" style={{ width: `${pct}%` }} /></div>
          <div className="muted small"><Loader2 size={12} className="spin" /> {pct} % von {gb(g.size)} · Du kannst solange weiterarbeiten.</div>
        </div>
      )}
      {g?.download.status === "fehler" && !g.ready && <div className="banner error">{g.download.error}</div>}
      {g?.offer && !loading && <div className="row-between"><span /><button className="btn primary" onClick={start}><Download size={15} />Dateien laden ({gb(g.size)})</button></div>}
    </section>
  );
}
