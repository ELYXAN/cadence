import { useCallback, useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { api } from "./api.js";
import { useSessionState } from "./persist.js";
import { go } from "./router.js";
import { LONGFORM, STILE } from "./umfang.js";
import Sidebar from "./components/Sidebar.jsx";
import Einstieg from "./components/Einstieg.jsx";
import Overview from "./components/Overview.jsx";
import NewJob from "./components/NewJob.jsx";
import JobView from "./components/JobView.jsx";
import Accounts from "./components/Accounts.jsx";
import Planning from "./components/Planning.jsx";
import LiveLog from "./components/LiveLog.jsx";
import AskDialog from "./components/AskDialog.jsx";
import Toaster from "./components/Toaster.jsx";
import Styles from "./components/Styles.jsx";
import Videos from "./components/Videos.jsx";
import ClipStudio from "./components/ClipStudio.jsx";
import StudioEntry from "./components/StudioEntry.jsx";
import ProjectView from "./components/ProjectView.jsx";
import LongStudio from "./components/LongStudio.jsx";
import References from "./components/References.jsx";
import Lernen from "./components/Lernen.jsx";
import Masks from "./components/Masks.jsx";
import { SpeicherSperre } from "./components/Speicher.jsx";

// Hash-Routing: #/ (Übersicht), #/neu, #/videos, #/job/<id>, #/job/<id>/clip/<n> (Studio), #/projekt/<id>, #/projekt/<id>/studio,
// #/plan, #/analyse, #/stil, #/masken, #/referenzen, #/einstellungen. Alte Adressen (#/konten, #/longform) leiten um.
function readRoute() {
  const [h, q = ""] = window.location.hash.replace(/^#\/?/, "").split("?");
  const query = Object.fromEntries(new URLSearchParams(q));
  const studio = h.match(/^job\/(.+)\/clip\/([^/]+)$/);
  if (studio) return { view: "studio", id: decodeURIComponent(studio[1]), clip: decodeURIComponent(studio[2]), query };
  if (h.startsWith("job/")) return { view: "job", id: decodeURIComponent(h.slice(4)), query };
  if (h === "neu") return { view: "new", query };
  if (h === "videos") return { view: "videos", query };
  if (h === "studio") return { view: "studio-entry", query };
  if (h === "einstellungen" || h === "konten") return { view: "settings", query };
  if (h === "plan") return { view: "plan", query };
  if (h === "analyse") return { view: "lernen", query };
  if (!STILE && /^(stil$|referenzen)/.test(h)) return { view: "home", query: {} };
  if (h === "stil") return { view: "styles", query };
  if (h === "masken") return { view: "masks", query };
  if (h.startsWith("masken/")) return { view: "masks", id: decodeURIComponent(h.slice(7)), query };
  if (h === "referenzen") return { view: "references", query };
  if (h.startsWith("referenzen/")) return { view: "reference", id: decodeURIComponent(h.slice(11)), query };
  if (!LONGFORM && (h === "longform" || h.startsWith("projekt/"))) return { view: "videos", query: {} };
  if (h === "longform") return { view: "videos", query: { ...query, tab: "long" } };
  const long = h.match(/^projekt\/([^/]+)\/studio$/);
  if (long) return { view: "long-studio", id: decodeURIComponent(long[1]), query };
  if (h.startsWith("projekt/")) return { view: "project", id: decodeURIComponent(h.slice(8)), query };
  return { view: "home", query };
}

function useRoute() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const on = () => {
      setRoute(readRoute());
      document.querySelector(".main")?.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export default function App() {
  const route = useRoute();
  const [jobs, setJobs] = useState([]);
  const [config, setConfig] = useState(null);
  const [offline, setOffline] = useState(false);
  const [update, setUpdate] = useState(null);
  const [kiReady, setKiReady] = useState(true);
  const [showLog, setShowLog] = useSessionState("livelog", false);
  const [introSeen, setIntroSeen] = useState(false);

  const refreshJobs = useCallback(async () => {
    try {
      setJobs(await api.jobs());
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    api.config().then(setConfig).catch(() => setOffline(true));
    refreshJobs();
    const t = setInterval(refreshJobs, 2500);
    return () => clearInterval(t);
  }, [refreshJobs]);

  useEffect(() => { api.kiReady().then((d) => setKiReady(d.bereit)).catch(() => {}); api.config().then(setConfig).catch(() => {}); }, [route.view]);

  const testing = !!update?.patch?.an; // Testkanal: neue Patches sollen gleich auftauchen
  useEffect(() => { // gibt es eine neue Version? (der Server fragt höchstens alle 6 Stunden nach)
    const look = () => api.update().then(setUpdate).catch(() => {});
    look();
    const t = setInterval(look, testing ? 30_000 : 3600_000);
    return () => clearInterval(t);
  }, [testing]);

  let page;
  if (route.view === "settings") page = <Accounts query={route.query} />;
  else if (route.view === "lernen") page = <Lernen />;
  else if (STILE && route.view === "styles") page = <Styles />;
  else if (route.view === "masks") page = <Masks maskId={route.id} />;
  else if (STILE && route.view === "references") page = <References />;
  else if (STILE && route.view === "reference") page = <References folderId={route.id} />;
  else if (route.view === "videos") page = <Videos key={route.query.tab || "shorts"} jobs={jobs} query={route.query} onChange={refreshJobs} />;
  else if (route.view === "studio-entry") page = <StudioEntry jobs={jobs} query={route.query} />;
  else if (route.view === "studio") page = <ClipStudio key={route.id} jobId={route.id} clipId={route.clip} query={route.query} onChange={refreshJobs} />;
  else if (LONGFORM && route.view === "project") page = <ProjectView key={route.id} projectId={route.id} query={route.query} />;
  else if (LONGFORM && route.view === "long-studio") page = <LongStudio key={route.id} projectId={route.id} query={route.query} />;
  else if (route.view === "plan") page = <Planning jobs={jobs} query={route.query} />;
  else if (route.view === "job") page = <JobView key={route.id} jobId={route.id} onChange={refreshJobs} />;
  else if (route.view === "new")
    page = config && <NewJob key={route.query.art || "shorts"} config={config} query={route.query} onCreated={(made) => { refreshJobs(); go(made.length > 1 ? "/videos" : `/job/${encodeURIComponent(made[0].id)}`); }} />;
  else page = <Overview jobs={jobs} steps={config?.schritte} onHideSteps={() => { setConfig((c) => ({ ...c, schritte: false })); api.saveSettings({ app: { schritte_aus: true } }).catch(() => {}); }} />;
  const intro = config && ((config.einstieg && !introSeen) || route.query.einfuehrung);
  const closeIntro = (to) => {
    setIntroSeen(true); // nicht über config: die wird beim Seitenwechsel neu geladen, evtl. noch mit altem Stand
    api.saveSettings({ app: { einstieg_fertig: true } }).catch(() => {});
    go(typeof to === "string" ? to : "/");
  };
  const full = route.view === "studio" || route.view === "long-studio"; // Studio nutzt die ganze Fläche ohne Seitenrand

  return (
    <div className="app">
      <Sidebar jobs={jobs} route={route} update={update?.new} patch={update?.patch} logOpen={showLog} onLog={() => setShowLog(!showLog)} onChange={refreshJobs} />
      <main className={`main ${full ? "full" : ""}`}>
        {offline && (
          <div className="banner error floating">
            <WifiOff size={16} /> Keine Verbindung zum Backend. Läuft „python -m cadence web“?
          </div>
        )}
        {!kiReady && !offline && !intro && route.view !== "settings" && (
          <div className="banner error floating">Es ist noch keine KI eingerichtet. <a className="link" href="#/einstellungen?bereich=ki">Claude oder ChatGPT verbinden</a></div>
        )}
        {page}
      </main>
      {showLog && <LiveLog jobs={jobs} onClose={() => setShowLog(false)} />}
      {intro && <Einstieg onClose={closeIntro} />}
      <SpeicherSperre />
      <Toaster />
      <AskDialog />
    </div>
  );
}
