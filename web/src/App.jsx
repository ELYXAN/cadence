import { useCallback, useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { api } from "./api.js";
import { go } from "./router.js";
import Sidebar from "./components/Sidebar.jsx";
import Overview from "./components/Overview.jsx";
import NewJob from "./components/NewJob.jsx";
import JobView from "./components/JobView.jsx";
import Accounts from "./components/Accounts.jsx";
import Planning from "./components/Planning.jsx";
import Toaster from "./components/Toaster.jsx";
import Styles from "./components/Styles.jsx";
import Projects from "./components/Projects.jsx";
import ProjectView from "./components/ProjectView.jsx";
import References from "./components/References.jsx";
import Masks from "./components/Masks.jsx";

// Hash-Routing: #/ (Übersicht), #/neu, #/job/<id>, #/plan, #/konten
function readRoute() {
  const [h, q = ""] = window.location.hash.replace(/^#\/?/, "").split("?");
  const query = Object.fromEntries(new URLSearchParams(q));
  if (h.startsWith("job/")) return { view: "job", id: decodeURIComponent(h.slice(4)), query };
  if (h === "neu") return { view: "new", query };
  if (h === "konten") return { view: "accounts", query };
  if (h === "plan") return { view: "plan", query };
  if (h === "stil") return { view: "styles", query };
  if (h === "masken") return { view: "masks", query };
  if (h.startsWith("masken/")) return { view: "masks", id: decodeURIComponent(h.slice(7)), query };
  if (h === "referenzen") return { view: "references", query };
  if (h.startsWith("referenzen/")) return { view: "reference", id: decodeURIComponent(h.slice(11)), query };
  if (h === "longform") return { view: "projects", query };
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

  let page;
  if (route.view === "accounts") page = <Accounts query={route.query} />;
  else if (route.view === "styles") page = <Styles />;
  else if (route.view === "masks") page = <Masks maskId={route.id} />;
  else if (route.view === "references") page = <References />;
  else if (route.view === "reference") page = <References folderId={route.id} />;
  else if (route.view === "projects") page = <Projects />;
  else if (route.view === "project") page = <ProjectView key={route.id} projectId={route.id} />;
  else if (route.view === "plan") page = <Planning jobs={jobs} />;
  else if (route.view === "job") page = <JobView key={route.id} jobId={route.id} onChange={refreshJobs} />;
  else if (route.view === "new")
    page = config && <NewJob config={config} onCreated={(job) => { refreshJobs(); go(`/job/${encodeURIComponent(job.id)}`); }} />;
  else page = <Overview jobs={jobs} />;

  return (
    <div className="app">
      <Sidebar jobs={jobs} route={route} />
      <main className="main">
        {offline && (
          <div className="banner error floating">
            <WifiOff size={16} /> Keine Verbindung zum Backend. Läuft „python -m cadence web“?
          </div>
        )}
        {page}
      </main>
      <Toaster />
    </div>
  );
}
