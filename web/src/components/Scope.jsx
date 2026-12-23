import { Undo2 } from "lucide-react";

/** Gültigkeit einer Look-Einstellung: ganzes Video oder nur dieser Clip. */
export default function Scope({ scope, setScope, own, onReset }) {
  return (
    <div className="scope">
      <div className="segmented">
        <button className={scope === "video" ? "active" : ""} onClick={() => setScope("video")}>Für alle Clips</button>
        <button className={scope === "clip" ? "active" : ""} onClick={() => setScope("clip")}>Nur dieser Clip</button>
      </div>
      {own && <button className="btn sm ghost" onClick={onReset} title="Abweichung dieses Clips entfernen – wieder wie das Video"><Undo2 size={13} />Wie das Video</button>}
    </div>
  );
}

/** Größe und Position stellt man direkt in der Vorschau ein. */
export function FrameHint({ onReset }) {
  return (
    <div className="row-between">
      <span className="muted small">Größe und Position: in der Vorschau am Rahmen ziehen, Ecken ändern die Größe.</span>
      <button className="btn sm ghost" onClick={onReset} title="Größe und Position wie am Anfang"><Undo2 size={13} />Zurücksetzen</button>
    </div>
  );
}
