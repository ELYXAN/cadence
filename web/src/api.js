// Kleine Hülle um die REST-API des Python-Backends.
import { report } from "./browserlog.js";

async function request(method, url, body) {
  const slow = method === "GET" && setTimeout(() => report(`Keine Antwort seit 15 s: ${url.split("?")[0]}`), 15000);
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).finally(() => clearTimeout(slow));
  if (res.ok && !(res.headers.get("content-type") || "").includes("json")) {
    // Server liefert die Seite statt Daten: läuft noch eine ältere Version
    throw new Error("Der laufende Server ist veraltet – bitte Cadence neu starten.");
  }
  if (res.headers.get("x-speicher")) window.dispatchEvent(new Event("speicher-gesperrt")); // Umzug läuft oder Festplatte fehlt: SpeicherSperre übernimmt
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const data = await res.json();
      detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      /* keine JSON-Antwort */
    }
    throw new Error(detail);
  }
  return res.json();
}

async function uploadImage(url, file) {
  // Header erlauben nur Latin-1: Umlaute/Emojis im Dateinamen ersetzen (der Server vergibt ohnehin einen eigenen Namen)
  const res = await fetch(url, { method: "POST", headers: { "X-Filename": file.name.replace(/[^\x20-\x7e]/g, "_") }, body: file });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Upload fehlgeschlagen");
  return res.json();
}

