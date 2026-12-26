import { useState } from "react";
import { Check, FlaskConical, X } from "lucide-react";
import { api } from "../../api.js";
import { Stufe, plain, url } from "./teile.jsx";

export function Proposal({ s, d, act }) {
  const [text, setText] = useState(s.text);
  const refs = s.videos.map((id) => d.videos.find((v) => v.id === id)).filter(Boolean);
  return (
    <div className="card ln-card">
      <div className="row-between"><strong>{s.titel}</strong><span className="muted small">{d.bereiche[s.bereich]}</span></div>
      <div className="ln-badges"><Stufe s={s.stufe} />
        <span className="muted small">{s.n_rest != null ? `${s.n} gegen ${s.n_rest} Shorts verglichen` : `gestützt auf ${s.n} ${s.n === 1 ? "Video" : "Videos"}`}</span>
        {s.test && <span className="badge info"><FlaskConical size={12} />Als Test, etwa bei jedem zweiten Clip</span>}</div>
      <p className="small">{s.warum}</p>
      <label className="field"><span>{s.manuell ? "Merksatz für dich" : "Regel für die KI"} <em>– du kannst sie anpassen</em></span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {refs.length > 0 && <div className="muted small">Belege: {refs.map((v, i) => <span key={v.id}>{i > 0 && ", "}<a className="link inline" href={url(v)} target="_blank" rel="noreferrer">{plain(v.title)}</a></span>)}</div>}
      <div className="actions-end">
        <button className="btn ghost" onClick={() => act(() => api.lernenVorschlag(s.id, false), "Abgelehnt – kommt nicht wieder")}><X size={15} />Ablehnen</button>
        <button className="btn primary" disabled={!text.trim()} onClick={() => act(() => api.lernenVorschlag(s.id, true, text), s.manuell ? "Gemerkt – das stellst du selbst ein" : "Gilt ab jetzt für neue Clips")}><Check size={15} />Übernehmen</button>
      </div>
    </div>
  );
}
