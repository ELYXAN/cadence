import { useState } from "react";
import { Copy, KeyRound, LogIn, Unplug } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import { PLATFORM_NAME, PlatformIcon } from "./Status.jsx";

const PERMISSIONS = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish"];

/** Instagram und Facebook laufen über dieselbe Meta-App und denselben Login. Beide Reiter zeigen dieselbe Einrichtung. */
export default function MetaAccount({ platform, acc, settings, act, setSetting }) {
  const [appId, setAppId] = useState("");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const insta = platform === "instagram";
  const name = PLATFORM_NAME[platform];
  const loggedIn = !!acc.page_id;
  const copy = (text, what) => { navigator.clipboard?.writeText(text); toast(`${what} kopiert`); };

  return (
    <section className="card account-card">
      <div className="account-head">
        <PlatformIcon platform={platform} size={40} />
        <div>
          <h2>{name} Reels</h2>
          <div className="muted small">
            {acc.connected ? <>Verbunden {insta ? <>als <strong>@{acc.username}</strong></> : <>mit der Seite <strong>{acc.page}</strong></>}</>
              : loggedIn ? `Meta ist verbunden, ${name} noch nicht` : acc.configured ? "App eingerichtet, noch nicht verbunden" : "Noch nicht eingerichtet"}
          </div>
        </div>
        <span className={`badge push ${acc.connected ? "ok" : "muted"}`}>{acc.connected ? "Verbunden" : "Nicht verbunden"}</span>
      </div>

      <div className="hint">Instagram und Facebook gehören beide zu Meta: Du richtest das hier <strong>einmal für beide</strong> ein. Du brauchst eine Facebook-<strong>Seite</strong> (ein privates Profil geht nicht). Für Instagram brauchst du ein <strong>Profikonto</strong> (Creator oder Business), das mit dieser Seite verknüpft ist.</div>

      {loggedIn && insta && !acc.username && (
        <div className="hint warn-hint"><strong>Kein Instagram-Profikonto gefunden.</strong> Mit der Seite „{acc.page}“ ist keins verknüpft. Stell Instagram auf ein Profikonto um, verknüpfe es mit der Seite und klick dann auf „Neu verbinden“.</div>
      )}
      {loggedIn && acc.missing.length > 0 && (
        <div className="hint warn-hint"><strong>Es fehlen Berechtigungen:</strong> {acc.missing.join(", ")}. Füge sie in der Meta-App hinzu und klick auf „Neu verbinden“.</div>
      )}

      <ol className="setup-steps">
        <li className={acc.configured ? "done" : ""}>
          <strong>Meta-App anlegen.</strong> Auf <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">developers.facebook.com</a> eine App vom Typ <em>Business</em> erstellen, „Facebook Login for Business“ hinzufügen und diese Berechtigungen aufnehmen:
          <div className="copy-row">
            <code>{PERMISSIONS.join(", ")}</code>
            <button className="btn ghost sm" onClick={() => copy(PERMISSIONS.join(","), "Berechtigungen")}><Copy size={14} />Kopieren</button>
          </div>
          Falls Meta nach einer Weiterleitungs-Adresse (OAuth-Redirect-URI) fragt:
          <div className="copy-row">
            <code>{acc.redirect_uri}</code>
            <button className="btn ghost sm" onClick={() => copy(acc.redirect_uri, "Adresse")}><Copy size={14} />Kopieren</button>
          </div>
        </li>
        <li className={acc.configured ? "done" : ""}>
          <strong><KeyRound size={14} className="inline-ico" /> App-ID und App-Geheimcode eintragen.</strong> Beides steht in der Meta-App unter „App-Einstellungen → Allgemeines“.
          <div className="inline-form">
            <input placeholder={acc.configured ? `App-ID (gespeichert: ${acc.app_id})` : "App-ID"} value={appId} onChange={(e) => setAppId(e.target.value)} />
            <input placeholder="App-Geheimcode" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <button className="btn sm" disabled={!appId || !secret} onClick={() => act(async () => { await api.metaApp(appId, secret); setAppId(""); setSecret(""); }, "Meta-App gespeichert.")}>Speichern</button>
          </div>
        </li>
        <li className={loggedIn ? "done" : ""}>
          <strong>Mit Facebook anmelden</strong> und dabei die Seite{insta ? " und das Instagram-Konto" : ""} auswählen. Die App muss dafür noch im Entwicklungsmodus sein.{" "}
          <a className={`btn sm primary ${acc.configured ? "" : "disabled"}`} href={acc.configured ? "/api/accounts/meta/login" : undefined}><LogIn size={14} />{loggedIn ? "Neu verbinden" : "Verbinden"}</a>
          <details className="meta-alt">
            <summary className="muted small">Login klappt nicht? Zugangsschlüssel von Hand einfügen</summary>
            <p className="muted small">Im <a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noreferrer">Graph API Explorer</a> deine App und die Berechtigungen oben auswählen, „Generate Access Token“ klicken und den Schlüssel hier einfügen.</p>
            <div className="inline-form">
              <input placeholder="Zugangsschlüssel" type="password" value={token} onChange={(e) => setToken(e.target.value)} />
              <button className="btn sm" disabled={!token || !acc.configured} onClick={() => act(async () => { await api.metaToken(token); setToken(""); }, "Meta ist verbunden.")}>Verbinden</button>
            </div>
          </details>
        </li>
        <li>
          <strong>App auf „Live“ stellen.</strong> Erst nach dem Verbinden. Solange die App im Entwicklungsmodus ist, sehen laut Meta nur du und andere mit einer Rolle in der App die Posts. Meta verlangt dafür einen Link zu einer Datenschutzerklärung. Eine App-Prüfung brauchst du für deine eigenen Konten nicht.
        </li>
      </ol>

      <div className="hint">{insta ? "Reels dürfen 3 Sekunden bis 15 Minuten lang sein." : "Facebook-Reels dürfen über die Schnittstelle höchstens 90 Sekunden lang sein."} Cadence lädt zum Termin hoch: PC und Cadence müssen dann laufen. Reels sind sofort öffentlich.</div>

      <div className="form-grid settings">
        {acc.pages.length > 0 && (
          <label>
            <span>Facebook-Seite</span>
            <select value={acc.page_id} onChange={(e) => act(() => api.metaPage(e.target.value), "Seite gewechselt.")}>
              {acc.pages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.instagram ? ` (Instagram: @${p.instagram})` : ""}</option>)}
            </select>
          </label>
        )}
        {insta && (
          <label className="check">
            <input type="checkbox" checked={settings.share_to_feed} onChange={(e) => setSetting("instagram", "share_to_feed", e.target.checked)} />
            <span>Auch im Feed zeigen</span>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={settings.is_ai_generated} onChange={(e) => setSetting(platform, "is_ai_generated", e.target.checked)} />
          <span>Als KI-generiert kennzeichnen</span>
        </label>
      </div>
      {loggedIn && (
        <button className="btn ghost sm danger" onClick={() => act(api.metaDisconnect, "Instagram und Facebook getrennt.")}><Unplug size={14} />Instagram und Facebook trennen</button>
      )}
    </section>
  );
}