export const api = {
  log: (nach, details) => request("GET", `/api/log?nach=${nach}${details ? "&details=true" : ""}`),
  config: () => request("GET", "/api/config"),
  jobs: () => request("GET", "/api/jobs"),
  job: (id) => request("GET", `/api/jobs/${encodeURIComponent(id)}`),
  createJob: (data) => request("POST", "/api/jobs", data),
  deleteJob: (id) => request("DELETE", `/api/jobs/${encodeURIComponent(id)}`),
  cancelJobs: (ids = null) => request("POST", "/api/abbrechen", { ids }),
  restart: (id) => request("POST", `/api/jobs/${encodeURIComponent(id)}/restart`),
  setJobStyle: (id, style_id) => request("PATCH", `/api/jobs/${encodeURIComponent(id)}`, { style_id }),
  takeReserve: (id, min) => request("POST", `/api/jobs/${encodeURIComponent(id)}/reserve?min_score=${min}`),
  resuggest: (id) => request("POST", `/api/jobs/${encodeURIComponent(id)}/suggest`),
  render: (id, clipIds = null) => request("POST", `/api/jobs/${encodeURIComponent(id)}/render`, { clip_ids: clipIds }),
  chooseClips: (id, clipIds) => request("POST", `/api/jobs/${encodeURIComponent(id)}/auswahl`, { clip_ids: clipIds }),
  automate: (id, clipIds = null) => request("POST", `/api/jobs/${encodeURIComponent(id)}/auto`, { clip_ids: clipIds }),
  suggestBroll: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/broll/suggest`),
  suggestCut: (id, clipId, onlyOverlays) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/feinschnitt${onlyOverlays ? "?nur_einblendungen=true" : ""}`),
  checkShort: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/kontrolle`),
  waveform: (id, clipId, range) => request("GET", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/tonspur${range ? `?von=${range[0]}&bis=${range[1]}` : ""}`),
  findFillers: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/fueller`),
  suggestImages: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/broll/suggest?bilder=true`),
  trimBrollImage: (path) => request("POST", "/api/broll/bild/rand", { path }),
  uploadBrollImage: (file) => uploadImage("/api/broll/bild", file),
  suggestTags: (id, clipId, neu) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/tags/suggest${neu ? "?neu=true" : ""}`),
  suggestTexts: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/texte/suggest`),
  corrections: (id, clipId) => request("GET", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/corrections`),
  checkCorrections: (id, clipId) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/corrections/check`),
  addCorrection: (id, clipId, falsch, richtig, stelle = null) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/corrections`, { falsch, richtig, stelle }),
  removeCorrection: (id, clipId, itemId) => request("DELETE", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/corrections/${itemId}`),
  clipWords: (id, clipId) => request("GET", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/words`),
  sentences: (id, start, end) => request("GET", `/api/jobs/${encodeURIComponent(id)}/sentences?start=${start}&end=${end}`),
  preview: (id, clipId) => request("GET", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/preview`),
  setJobLook: (id, patch) => request("PATCH", `/api/jobs/${encodeURIComponent(id)}/look`, patch),
  setClipLook: (id, clipId, patch) => request("PATCH", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/look`, patch),
  setJobMask: (id, body) => request("POST", `/api/jobs/${encodeURIComponent(id)}/mask`, body),
  editClipMask: (id, clipId, body) => request("PUT", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/mask`, body),
  saveClipMaskTemplate: (id, clipId, body) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/mask/template`, body),
  uploadClipMaskAsset: (id, clipId, file) => uploadImage(`/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/mask/assets`, file),
  setClipMask: (id, clipId, body) => request("POST", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}/mask`, body),
  updateClip: (id, clipId, patch) => request("PATCH", `/api/jobs/${encodeURIComponent(id)}/clips/${clipId}`, patch),
  ytInfo: (url) => request("POST", "/api/download/info", { url }),
  ytDownload: (url, quality, rights) => request("POST", "/api/download", { url, quality, rights }),
  brollSearch: (query) => request("POST", "/api/broll/search", { query }),
  brollDownload: (url, start, end) => request("POST", "/api/broll/download", { url, start, end, freigabe: true }),
  ki: () => request("GET", "/api/ki"),
  kiReady: () => request("GET", "/api/ki/bereit"),
  kiSetup: (name) => request("POST", `/api/ki/${name}/einrichten`),
  gpu: () => request("GET", "/api/gpu"),
  gpuDownload: () => request("POST", "/api/gpu/download"),
  speicher: () => request("GET", "/api/speicher"),
  speicherKurz: () => request("GET", "/api/speicher/kurz"),
  speicherPruefen: (ordner) => request("POST", "/api/speicher/pruefen", { ordner }),
  speicherUmziehen: (ordner) => request("POST", "/api/speicher/umziehen", { ordner }),
  speicherAbbrechen: () => request("POST", "/api/speicher/abbrechen"),
  speicherAufraeumen: () => request("POST", "/api/speicher/aufraeumen"),
  speicherStandard: () => request("POST", "/api/speicher/standard"),
  speicherNeustart: () => request("POST", "/api/speicher/neustart"),
  speicherVideoLoeschen: (datei) => request("POST", "/api/speicher/video/loeschen", { datei }),
  update: (suchen) => request("GET", `/api/update${suchen ? "?suchen=true" : ""}`),
  updateDownload: () => request("POST", "/api/update/download"),
  updateInstall: () => request("POST", "/api/update/install"),
  patchInstall: () => request("POST", "/api/patch/install"),
  patchBack: () => request("POST", "/api/patch/zurueck"),
  updateToken: (token) => request("PUT", "/api/update/token", { token }),
  twitch: () => request("GET", "/api/twitch"),
  twitchVods: (kanal) => request("GET", `/api/twitch/vods?kanal=${encodeURIComponent(kanal)}`),
  twitchLogin: (token) => request("PUT", "/api/twitch/login", { token }),
  twitchLogout: () => request("DELETE", "/api/twitch/login"),
  downloads: () => request("GET", "/api/downloads"),
  ytStatus: (id) => request("GET", `/api/download/${id}`),
  probe: (path) => request("GET", `/api/probe?path=${encodeURIComponent(path)}`),
  browse: (path, audio = false, images = false) => request("GET", `/api/browse?${path ? `path=${encodeURIComponent(path)}&` : ""}${audio ? "audio=true&" : ""}${images ? "images=true" : ""}`),

  lernen: () => request("GET", "/api/lernen"),
  lernenStatus: () => request("GET", "/api/lernen/status"),
  lernenVideo: (id) => request("GET", `/api/lernen/video/${encodeURIComponent(id)}`),
  lernenDashboard: () => request("GET", "/api/lernen/dashboard"),
  lernenStart: (what) => request("POST", `/api/lernen/${what}`),
  lernenVorschlag: (id, uebernehmen, text) => request("POST", `/api/lernen/vorschlaege/${id}`, { uebernehmen, text }),
  lernenRegel: (id, body) => request("PATCH", `/api/lernen/regeln/${id}`, body),
  lernenRegelWeg: (id) => request("DELETE", `/api/lernen/regeln/${id}`),
  folge: (jobId) => request("GET", `/api/jobs/${encodeURIComponent(jobId)}/folge`),
  setFolge: (jobId, data) => request("PUT", `/api/jobs/${encodeURIComponent(jobId)}/folge`, data),
  folgen: () => request("GET", "/api/youtube/folgen"),
  linkedPost: (id, fertig) => request("POST", `/api/posts/${id}/verknuepft`, { fertig }),
  clipTexts: (jobId, clipId) => request("GET", `/api/jobs/${encodeURIComponent(jobId)}/clips/${clipId}/texte`),
  accounts: () => request("GET", "/api/accounts"),
  saveSettings: (patch) => request("PUT", "/api/settings", patch),
  youtubeConnect: () => request("POST", "/api/accounts/youtube/connect"),
  youtubeDisconnect: () => request("POST", "/api/accounts/youtube/disconnect"),
  youtubeClientSecret: async (file) => {
    const res = await fetch("/api/accounts/youtube/client-secret", { method: "POST", body: await file.text() });
    if (!res.ok) throw new Error((await res.json()).detail || "Fehler");
    return res.json();
  },
  tiktokApp: (client_key, client_secret) => request("PUT", "/api/accounts/tiktok/app", { client_key, client_secret }),
  tiktokCreator: () => request("GET", "/api/accounts/tiktok/creator"),
  metaApp: (app_id, app_secret) => request("PUT", "/api/accounts/meta/app", { app_id, app_secret }),
  metaToken: (token) => request("POST", "/api/accounts/meta/token", { token }),
  metaPage: (page_id) => request("PUT", "/api/accounts/meta/page", { page_id }),
  metaDisconnect: () => request("POST", "/api/accounts/meta/disconnect"),
  tiktokDisconnect: () => request("POST", "/api/accounts/tiktok/disconnect"),

  masks: () => request("GET", "/api/masks"),
  mask: (id) => request("GET", `/api/masks/${id}`),
  createMask: (name, copy_from = null) => request("POST", "/api/masks", { name, copy_from }),
  updateMask: (id, data) => request("PUT", `/api/masks/${id}`, data),
  deleteMask: (id) => request("DELETE", `/api/masks/${id}`),
  maskSourceInfo: (path) => request("GET", `/api/masks/source-info?path=${encodeURIComponent(path)}`),
  maskFacecam: (path, t) => request("GET", `/api/masks/facecam?path=${encodeURIComponent(path)}&t=${t}`),
  uploadMaskAsset: (id, file) => uploadImage(`/api/masks/${id}/assets`, file),
  maskPreview: async (id, mask, path, t) => {
    const res = await fetch(`/api/masks/${id}/preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mask, path, t }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Vorschau fehlgeschlagen");
    return URL.createObjectURL(await res.blob());
  },
  youtubeApiKey: (key) => request("PUT", "/api/accounts/youtube-api-key", { key }),
  styles: () => request("GET", "/api/styles"),
  style: (id) => request("GET", `/api/styles/${id}`),
  createStyle: (name, format = "shorts") => request("POST", "/api/styles", { name, format }),
  updateStyle: (id, patch) => request("PUT", `/api/styles/${id}`, patch),
  deleteStyle: (id) => request("DELETE", `/api/styles/${id}`),
  addStyleChannel: (id, channel) => request("POST", `/api/styles/${id}/channels`, { channel }),
  removeStyleChannel: (id, channelId) => request("DELETE", `/api/styles/${id}/channels/${channelId}`),
  setStyleFolder: (id, path, max_videos = 12) => request("PUT", `/api/styles/${id}/folder`, { path, max_videos }),
  analyzeStyle: (id) => request("POST", `/api/styles/${id}/analyze`),
  defaultStyle: (id, kind = "shorts") => request("POST", `/api/styles/${id}/default?kind=${kind}`),

  references: () => request("GET", "/api/references"),
  reference: (id) => request("GET", `/api/references/${id}`),
  createReference: (data) => request("POST", "/api/references", data),
  updateReference: (id, patch) => request("PATCH", `/api/references/${id}`, patch),
  deleteReference: (id) => request("DELETE", `/api/references/${id}`),
  suggestReference: (id) => request("POST", `/api/references/${id}/suggest`),
  addReferenceLinks: (id, links) => request("POST", `/api/references/${id}/links`, { links }),
  mergeReferences: (id, sources) => request("POST", `/api/references/${id}/merge`, { sources }),
  addReferenceImage: async (id, file) => {
    const res = await fetch(`/api/references/${id}/images`, { method: "POST", headers: { "X-Filename": file.name || "screenshot.png" }, body: file });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Bild konnte nicht gespeichert werden");
    return res.json();
  },

  projects: () => request("GET", "/api/projects"),
  project: (id) => request("GET", `/api/projects/${id}`),
  createProject: (data) => request("POST", "/api/projects", data),
  updateProject: (id, patch) => request("PATCH", `/api/projects/${id}`, patch),
  regenerateScript: (id) => request("POST", `/api/projects/${id}/script`),
  produceProject: (id) => request("POST", `/api/projects/${id}/produce`),
  planScenes: (id) => request("POST", `/api/projects/${id}/scenes`),
  projectFeedback: (id, bereich, punkte) => request("POST", `/api/projects/${id}/feedback`, { bereich, punkte }),
  removeMusic: (id, cid) => request("DELETE", `/api/projects/${id}/musik/${cid}`),
  undoFeedback: (id) => request("POST", `/api/projects/${id}/feedback/undo`),
  autoProject: (id) => request("POST", `/api/projects/${id}/auto`, { freigabe: true }),
  matchScenes: (id) => request("POST", `/api/projects/${id}/scenes/match`),
  updateScene: (id, sid, patch) => request("PATCH", `/api/projects/${id}/scenes/${sid}`, patch),
  studio: (id) => request("GET", `/api/projects/${id}/studio`),
  cutProject: (id) => request("POST", `/api/projects/${id}/cut`),
  splitScene: (id, sid, word, offset) => request("POST", `/api/projects/${id}/scenes/${sid}/split`, { word, offset }),
  mergeScene: (id, sid) => request("POST", `/api/projects/${id}/scenes/${sid}/merge`),
  restoreScenes: (id, scenes) => request("PUT", `/api/projects/${id}/scenes`, scenes),
  deleteProject: (id) => request("DELETE", `/api/projects/${id}`),
  shortsFromProject: (id, layout) => request("POST", `/api/projects/${id}/shorts`, { layout }),
  voices: () => request("GET", "/api/voices"),
  elevenlabsKey: (key) => request("PUT", "/api/accounts/elevenlabs", { key }),
  removeElevenlabs: () => request("DELETE", "/api/accounts/elevenlabs"),
  elevenlabsModels: () => request("GET", "/api/elevenlabs/models"),
  previewVoice: async (voice, text) => {
    const res = await fetch("/api/voices/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voice, text }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Hörprobe fehlgeschlagen");
    return URL.createObjectURL(await res.blob());
  },
  createVoice: (data) => request("POST", "/api/voices", data),
  deleteVoice: (id) => request("DELETE", `/api/voices/${id}`),

  posts: (jobId) => request("GET", `/api/posts${jobId ? `?job_id=${encodeURIComponent(jobId)}` : ""}`),
  postByHand: (data) => request("POST", "/api/posts/hand", data),
  createPost: (data) => request("POST", "/api/posts", data),
  autoSchedule: (data) => request("POST", "/api/posts/auto", data),
  cancelPost: (id) => request("POST", `/api/posts/${id}/cancel`),
  retryPost: (id, now = false) => request("POST", `/api/posts/${id}/retry${now ? "?now=true" : ""}`),
  reschedulePost: (id, scheduled_at) => request("POST", `/api/posts/${id}/reschedule`, { scheduled_at }),
};

// Datum für <input type="datetime-local"> (lokale Zeit, ohne Zeitzone)
export function toLocalInput(date) {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateTime(iso) {
  return new Date(iso).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export const fileUrl = (jobId, path, params = "") =>
  `/api/jobs/${encodeURIComponent(jobId)}/files/${path.split("/").map(encodeURIComponent).join("/")}${params}`;

export const clipDownload = (jobId, clipId) => `/api/jobs/${encodeURIComponent(jobId)}/clips/${clipId}/download`;
export const jobDownload = (jobId) => `/api/jobs/${encodeURIComponent(jobId)}/download`;

export const mediaUrl = (path) => `/api/media?path=${encodeURIComponent(path)}`;
export const sourceUrl = (jobId) => `/api/jobs/${encodeURIComponent(jobId)}/source`;

// Hochladen mit Fortschritt (fetch kann keinen Upload-Fortschritt melden).
export async function uploadFile(file, onProgress, signal) {
  const { path } = await request("POST", "/api/upload/pruefen", { name: file.name, size: file.size, modified: file.lastModified });
  if (path) return { path, size: file.size }; // schon da, nicht noch einmal kopieren
  if (signal?.aborted) throw new Error("Abgebrochen");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name)); // Header erlauben nur Latin-1
    xhr.setRequestHeader("X-Modified", String(file.lastModified));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
      else {
        let msg = xhr.statusText;
        try {
          msg = JSON.parse(xhr.responseText).detail;
        } catch {
          /* ignorieren */
        }
        reject(new Error(msg || "Upload fehlgeschlagen"));
      }
    };
    signal?.addEventListener("abort", () => { xhr.abort(); reject(new Error("Abgebrochen")); });
    xhr.onerror = () => reject(new Error("Upload fehlgeschlagen"));
    xhr.send(file);
  });
}

export function formatTime(sec) {
  if (sec == null || Number.isNaN(sec)) return "–";
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

export function parseTime(text) {
  const t = String(text).trim().replace(",", ".");
  if (!t) return NaN;
  const parts = t.split(":").map(Number);
  if (parts.some(Number.isNaN)) return NaN;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function formatSize(bytes) {
  if (!bytes) return "";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

// Bild einer Referenz (Pfad wie in der .md: "bilder/<datei>")
export const refImageUrl = (path) => `/api/references/images/${encodeURIComponent(path.replace(/^bilder\//, ""))}`;
