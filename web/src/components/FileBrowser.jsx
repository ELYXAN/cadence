import { useEffect, useState } from "react";
import { ArrowUp, FileVideo, Folder, HardDrive, Home, Loader2 } from "lucide-react";
import { api, formatSize } from "../api.js";

// Lokaler Dateibrowser: große Videos direkt von der Platte nehmen, ohne sie hochzuladen. `folders`: nur Ordner und Laufwerke zeigen.
export default function FileBrowser({ selected, onSelect, onFolder, multi = [], audio = false, images = false, folders = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const open = async (path) => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.browse(path, audio, images));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    open(null);
  }, []);
  useEffect(() => {
    if (data?.path && onFolder) onFolder(data.path);
  }, [data?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="browser">{error ? <div className="error-text">{error}</div> : <div className="skeleton browser-skeleton" />}</div>;

  const files = folders ? [] : data.files;
  const dirs = folders && !data.path ? data.dirs.filter((d) => d.laufwerk) : data.dirs;

  return (
    <div className="browser">
      <div className="browser-head">
        {data.path ? (
          <>
            <button className="icon-btn sm" onClick={() => open(data.parent)} title="Eine Ebene hoch"><ArrowUp size={14} /></button>
            <button className="icon-btn sm" onClick={() => open(null)} title={folders ? "Festplatten" : "Schnellzugriff"}><Home size={14} /></button>
            <span className="crumb" title={data.path}>{data.path}</span>
          </>
        ) : (
          <span className="crumb plain">{folders ? "Festplatten" : "Schnellzugriff"}</span>
        )}
        {loading && <Loader2 size={14} className="spin muted" />}
      </div>
      {error && <div className="error-text">{error}</div>}
      <ul className="browser-list">
        {dirs.map((d) => (
          <li key={d.path}>
            <button className="entry dir" onClick={() => open(d.path)}>
              {d.laufwerk ? <HardDrive size={16} className="ico" /> : <Folder size={16} className="ico folder" />}
              <span className="name">{d.name}</span>
              {d.frei != null && <span className="size">{formatSize(d.frei)} frei</span>}
            </button>
          </li>
        ))}
        {files.map((f) => (
          <li key={f.path}>
            <button className={`entry file ${selected === f.path || multi.includes(f.path) ? "selected" : ""}`} onClick={() => onSelect(f.path)}>
              <FileVideo size={16} className="ico video" />
              <span className="name">{f.name}</span>
              <span className="size">{formatSize(f.size)}</span>
            </button>
          </li>
        ))}
        {data.path && dirs.length === 0 && files.length === 0 && <li className="empty-small">{folders ? "Keine Unterordner. Du kannst diesen Ordner nehmen." : "Keine Ordner oder Videos hier."}</li>}
      </ul>
    </div>
  );
}
