import { useEffect, useState } from "react";
import { Download, KeyRound, Loader2, RefreshCw, Scissors } from "lucide-react";
import { api } from "../api.js";
import { isLoading, startDownload, useDownloads } from "../downloads.js";
import { useSessionState } from "../persist.js";
import DownloadState from "./DownloadState.jsx";
import { toast } from "../toast.js";

const fmtDur = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")} h` : `${m} min`;
};
const fmtDay = (t) => new Date(t * 1000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
const isVod = (s) => /twitch\.tv\/(videos|[^/]+\/v(ideo)?)\/\d+/i.test(s);

/** Letzte Streams eines Twitch-Kanals → VOD laden → Clip-Suche startet von selbst (downloads.js, auch ohne diese Seite). */
export default function TwitchImport() {
  const [input, setInput] = useSessionState("newjob:tw-input", "");
  const [account, setAccount] = useState(undefined); // undefined = lädt noch, null = nicht angemeldet
  const [vods, setVods] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [quality, setQuality] = useSessionState("newjob:tw-quality", "best");
  const [rights, setRights] = useSessionState("newjob:tw-rights", false);
  const dl = useDownloads().items.find((d) => d.art === "twitch");
  const [login, setLogin] = useState(false);

  const list = async (kanal) => {
    if (!kanal.trim() || isVod(kanal)) return;
    setLoading(true);
    setError(null);
    try {
      const v = await api.twitchVods(kanal);
      setVods(v);
      if (!v.length) setError("Keine gespeicherten Streams gefunden. Stimmt der Kanalname, und werden VODs auf Twitch gespeichert?");
    } catch (e) {
      setVods(null);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.twitch().then((d) => {
      setAccount(d.konto);
      const kanal = input || d.kanal;
      if (!input) setInput(kanal);
      list(kanal);
    }).catch((e) => setError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (url) => {
    setError(null);
    try {
      await startDownload("twitch", url, quality, rights);
    } catch (e) {
      setError(e.message);
    }
  };
  const running = isLoading(dl), failed = dl?.status === "fehler" ? dl.error : null;

  return (
    <div className="yt-download">
      <form className="yt-input" onSubmit={(e) => { e.preventDefault(); list(input); }}>
        <span className="muted small">Kanal</span>
        <input placeholder="Twitch-Kanal oder Link zu einem VOD" value={input} onChange={(e) => setInput(e.target.value)} />
        {loading ? <Loader2 size={16} className="spin" />
          : !isVod(input) && <button type="submit" className="btn sm ghost" disabled={!input.trim()}><RefreshCw size={13} />Streams laden</button>}
      </form>

      {account !== undefined && (
        <div className="row-between">
          <span className="muted small">{account ? `Angemeldet als ${account}` : "Nicht angemeldet: Es gehen nur VODs, die jeder ansehen darf."}</span>
          {account
            ? <button className="btn sm ghost" onClick={() => api.twitchLogout().then(() => setAccount(null)).catch((e) => toast(e.message, "bad"))}>Abmelden</button>
            : <button className="btn sm ghost" onClick={() => setLogin(!login)}><KeyRound size={13} />Für Abo-VODs anmelden</button>}
        </div>
      )}
      {login && !account && <Login onDone={(name) => { setAccount(name); setLogin(false); setError(null); toast(`Angemeldet als ${name}`); }} />}

      {(error || failed) && !running && <div className="banner error">{error || failed}</div>}

      {running ? (
        <DownloadState dl={dl} hint="Danach startet die Clip-Suche von selbst, auch wenn du woanders bist." />
      ) : (vods?.length > 0 || isVod(input)) && (
        <>
          <label className="switch-row compact">
            <input type="checkbox" className="switch" checked={rights} onChange={(e) => setRights(e.target.checked)} />
            <span><strong>Ich darf diese Streams verwenden</strong><span className="muted small block">Eigener Kanal oder Erlaubnis des Streamers</span></span>
          </label>
          <label className="field compact"><span>Qualität</span>
            <select value={quality} onChange={(e) => setQuality(e.target.value)}>
              <option value="best">Beste verfügbare (empfohlen)</option>
              <option value="1080">Höchstens 1080p</option>
            </select></label>
          {isVod(input) ? (
            <button className="btn primary sm" style={{ alignSelf: "flex-start" }} disabled={!rights} onClick={() => start(input)}><Download size={15} />VOD laden und Clips suchen</button>
          ) : (
            <div className="vod-list">
              {vods.map((v) => (
                <div key={v.id} className="vod">
                  <span className="vod-pic" style={v.thumbnail ? { backgroundImage: `url("${v.thumbnail}")` } : undefined} />
                  <span className="vod-text">
                    <strong className="ellipsis" title={v.title}>{v.title}</strong>
                    <span className="muted small">{[v.started && fmtDay(v.started), v.duration && fmtDur(v.duration), v.live && "läuft noch oder gerade beendet", v.path && !v.job && "schon geladen"].filter(Boolean).join(" · ")}</span>
                  </span>
                  {v.job ? <a className="btn sm ghost" href={`#/job/${encodeURIComponent(v.job)}`}>Schon importiert</a>
                    : <button className="btn sm" disabled={!rights} title={rights ? undefined : "Bitte zuerst oben bestätigen, dass du die Streams verwenden darfst"} onClick={() => start(v.url)}>
                      {v.path ? <Scissors size={14} /> : <Download size={14} />}{v.path ? "Clips suchen" : "Importieren"}</button>}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <p className="muted small">Stellen, die Twitch wegen Musik stummgeschaltet hat, sind auch im Import stumm.</p>
    </div>
  );
}

function Login({ onDone }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { onDone((await api.twitchLogin(token)).konto); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="twitch-login" onSubmit={save}>
      <ol className="small">
        <li>Im Browser auf twitch.tv anmelden, mit dem Konto des Streamers oder einem Konto mit Abo.</li>
        <li>Dort F12 drücken: in Firefox „Web-Speicher“, in Chrome „Application“ bzw. „Anwendung“, dann Cookies → https://www.twitch.tv.</li>
        <li>Den Wert von <strong>auth-token</strong> kopieren und hier einfügen.</li>
      </ol>
      <p className="small warn-text">Das Token ist so viel wert wie ein Passwort. Gib es niemandem weiter. Cadence speichert es nur auf diesem PC und schickt es nur an Twitch.</p>
      <div className="yt-input"><KeyRound size={16} />
        <input type="password" autoComplete="off" placeholder="auth-token" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="btn sm primary" disabled={!token.trim() || busy}>{busy ? "Prüfe …" : "Anmelden"}</button>
      </div>
      {error && <div className="banner error">{error}</div>}
    </form>
  );
}
