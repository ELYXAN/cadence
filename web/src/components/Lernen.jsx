import { useCallback, useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, CircleAlert, RefreshCw, Sparkles } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import Auswertung from "./analyse/Auswertung.jsx";
import Fortschritt from "./analyse/Fortschritt.jsx";
import Gelernt from "./analyse/Gelernt.jsx";
import Uebersicht from "./analyse/Uebersicht.jsx";
import Videos from "./analyse/Videos.jsx";

// Analyse: Dashboard über den eigenen YouTube-Kanal, KI-Auswertung und gelernte Regeln (cadence/lernen.py, kanalcheck.py)

export default function Lernen() {
  const [d, setD] = useState(null);
  const [zahlen, setZahlen] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("uebersicht");
  const [focus, setFocus] = useState(null);
  const running = d?.status?.running;
  const was = useRef(null);

  const load = useCallback(() => api.lernen().then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => { // solange etwas läuft, nur den kleinen Status holen
    if (!running) { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }
    const t = setInterval(() => api.lernenStatus().then((s) => (s.running ? setD((x) => ({ ...x, status: s })) : load())).catch(() => {}), 800);
    return () => clearInterval(t);
  }, [load, running]);
  useEffect(() => { if (d?.synced_at) api.lernenDashboard().then(setZahlen).catch((e) => setError(e.message)); }, [d?.synced_at]);
  useEffect(() => {
    if (was.current && !running && d && !d.status.error) toast(was.current === "sync" ? "Zahlen sind aktuell" : "Dein Kanal ist ausgewertet");
    was.current = running;
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn, ok) => {
    try { setD(await fn()); if (ok) toast(ok); } catch (e) { toast(e.message, "bad"); }
  };
  const start = () => act(() => api.lernenStart("kanal"));
  const show = (id) => { setFocus(null); setTab("videos"); setTimeout(() => setFocus(id)); };

  if (!d) return <div className="page">{error ? <div className="banner error">{error}</div> : <div className="skeleton hero-skeleton" />}</div>;
  if (!d.kurven) return <div className="page"><div className="banner error"><CircleAlert size={15} />Cadence wurde aktualisiert. Bitte einmal neu starten, dann ist das neue Dashboard da.</div></div>;
  const ready = d.verbunden && d.erlaubt, active = d.regeln.filter((r) => r.aktiv).length, data = ready && zahlen?.tage && d.videos.length > 0;
  const tabs = [["uebersicht", "Übersicht"], ["videos", "Videos"], ["ki", "KI-Auswertung", d.vorschlaege.length], ["gelernt", "Gelernt", active]];

  return (
    <div className="page">
      <header className="page-head an-head">
        <h1>Analyse</h1><p className="ellipsis">Was auf deinem Kanal funktioniert und was Cadence daraus lernt.</p>
        {ready && d.synced_at && (
          <div className="ln-btns">
            <button className="icon-btn" disabled={!!running} onClick={() => act(() => api.lernenStart("sync"))} title={`Zahlen aktualisieren (Stand ${new Date(d.synced_at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })})`} aria-label="Zahlen aktualisieren"><RefreshCw size={15} className={running === "sync" ? "spin" : ""} /></button>
            <button className={`btn ${d.bericht ? "" : "primary"}`} disabled={!!running} onClick={start}><Sparkles size={15} />Kanal auswerten</button>
          </div>
        )}
      </header>

      {(d.status.error || error) && <div className="banner error"><CircleAlert size={15} />{d.status.error || error}</div>}
      {!ready && <Setup d={d} />}
      {running && <Fortschritt s={d.status} />}
      {ready && !running && !data && (d.synced_at && !d.videos.length && zahlen !== null
        ? <div className="empty"><ChartNoAxesCombined size={28} /><div>Auf „{d.kanal?.title}“ gibt es noch keine öffentlichen Videos oder Shorts.{d.streams > 0 && " Livestreams zählen hier nicht mit."}</div></div>
        : <div className="empty"><ChartNoAxesCombined size={28} />
            <div>Cadence sieht sich alles an, was schon auf deinem Kanal ist: Videos, Shorts und deine Zuschauer.<br />Danach weißt du, was funktioniert hat und was dich bremst.</div>
            <button className="btn primary" onClick={start}><Sparkles size={15} />Kanal auswerten</button></div>)}

      {(data || active > 0) && (
        <>
          <div className="segmented an-tabs">
            {tabs.map(([id, l, n]) => <button key={id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); setFocus(null); }}>{l}{n > 0 && <span className="count">{n}</span>}</button>)}
          </div>
          {tab === "uebersicht" && data && <Uebersicht d={d} z={zahlen} show={show} toReport={() => setTab("ki")} toRules={() => setTab("gelernt")} start={start} />}
          {tab === "videos" && data && <Videos d={d} focus={focus} show={show} />}
          {tab === "ki" && data && <Auswertung d={d} act={act} start={start} show={show} />}
          {tab === "gelernt" && <Gelernt d={d} act={act} reload={load} />}
        </>
      )}
    </div>
  );
}

function Setup({ d }) {
  return (
    <div className="card ln-setup">
      <strong>{d.verbunden ? "Es fehlt noch die Erlaubnis für deine Statistiken" : "Zuerst deinen YouTube-Kanal verbinden"}</strong>
      <ol>
        <li>In der <a className="link inline" href="https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com" target="_blank" rel="noreferrer">Google Cloud Console</a> im selben Projekt die „YouTube Analytics API“ aktivieren.</li>
        <li>Unter <a className="link inline" href="#/einstellungen?bereich=youtube">Einstellungen → YouTube</a> auf „{d.verbunden ? "Neu verbinden" : "Verbinden"}“ klicken, den richtigen Kanal wählen und alle Häkchen setzen.</li>
        <li>Hier auf „Kanal auswerten“ klicken. Die Zahlen aktualisieren sich danach einmal am Tag von selbst, solange Cadence läuft.</li>
      </ol>
      <p className="muted small">Jeder Kanal wird getrennt ausgewertet, ein Testkanal verfälscht also nichts.</p>
    </div>
  );
}
