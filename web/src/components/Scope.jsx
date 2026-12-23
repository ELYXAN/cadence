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
