import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpCircle, AudioLines, Bot, Copy, Cpu, HardDrive, KeyRound, LogIn, Mic, Smartphone, Unplug, Upload } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import { PlatformIcon } from "./Status.jsx";
import MetaAccount from "./MetaAccount.jsx";
import VoiceSettings from "./VoiceSettings.jsx";
import ShortsSettings from "./ShortsSettings.jsx";
import KiSettings from "./KiSettings.jsx";
import GpuSettings from "./GpuSettings.jsx";
import Updates from "./Updates.jsx";
import Speicher from "./Speicher.jsx";
import TikTokHinweis from "./TikTokHinweis.jsx";
import { Voices } from "./Projects.jsx";
import { LONGFORM } from "../umfang.js";

// Einstellungen mit eigener Seitenleiste: Bereiche in Gruppen, je ein Tab (#/einstellungen?bereich=<id>).
// Neue Einstellungen bekommen hier einen eigenen Eintrag statt die Seite zu verlängern. Früher „Konten“ – #/konten leitet hierher.
const NAV = [
  { group: "Veröffentlichen", items: [
    { id: "youtube", label: "YouTube", platform: "youtube" },
    { id: "tiktok", label: "TikTok", platform: "tiktok" },
    { id: "instagram", label: "Instagram", platform: "instagram" },
    { id: "facebook", label: "Facebook", platform: "facebook" },
  ] },
  { group: "Produktion", items: [
    { id: "ki", label: "KI", icon: Bot, hint: "Claude oder ChatGPT" },
    { id: "shorts", label: "Shorts-Standards", icon: Smartphone, hint: "Socials, Animation" },
  ] },
  ...(LONGFORM ? [{ group: "Stimmen", items: [
    { id: "ki-stimme", label: "KI-Stimme", icon: AudioLines, hint: "ElevenLabs" },
    { id: "stimmen", label: "Eigene Stimmen", icon: Mic, hint: "Stimmklon" },
  ] }] : []),
  { group: "App", items: [
    { id: "speicher", label: "Speicher", icon: HardDrive, hint: "Speicherort, Umzug" },
    { id: "grafikkarte", label: "Grafikkarte", icon: Cpu, hint: "Schneller transkribieren" },
    { id: "updates", label: "Updates", icon: ArrowUpCircle, hint: "Neue Versionen" },
  ] },
];
const IDS = NAV.flatMap((g) => g.items.map((i) => i.id));
const ALIAS = { konten: "youtube" };
const initialTab = (q) => {
  const b = ALIAS[q?.bereich] || q?.bereich;
  if (IDS.includes(b)) return b;
  if (q?.tiktok || q?.tiktok_error) return "tiktok";
  return "youtube";
};

const YT_CATEGORIES = [
  ["20", "Gaming"],
  ["22", "Menschen & Blogs"],
  ["24", "Unterhaltung"],
  ["23", "Comedy"],
  ["27", "Bildung"],
  ["28", "Wissenschaft & Technik"],
  ["17", "Sport"],
  ["10", "Musik"],
];

const TT_PRIVACY = {
  PUBLIC_TO_EVERYONE: "Öffentlich",
  MUTUAL_FOLLOW_FRIENDS: "Freunde",
  FOLLOWER_OF_CREATOR: "Follower",
  SELF_ONLY: "Nur ich (privat)",
};

