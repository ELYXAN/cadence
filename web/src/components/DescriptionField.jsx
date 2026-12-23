import { useEffect, useRef, useState } from "react";
import { CopyCheck } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

/** Beschreibung, die wirklich gepostet wird (wie accounts.with_description). */
export const postDescription = (clip, settings) => {
  const std = (settings?.texte?.description || "").trim();
  return clip.description_own || !std ? clip.description || "" : std;
};

/** Beschreibung im Schritt „Posten“: ein Text für alle Videos (Einstellungen) oder ein eigener für diesen Clip. */
export default function DescriptionField({ clip, f }) {
  const [std, setStd] = useState(null); // gespeicherter Standard, null = lädt noch
  const [text, setText] = useState(""); // Textfeld „Alle Videos“
  const [all, setAll] = useState(false);
  const queue = useRef(Promise.resolve()); // Speichern beim Verlassen des Felds und der Klick danach: der Reihe nach
  const run = (fn) => { queue.current = queue.current.then(fn).catch((e) => toast(e.message, "bad")); };

  useEffect(() => {
    api.accounts().then((a) => {
      const t = a.settings.texte?.description || "";
      setStd(t);
      setText(t);
      setAll(!!t.trim() && !clip.description_own);
    }).catch((e) => toast(e.message, "bad"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const saveStd = async (t) => {
    await api.saveSettings({ texte: { description: t } });
    setStd(t);
    f.flash();
  };
  const toAll = () => { setAll(true); if (clip.description_own) run(() => f.save({ description_own: false })); };
  const toClip = () => { setAll(false); if ((std || "").trim() || text.trim()) run(() => f.save({ description_own: true })); };
  const apply = () => {
    const t = f.draft.description;
    if (std.trim() && std.trim() !== t.trim() && !window.confirm("Es gibt schon eine Beschreibung für alle Videos. Durch diese ersetzen?")) return;
    run(async () => {
      await saveStd(t);
      await f.save({ description: t, description_own: false });
      setText(t);
      setAll(true);
      toast("Beschreibung gilt jetzt für alle Videos");
    });
  };

  return (
    <div className="field">
      <div className="row-between">
        <span>Beschreibung</span>
        <div className="segmented">
          <button className={all ? "active" : ""} disabled={std === null} onClick={toAll}>Alle Videos</button>
          <button className={!all ? "active" : ""} disabled={std === null} onClick={toClip}>Nur dieser Clip</button>
        </div>
      </div>
      {all ? (
        <textarea aria-label="Beschreibung für alle Videos" rows={7} value={text} placeholder={"Mehr von mir:\nYouTube: …\nTwitch: …"}
          onChange={(e) => setText(e.target.value)} onBlur={() => text !== std && run(() => saveStd(text))} />
      ) : (
        <textarea aria-label="Beschreibung dieses Clips" rows={5} value={f.draft.description} onChange={(e) => f.edit("description", e.target.value)}
          onBlur={() => f.draft.description !== (clip.description || "") && run(() => f.save({ description: f.draft.description, description_own: true }))} />
      )}
      {all ? (
        <p className="muted small">Gilt für alle Shorts, auch künftige. Clips mit eigener Beschreibung behalten ihre. {!text.trim() && "Solange das Feld leer ist, nutzt jeder Clip seinen eigenen Text."}</p>
      ) : (
        <button className="btn sm self-start" disabled={std === null || !f.draft.description.trim()} onMouseDown={(e) => e.preventDefault()} onClick={apply}>
          <CopyCheck size={14} />Auf alle Videos anwenden</button>
      )}
    </div>
  );
}
