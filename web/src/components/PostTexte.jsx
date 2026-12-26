import { useEffect, useState } from "react";
import { Copy, Link2 } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import { FolgeWahl } from "./Folge.jsx";
import { PLATFORMS, PLATFORM_IDS, PlatformIcon } from "./Status.jsx";

/** Der fertige Text je Plattform, vom Server mit denselben Funktionen gebaut wie beim Hochladen. */
export function PostTexte({ job, clip, only }) {
  const [texte, setTexte] = useState(null);
  const [picked, setPicked] = useState(null);
  const [folge, setFolge] = useState(null);
  const sig = JSON.stringify([clip.title, clip.description, clip.hashtags, clip.tags, folge]);
  useEffect(() => {
    let alive = true;
    api.clipTexts(job.id, clip.id).then((t) => alive && setTexte(t)).catch((e) => toast(e.message, "bad"));
    return () => { alive = false; };
  }, [job.id, clip.id, sig]);
  const ids = only?.length ? only : PLATFORM_IDS;
  const id = ids.includes(picked) ? picked : ids[0];
  const t = texte?.[id];
  const copy = async (text, ok) => {
    try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast("Kopieren ging nicht, bitte von Hand markieren", "bad"); }
  };
  // Titel hervorheben, Hashtags zurücknehmen; kopiert wird immer der unveränderte Text
  const parts = (t?.text || "").split("\n\n");
  const title = t?.titel || parts.shift();
  const tags = /^#\S/.test(parts.at(-1) || "") ? parts.pop() : null;
  return (
    <div className="post-texte">
      <FolgeWahl job={job} onChange={setFolge} />
      <div className="pt-tabs" role="tablist">
        {ids.map((p) => (
          <button key={p} role="tab" aria-selected={p === id} className={p === id ? "active" : ""} title={PLATFORMS.find((x) => x.id === p).long} onClick={() => setPicked(p)}>
            <PlatformIcon platform={p} size={18} />{p === id && <span>{PLATFORMS.find((x) => x.id === p).name}</span>}
          </button>
        ))}
      </div>
      <div className="pt-card">
        {t && <div className="pt-text"><strong>{title}</strong>{parts.map((x, i) => <p key={i}>{x}</p>)}{tags && <p className="pt-tags">{tags}</p>}</div>}
        {t?.tags?.length > 0 && <div className="pt-yt"><span>Tags <em>{t.tags_zeichen} von {t.tags_max} Zeichen</em><button title="Tags kopieren" onClick={() => copy(t.tags.join(", "), "Tags kopiert")}><Copy size={13} /></button></span><p>{t.tags.join(", ")}</p></div>}
        <div className="pt-foot">
          <a href="#/einstellungen?bereich=shorts"><Link2 size={14} />Kanäle ändern</a>
          <button disabled={!t} onClick={() => copy(t.text, "Text kopiert")}><Copy size={14} />Kopieren</button>
        </div>
      </div>
    </div>
  );
}