export default function Accounts({ query }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(query?.tiktok_error || query?.meta_error || null);
  const [notice, setNotice] = useState(query?.tiktok === "ok" ? "TikTok ist verbunden." : query?.meta === "ok" ? "Meta ist verbunden. Prüfe unten, ob Instagram und die richtige Facebook-Seite erkannt wurden." : null);
  const [ttKey, setTtKey] = useState("");
  const [ttSecret, setTtSecret] = useState("");
  const [creator, setCreator] = useState(null);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setData(await api.accounts());
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const tiktokConnected = data?.tiktok.connected;
  useEffect(() => {
    if (tiktokConnected) api.tiktokCreator().then(setCreator).catch(() => setCreator(null));
  }, [tiktokConnected]);

  const act = async (fn, okText) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (okText) toast(okText);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };

  const setSetting = (section, key, value) =>
    act(async () => {
      await api.saveSettings({ [section]: { [key]: value } });
    });

  const [tab, setTab] = useState(() => initialTab(query));
  useEffect(() => { if (query?.bereich) setTab(initialTab(query)); }, [query?.bereich]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (id) => {
    setTab(id);
    window.history.replaceState(null, "", `#/einstellungen?bereich=${id}`);
    document.querySelector(".main")?.scrollTo({ top: 0 });
  };

  if (!data) return <div className="page muted">Lade …</div>;
  const { youtube: yt, tiktok: tt, settings } = data;
  const ttOptions = creator?.privacy_level_options || Object.keys(TT_PRIVACY);

  return (
    <div className="page">
      <header className="page-head">
        <h1>Einstellungen</h1>
        <p className="muted">Zugangsdaten bleiben auf diesem PC (Ordner data\secrets).</p>
      </header>
      <div className="settings-layout">
        <nav className="settings-side">
          {NAV.map((g) => (
            <div key={g.group} className="settings-group">
              <div className="settings-group-label">{g.group}</div>
              {g.items.map(({ id, label, platform, icon: Icon, hint }) => {
                const acc = platform && data[platform];
                return (
                  <button key={id} className={`settings-item ${tab === id ? "active" : ""}`} onClick={() => choose(id)}>
                    {platform ? <PlatformIcon platform={platform} size={18} /> : <Icon size={16} />}
                    <span className="settings-item-text">
                      <span>{label}</span>
                      <span className="settings-item-hint">{acc ? (acc.connected ? "verbunden" : "nicht verbunden") : hint}</span>
                    </span>
                    {acc && <span className={`settings-dot ${acc.connected ? "ok" : ""}`} />}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="settings-main">
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      {/* ---------------- YouTube ---------------- */}
      {tab === "youtube" && <section className="card account-card">
        <div className="account-head">
          <PlatformIcon platform="youtube" size={40} />
          <div>
            <h2>YouTube Shorts</h2>
            <div className="muted small">
              {yt.connected ? <>Verbunden{yt.channel ? <> mit <a href={yt.channel_url} target="_blank" rel="noreferrer">{yt.channel}</a></> : ""}</> : yt.configured ? "Eingerichtet, noch nicht verbunden" : "Noch nicht eingerichtet"}
            </div>
          </div>
          <span className={`badge push ${yt.connected ? "ok" : "muted"}`}>{yt.connected ? "Verbunden" : "Nicht verbunden"}</span>
        </div>

        <ol className="setup-steps">
          <li className={yt.configured ? "done" : ""}>
            <strong>Google-Projekt und OAuth-Client anlegen.</strong> In der <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud Console</a> ein Projekt anlegen, die „YouTube Data API v3“ aktivieren, den OAuth-Zustimmungsbildschirm (Typ „Extern“) einrichten und dich selbst als Testnutzer eintragen. Dann unter „Anmeldedaten“ einen OAuth-Client vom Typ <em>Desktop-App</em> erstellen und die JSON-Datei herunterladen.
          </li>
          <li className={yt.configured ? "done" : ""}>
            <strong>JSON-Datei hier hochladen.</strong>{" "}
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files[0] && act(() => api.youtubeClientSecret(e.target.files[0]), "OAuth-Client gespeichert.")} />
            <button className="btn sm" onClick={() => fileRef.current?.click()}><Upload size={14} />{yt.configured ? "Andere Datei wählen" : "Datei wählen"}</button>
          </li>
          <li className={yt.connected ? "done" : ""}>
            <strong>Mit deinem Kanal verbinden.</strong> Es öffnet sich ein Google-Fenster im Browser. Weil die App ungeprüft ist, zeigt Google eine Warnung: „Erweitert“ → „Weiter zu …“.{" "}
            {yt.connecting ? (
              <span className="muted">Warte auf den Login im Browser …</span>
            ) : (
              <button className="btn sm primary" disabled={!yt.configured} onClick={() => act(api.youtubeConnect)}><LogIn size={14} />
                {yt.connected ? "Neu verbinden" : "Verbinden"}
              </button>
            )}
          </li>
        </ol>
        {yt.connect_error && <div className="error-text small">{yt.connect_error}</div>}
        {yt.connected && !yt.can_manage && (
          <div className="hint warn-hint">
            <strong>Bitte einmal „Neu verbinden“.</strong> Cadence braucht eine erweiterte Berechtigung, um bereits bei YouTube
            geplante Videos im Kalender zu verschieben oder den Termin zurückzunehmen (das Video bleibt dann privat).
          </div>
        )}
        {yt.connected && !yt.can_analyze && (
          <div className="hint warn-hint">
            <strong>Für die Analyse einmal „Neu verbinden“.</strong> Vorher in der <a href="https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com" target="_blank" rel="noreferrer">Google Cloud Console</a> die
            „YouTube Analytics API“ aktivieren, dann beim Login alle Häkchen setzen.
          </div>
        )}
        {!yt.connected && yt.configured && (
          <div className="hint">
            <strong>„Zugriff blockiert … Fehler 403: access_denied“?</strong> Deine Google-App ist im Test-Modus und dein
            Konto ist noch nicht freigeschaltet. In der <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Google Cloud Console → Google Auth Platform → Zielgruppe</a> unter
            <em> Testnutzer</em> die Google-Adresse eintragen, mit der du dich anmeldest (das Konto, das den Kanal verwaltet).
            Alternativ dort <em>„App veröffentlichen“</em> (In Produktion) – dann läuft der Login auch nicht nach 7 Tagen ab.
          </div>
        )}
        <div className="hint">Solange die Google-App im Status „Testing“ ist, läuft der Login nach 7 Tagen ab. Dann hier auf „Neu verbinden“ klicken. YouTube erlaubt 100 Uploads pro Tag.</div>

        <div className="form-grid settings">
          <label>
            <span>Sichtbarkeit</span>
            <select value={settings.youtube.privacy} onChange={(e) => setSetting("youtube", "privacy", e.target.value)}>
              <option value="public">Öffentlich</option>
              <option value="unlisted">Nicht gelistet</option>
              <option value="private">Privat</option>
            </select>
          </label>
          <label>
            <span>Kategorie</span>
            <select value={settings.youtube.category_id} onChange={(e) => setSetting("youtube", "category_id", e.target.value)}>
              {YT_CATEGORIES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.youtube.made_for_kids} onChange={(e) => setSetting("youtube", "made_for_kids", e.target.checked)} />
            <span>Speziell für Kinder</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.youtube.notify_subscribers} onChange={(e) => setSetting("youtube", "notify_subscribers", e.target.checked)} />
            <span>Abonnenten benachrichtigen</span>
          </label>
        </div>
        {yt.connected && (
          <button className="btn ghost sm danger" onClick={() => act(api.youtubeDisconnect, "YouTube getrennt.")}><Unplug size={14} />YouTube trennen</button>
        )}
      </section>}

      {/* ---------------- TikTok ---------------- */}
      {tab === "tiktok" && <section className="card account-card">
        <div className="account-head">
          <PlatformIcon platform="tiktok" size={40} />
          <div>
            <h2>TikTok</h2>
            <div className="muted small">
              {tt.connected ? <>Verbunden als <strong>@{tt.username || creator?.creator_username || "?"}</strong></> : tt.configured ? "App eingerichtet, noch nicht verbunden" : "Noch nicht eingerichtet"}
            </div>
          </div>
          <span className={`badge push ${tt.connected ? "ok" : "muted"}`}>{tt.connected ? "Verbunden" : "Nicht verbunden"}</span>
        </div>

        <ol className="setup-steps">
          <li className={tt.configured ? "done" : ""}>
            <strong>TikTok-Entwickler-App anlegen.</strong> Auf <a href="https://developers.tiktok.com/" target="_blank" rel="noreferrer">developers.tiktok.com</a> eine App erstellen (Plattform <em>Desktop</em>), die Produkte „Login Kit“ und „Content Posting API“ hinzufügen und dort „Direct Post“ einschalten. Scopes: <code>user.info.basic</code>, <code>video.publish</code>, <code>video.upload</code>. Als Redirect-URI genau das hier eintragen:
            <div className="copy-row">
              <code>{tt.redirect_uri}</code>
              <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(tt.redirect_uri); toast("Redirect-URI kopiert"); }}><Copy size={14} />Kopieren</button>
            </div>
          </li>
          <li className={tt.configured ? "done" : ""}>
            <strong><KeyRound size={14} className="inline-ico" /> Client Key und Client Secret eintragen.</strong>
            <div className="inline-form">
              <input placeholder={tt.configured ? `Client Key (gespeichert: ${tt.client_key_hint})` : "Client Key"} value={ttKey} onChange={(e) => setTtKey(e.target.value)} />
              <input placeholder="Client Secret" type="password" value={ttSecret} onChange={(e) => setTtSecret(e.target.value)} />
              <button className="btn sm" disabled={!ttKey || !ttSecret} onClick={() => act(async () => { await api.tiktokApp(ttKey, ttSecret); setTtKey(""); setTtSecret(""); }, "TikTok-App gespeichert.")}>Speichern</button>
            </div>
          </li>
          <li className={tt.connected ? "done" : ""}>
            <strong>Mit deinem TikTok-Konto verbinden.</strong>{" "}
            <a className={`btn sm primary ${tt.configured ? "" : "disabled"}`} href={tt.configured ? "/api/accounts/tiktok/login" : undefined}><LogIn size={14} />
              {tt.connected ? "Neu verbinden" : "Verbinden"}
            </a>
          </li>
        </ol>
        {tt.connected ? <TikTokHinweis settings={settings.tiktok} link={false} />
          : <div className="hint">Bis TikTok deine App geprüft hat (Audit), gehen Direkt-Posts nur mit „Nur ich“ und nur, solange dein TikTok-Konto auf „privat“ steht. Für ein öffentliches Konto nimm „Als Entwurf ins TikTok-Postfach“.</div>}
        <p className="muted small">TikTok kennt keine Termine: Zum geplanten Zeitpunkt müssen PC und Cadence laufen.</p>

        <div className="form-grid settings">
          <label>
            <span>Art des Uploads</span>
            <select value={settings.tiktok.mode} onChange={(e) => setSetting("tiktok", "mode", e.target.value)}>
              <option value="direct">Direkt veröffentlichen</option>
              <option value="inbox">Als Entwurf ins TikTok-Postfach (du postest in der App)</option>
            </select>
          </label>
          <label>
            <span>Sichtbarkeit (Direkt-Post)</span>
            <select value={settings.tiktok.privacy} onChange={(e) => setSetting("tiktok", "privacy", e.target.value)}>
              {ttOptions.map((o) => <option key={o} value={o}>{TT_PRIVACY[o] || o}</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.tiktok.disable_comment} onChange={(e) => setSetting("tiktok", "disable_comment", e.target.checked)} />
            <span>Kommentare deaktivieren</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.tiktok.is_aigc} onChange={(e) => setSetting("tiktok", "is_aigc", e.target.checked)} />
            <span>Als KI-generiert kennzeichnen</span>
          </label>
        </div>
        {tt.connected && (
          <button className="btn ghost sm danger" onClick={() => act(api.tiktokDisconnect, "TikTok getrennt.")}><Unplug size={14} />TikTok trennen</button>
        )}
      </section>}

      {(tab === "instagram" || tab === "facebook") && data[tab] && <MetaAccount key={tab} platform={tab} acc={data[tab]} settings={settings[tab]} act={act} setSetting={setSetting} />}

      {tab === "shorts" && <ShortsSettings data={data} onReload={load} />}
      {LONGFORM && tab === "ki-stimme" && <VoiceSettings data={data} onReload={load} />}
      {LONGFORM && tab === "stimmen" && <Voices />}
      {tab === "ki" && <KiSettings />}
      {tab === "grafikkarte" && <GpuSettings />}
      {tab === "speicher" && <Speicher />}
      {tab === "updates" && <Updates />}
        </div>
      </div>
    </div>
  );
}
