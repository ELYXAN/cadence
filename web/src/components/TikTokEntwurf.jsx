import { Copy, Inbox } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

/** Direkt-Post abgelehnt, weil die App nicht geprüft ist: auf Entwürfe umstellen und diesen Post gleich so schicken. */
export function AlsEntwurf({ post, run, sm }) {
  if (post.platform !== "tiktok" || post.status !== "fehler" || !post.error?.includes("unaudited_client")) return null;
  const send = () => run(async () => { await api.saveSettings({ tiktok: { mode: "inbox" } }); await api.retryPost(post.id, true); }, "Kommt als Entwurf in dein TikTok-Postfach. Das gilt ab jetzt für alle TikTok-Posts.");
  return <button className={`btn primary ${sm ? "sm" : ""}`} onClick={send}><Inbox size={14} />Als Entwurf senden</button>;
}

/** Entwürfe kommen ohne Text an, TikTok nimmt ihn über die Schnittstelle nicht. */
export function TextKopieren({ post, sm }) {
  if (post.platform !== "tiktok" || post.status !== "im tiktok-postfach") return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText((await api.clipTexts(post.job_id, post.clip_id)).tiktok.text); toast("Text kopiert"); } catch { toast("Kopieren ging nicht. Den Text findest du im Clip-Studio unter „Posten“.", "bad"); }
  };
  return <button className={`btn ${sm ? "sm" : ""}`} onClick={copy}><Copy size={14} />Text kopieren</button>;
}
