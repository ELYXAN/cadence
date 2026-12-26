import { useEffect, useState } from "react";
import { Check, Link2, Link2Off, Pencil, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

// Ganze Folge zum Video (cadence/folge.py): Der Link steht unter jeder Beschreibung. Den Knopf im Short selbst („Ähnliches Video“)
// lässt YouTube nur in YouTube Studio setzen, deshalb die Liste der noch offenen in der Planung.

const isLink = (s) => /youtu\.?be/i.test(s) && /[\w-]{11}/.test(s);

/** Welche Folge gehört zu diesem Video? Gilt für alle Shorts daraus. */
export function FolgeWahl({ job, onChange }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [text, setText] = useState("");
  useEffect(() => {
    let alive = true;
    setOpen(false);
    setData(null);
    api.folge(job.id).then((d) => { if (alive) { setData(d); onChange(d.folge?.id || null); } }).catch((e) => alive && toast(e.message, "bad"));
    return () => { alive = false; };
  }, [job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = () => {
    setOpen(true);
    setText("");
    if (data.verbunden && !list) api.folgen().then(setList).catch((e) => { setList([]); toast(e.message, "bad"); });
  };
  const pick = async (choice) => {
    try {
      const folge = await api.setFolge(job.id, choice);
      setData({ ...data, folge, aus: !folge });
      setOpen(false);
      onChange(folge?.id || null);
    } catch (e) { toast(e.message, "bad"); }
  };
  if (!data) return null;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = isLink(text) ? [] : (list || []).filter((v) => words.every((w) => v.title.toLowerCase().includes(w)));
  return (
    <div className="folge">
      <div className="folge-row">
        {data.folge ? <Link2 size={16} /> : <Link2Off size={16} />}
        <span>
          <em>Ganze Folge</em>
          {data.folge ? <a href={`https://youtu.be/${data.folge.id}`} target="_blank" rel="noreferrer" title={data.folge.title}>{data.folge.title}</a>
            : <b>{data.aus ? "Wird nicht verlinkt" : "Noch nicht gefunden"}</b>}
        </span>
        {open ? <button className="icon-btn" title="Schließen" onClick={() => setOpen(false)}><X size={15} /></button>
          : <button className="btn sm ghost" onClick={edit}><Pencil size={13} />{data.folge ? "Ändern" : "Wählen"}</button>}
      </div>
      {open && <div className="folge-edit">
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={data.verbunden ? "Titel suchen oder YouTube-Link einfügen" : "YouTube-Link einfügen"} aria-label="Ganze Folge"
          onKeyDown={(e) => { if (e.key === "Enter" && isLink(text)) pick({ link: text }); if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }} />
        {isLink(text) && <button className="btn sm primary" onClick={() => pick({ link: text })}><Check size={14} />Link übernehmen</button>}
        {data.verbunden && !isLink(text) && <div className="folge-list">
          {!list ? <p>Lade deine Videos …</p> : !found.length ? <p>Kein passendes Video auf deinem Kanal.</p>
            : found.slice(0, 50).map((v) => <button key={v.id} className={v.id === data.folge?.id ? "on" : ""} onClick={() => pick({ link: v.id })}>{v.title}</button>)}
        </div>}
        {!data.aus && <button className="btn sm ghost" onClick={() => pick({ aus: true })}><Link2Off size={14} />Nicht verlinken</button>}
      </div>}
    </div>
  );
}

export const folgeOffen = (p) => p.platform === "youtube" && p.remote_id && p.status !== "abgebrochen" && p.details?.folge?.offen;

/** Knöpfe zum Verknüpfen: Studio öffnen (Titel der Folge liegt dann in der Zwischenablage) und abhaken. */
function Knoepfe({ post, act }) {
  const start = () => {
    navigator.clipboard?.writeText(post.details.folge.title)
      .then(() => toast("Titel der Folge kopiert. In YouTube Studio bei „Ähnliches Video“ einfügen, auswählen und speichern."))
      .catch(() => toast("In YouTube Studio bei „Ähnliches Video“ die Folge auswählen und speichern."));
    window.open(`https://studio.youtube.com/video/${post.remote_id}/edit`, "_blank", "noopener");
  };
  return <>
    <button className="btn sm" onClick={start}><Link2 size={14} />Verknüpfen</button>
    <button className="btn sm ghost" title="In YouTube Studio gespeichert" onClick={() => act(() => api.linkedPost(post.id, true), "Abgehakt.")}><Check size={14} />Erledigt</button>
  </>;
}

/** Im Termin-Fenster eines YouTube-Posts. */
export function FolgeOffen({ post, act }) {
  if (!post.details?.folge) return null;
  return (
    <div className="folge-post">
      <span><em>Ganze Folge</em>{post.details.folge.title}</span>
      {folgeOffen(post) ? <div className="row-gap"><Knoepfe post={post} act={act} /></div> : <span className="muted small">Verknüpft</span>}
    </div>
  );
}

/** Planung: alle Shorts, die in YouTube Studio noch mit ihrer Folge verknüpft werden müssen. */
export function FolgenListe({ posts, act }) {
  const open = posts.filter(folgeOffen);
  if (!open.length) return null;
  return (
    <section className="card folgen-liste">
      <h2>{open.length === 1 ? "1 Short braucht" : `${open.length} Shorts brauchen`} noch den Link zur ganzen Folge</h2>
      <p className="muted small">YouTube erlaubt das nur in YouTube Studio: „Verknüpfen“ öffnet den Short dort, dann bei „Ähnliches Video“ die Folge auswählen und speichern.</p>
      <div>{open.map((p) => (
        <div key={p.id} className="folgen-row">
          <span><b>{p.title || `Clip ${p.clip_id}`}</b><em>{p.details.folge.title}</em></span>
          <Knoepfe post={p} act={act} />
        </div>
      ))}</div>
    </section>
  );
}
