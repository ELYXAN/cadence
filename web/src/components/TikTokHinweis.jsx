import { useEffect, useState } from "react";
import { api } from "../api.js";

/** Was beim Posten auf TikTok zu beachten ist, passend zu Einstellung und Konto. Sagt vor dem Einplanen, was TikTok sonst erst zum Termin ablehnt. */
export default function TikTokHinweis({ settings, link = true }) {
  const [creator, setCreator] = useState(null);
  const [error, setError] = useState(null);
  const direct = settings.mode !== "inbox";
  useEffect(() => {
    if (!direct) return undefined;
    let alive = true;
    setError(null);
    api.tiktokCreator().then((c) => alive && setCreator(c)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [direct]);

  if (!direct) return <p className="muted small">TikTok: Der Short kommt als Entwurf ins Postfach deiner TikTok-App. Dort fügst du den Text ein und veröffentlichst.</p>;
  if (error) return <div className="hint warn-hint">{error}</div>;
  const options = creator?.privacy_level_options || [];
  if (creator && options.length && !options.includes(settings.privacy))
    return <div className="hint warn-hint">TikTok erlaubt die eingestellte Sichtbarkeit für dein Konto nicht. {link && <a className="link inline" href="#/einstellungen?bereich=tiktok">Sichtbarkeit ändern</a>}</div>;
  if (settings.privacy === "SELF_ONLY" && options.includes("PUBLIC_TO_EVERYONE"))
    return (
      <div className="hint warn-hint">
        Dein TikTok-Konto ist öffentlich, und von ungeprüften Apps nimmt TikTok dann keine Direkt-Posts an. Stell den Upload auf „Als Entwurf ins TikTok-Postfach“,
        dann veröffentlichst du mit wenigen Klicks in der TikTok-App, auch öffentlich. {link && <a className="link inline" href="#/einstellungen?bereich=tiktok">Zu den TikTok-Einstellungen</a>}
      </div>
    );
  return settings.privacy === "SELF_ONLY" ? <p className="muted small">TikTok: nur für dich sichtbar.</p> : null;
}
