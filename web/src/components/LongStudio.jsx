import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, AudioLines, Check, ChevronLeft, ChevronRight, CircleAlert, Clapperboard, Combine, Loader2, Pause, Play, RefreshCw, Rocket, Scissors, Undo2 } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";
import VideoFeedback from "./Feedback.jsx";
import { frameUrl } from "./Masks.jsx";
import { projectRunning } from "./Projects.jsx";
import { Progress } from "./Status.jsx";
import { Scene } from "./Szenen.jsx";

// Long-Form-Studio: Bildschnitt eines Projekts im Browser ansehen und Szene für Szene ändern, ohne zu rendern.
// Zeiten, Einstellungen und Grafiken liefert /api/projects/<id>/studio (cadence/schnitt.py, gleiche Logik wie der Renderer).

const fmt = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
const find = (list, t) => { // Eintrag mit t0 <= t < t1 (Liste ist lückenlos und sortiert)
  const i = list.findIndex((x) => t < x.t1);
  return i < 0 ? list.length - 1 : i;
};
const isOpen = (s) => s.typ !== "kamera" && (!s.file || s.status === "vorschlag");

export default function LongStudio({ projectId, query }) {
  const [p, setP] = useState(null);
  const [st, setSt] = useState(null);
  const [error, setError] = useState(null);
  const [sel, setSel] = useState(null);
  const [view, setView] = useState("live");
  const [history, setHistory] = useState([]);
  const [tool, setTool] = useState("feedback");
  const [busy, setBusy] = useState(false);
  const player = useRef(null);
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      const d = await api.project(projectId);
      setP(d);
      if (d.scenes.length) setSt(await api.studio(projectId));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [projectId]);
  const running = !!p && projectRunning(p.status);
  useEffect(() => { load(); }, [load, running]);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => api.project(projectId).then(setP).catch(() => {}), 1200);
    return () => clearInterval(t);
  }, [running, projectId]);

  // Einstieg: Szene aus der Adresse, sonst die erste
  useEffect(() => {
    if (!st || started.current) return;
    started.current = true;
    const first = st.scenes.find((s) => s.id === query.szene) || st.scenes[0];
    if (first) { setSel(first.id); player.current?.seek(first.t0 + 0.05); }
  }, [st, query.szene]);

  const change = async (fn, msg) => {
    const before = p.scenes;
    setBusy(true);
    try {
      const res = await fn();
      setHistory((h) => [...h.slice(-29), before]);
      if (msg) toast(msg);
      await load();
      return res;
    } catch (e) {
      toast(e.message, "bad");
      return null;
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    const last = history[history.length - 1];
    if (!last || busy || running) return;
    setBusy(true);
    try {
      await api.restoreScenes(projectId, last);
      if (!last.some((s) => s.id === sel)) setSel(last[0].id);
      setHistory((h) => h.slice(0, -1));
      await load();
    } catch (e) {
      toast(e.message, "bad");
      setHistory([]);
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn, msg) => {
    try { await fn(); toast(msg); load(); } catch (e) { toast(e.message, "bad"); }
  };

  const select = (id, seek = true) => {
    setSel(id);
    const s = st.scenes.find((x) => x.id === id);
    if (seek && s) player.current?.seek(s.t0 + 0.05);
  };
  const step = (dir, only = () => true) => {
    const list = p.scenes;
    const i = list.findIndex((s) => s.id === sel);
    for (let k = 1; k <= list.length; k += 1) {
      const s = list[(i + dir * k + list.length * 2) % list.length];
      if (only(s)) { select(s.id); return; }
    }
  };

  const keys = useRef(null);
  keys.current = (e) => {
    if (e.target.closest("input, textarea, select, .modal") || document.querySelector(".modal-backdrop")) return;
    if (e.key === " ") { e.preventDefault(); if (!e.target.closest("button, a")) player.current?.toggle(); }
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); undo(); }
  };
  useEffect(() => {
    const on = (e) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  if (error || !p || (p.scenes.length > 0 && !st)) return <div className="page">{error ? <div className="banner error">{error}</div> : <div className="skeleton hero-skeleton" />}</div>;
  const back = `#/projekt/${projectId}`;
  if (!p.scenes.length) {
    return <div className="page"><div className="empty"><Clapperboard size={26} /><div>Für das Studio braucht das Projekt einen Szenenplan.</div><a className="btn primary" href={`${back}?tab=szenen`}>Zum Szenenplan</a></div></div>;
  }

  const m = p.material;
  const idx = Math.max(0, p.scenes.findIndex((s) => s.id === sel));
  const scene = p.scenes[idx];
  const open = p.scenes.filter(isOpen).length;
  const canProduce = (m.mode !== "aufnahme" || m.recordings.length > 0) && (m.mode !== "stimme" || m.voice_id);
  const changed = st.changed?.length || 0;
  const upToDate = p.output && st.changed && !changed && !st.look_changed && !st.stale;

  return (
    <div className="studio long-studio">
      <header className="studio-head">
        <a className="icon-btn" href={back} title="Zurück zum Projekt"><ArrowLeft size={16} /></a>
        <nav className="crumbs studio-crumbs"><a href="#/videos?tab=long">Videos</a><ChevronRight size={13} /><a href={back} className="ellipsis" title={p.title}>{p.title}</a><ChevronRight size={13} /><span>Studio</span></nav>
        {running && <div className="studio-running"><span className="small">{p.stage}</span><Progress value={p.progress} slim /></div>}
        <button className="btn ghost sm" disabled={!history.length || busy || running} onClick={undo} title="Letzte Änderung zurücknehmen (Strg+Z)"><Undo2 size={14} />Rückgängig</button>
        <button className="btn primary sm" disabled={running || !canProduce} title={canProduce ? "Nur geänderte Szenen werden neu gerendert" : "Erst im Projekt eine Aufnahme oder Stimme wählen"}
          onClick={() => act(() => api.produceProject(projectId), "Rendern gestartet")}>
          {running ? <Loader2 size={14} className="spin" /> : p.output ? <RefreshCw size={14} /> : <Rocket size={14} />}
          {!p.output ? (m.mode === "probe" ? "Probeschnitt rendern" : "Passt, Video rendern") : changed ? `${changed} ${changed === 1 ? "Szene" : "Szenen"} neu rendern` : "Neu rendern"}
        </button>
      </header>

      <div className="studio-body">
        <section className="studio-center">
          <div className="long-bar">
            <div className="segmented">
              <button className={view === "live" ? "active" : ""} onClick={() => setView("live")}>Live-Vorschau</button>
              <button className={view === "fertig" ? "active" : ""} disabled={!p.output} onClick={() => { player.current?.pause(); setView("fertig"); }}>Gerendertes Video</button>
            </div>
            {view === "fertig" && <span className="muted small">{upToDate ? "Auf dem neuesten Stand" : "Zeigt den Stand vor deinen letzten Änderungen"}</span>}
            {view === "live" && st.estimated && m.mode !== "probe" && <>
              <span className="muted small">Noch ohne Ton, die Zeiten sind geschätzt.</span>
              <button className="btn sm" disabled={running || !canProduce} title={canProduce ? "" : "Erst im Projekt eine Aufnahme oder Stimme wählen"} onClick={() => act(() => api.cutProject(projectId), "Ton wird vorbereitet")}><AudioLines size={14} />Ton vorbereiten</button>
            </>}
            {view === "live" && st.stale && <>
              <span className="muted small"><CircleAlert size={12} className="inline-ico" /> Skript oder Aufnahme geändert, der Ton ist noch der alte.</span>
              <button className="btn sm" disabled={running || !canProduce} onClick={() => act(() => api.cutProject(projectId), "Ton wird aktualisiert")}><AudioLines size={14} />Ton aktualisieren</button>
            </>}
          </div>
          {p.status === "fehler" && p.error && <div className="banner error">{p.error}</div>}
          {view === "fertig" && p.output && <video className="long-stage" controls src={`/api/projects/${projectId}/files/video.mp4?v=${p.output.rendered_at}`} />}
          <Player ref_={player} st={st} scenes={p.scenes} hidden={view === "fertig"} sel={scene.id} onSelect={(id) => select(id, false)} onLive={() => setView("live")} volume={m.music_volume ?? 0.12} />
        </section>

        <aside className="studio-tools">
          <div className="long-tool-tabs"><div className="segmented wide">
            <button className={tool === "feedback" ? "active" : ""} onClick={() => setTool("feedback")}>Feedback an die KI</button>
            <button className={tool === "szene" ? "active" : ""} onClick={() => setTool("szene")}>Selbst ändern</button>
          </div></div>
          {tool === "feedback" ? (
            <div className="studio-tool-body">
              <VideoFeedback p={p} running={running} music={st.music} onSent={() => { setHistory([]); load(); }}
                where={() => { const t = player.current?.now() ?? 0; const x = st.scenes[find(st.scenes, t)]; return x ? { t, id: x.id } : null; }}
                onJump={(id, t) => { setView("live"); setSel(id); const x = st.scenes.find((s) => s.id === id); player.current?.pause(); if (x) player.current?.seek(t >= x.t0 && t < x.t1 ? t : x.t0 + 0.05); }} />
            </div>
          ) : <>
          <div className="long-scene-head">
            <button className="icon-btn sm" onClick={() => step(-1)} title="Vorige Szene (←)"><ChevronLeft size={15} /></button>
            <strong>Szene {idx + 1} von {p.scenes.length}</strong>
            <button className="icon-btn sm" onClick={() => step(1)} title="Nächste Szene (→)"><ChevronRight size={15} /></button>
            {open > 0 ? <button className="btn ghost sm push" onClick={() => step(1, isOpen)}>{open} offen, nächste<ChevronRight size={13} /></button> : <span className="muted small push"><Check size={12} className="inline-ico" /> Alle mit Material</span>}
          </div>
          <div className="studio-tool-body">
            <SceneTools key={scene.id} s={scene} nr={idx + 1} next={p.scenes[idx + 1]} st={st} disabled={running || busy}
              onPatch={(d, msg) => change(() => api.updateScene(projectId, scene.id, d), msg)}
              onSplit={async (word, offset) => { const r = await change(() => api.splitScene(projectId, scene.id, word, offset), "Szene geteilt"); if (r) setSel(r[idx + 1].id); }}
              onMerge={() => change(() => api.mergeScene(projectId, scene.id), "Szenen verbunden")} />
          </div>
          </>}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Werkzeuge der gewählten Szene

function SceneTools({ s, nr, next, st, disabled, onPatch, onSplit, onMerge }) {
  const [splitting, setSplitting] = useState(false);
  const at = st.scenes.find((x) => x.id === s.id);
  const len = at ? at.t1 - at.t0 : 0;
  const words = s.text.split(/\s+/).filter(Boolean);
  const total = st.lengths[s.file];
  const shifted = st.notes.find((n) => s.grafik && n.includes(`„${s.grafik.titel}“`));
  return (
    <>
      <div className="muted small">{at ? `${fmt(at.t0)} – ${fmt(at.t1)} · ${len.toFixed(1)} s` : "Kommt im Video nicht vor (nicht gesprochen oder zu kurz)"}</div>
      <Scene s={s} nr={nr} running={disabled} onPatch={onPatch} seconds_={len} />
      {shifted && <div className="hint warn-hint">{shifted}</div>}
      {s.file && s.typ !== "bild" && total > len && len > 0 && <Trim key={`${s.file}${s.src_start}`} s={s} max={Math.max(0, total - len)} len={len} disabled={disabled} onSave={(v) => onPatch({ src_start: v })} />}
      <div className="studio-box">
        <div className="scene-row">
          <button className={`btn sm ${splitting ? "" : "ghost"}`} disabled={disabled || words.length < 6} onClick={() => setSplitting(!splitting)}><Scissors size={13} />Teilen</button>
          <button className="btn ghost sm" disabled={disabled || !next || next.kapitel !== s.kapitel} title={next && next.kapitel !== s.kapitel ? "Die nächste Szene gehört zu einem anderen Kapitel" : "Das Bild dieser Szene läuft dann weiter"} onClick={onMerge}><Combine size={13} />Mit nächster verbinden</button>
        </div>
        {splitting && <>
          <span className="muted small">Klick auf das Wort, mit dem die neue Szene beginnen soll.</span>
          <div className="split-words">{words.map((w, i) => (
            <button key={i} disabled={disabled || i < 3 || i > words.length - 3} onClick={() => { setSplitting(false); onSplit(i, wordTime(st, at, words, i)); }}>{w}</button>
          ))}</div>
        </>}
      </div>
    </>
  );
}

// Sekunden vom Szenenanfang bis zum Wort: aus den Wortzeiten, sonst nach Anteil
function wordTime(st, at, words, i) {
  if (!at) return 0;
  const said = st.words.filter((w) => w.start >= at.t0 - 0.05 && w.start < at.t1);
  const w = said.length === words.length ? said[i] : null;
  return w ? w.start - at.t0 : ((at.t1 - at.t0) * i) / words.length;
}

function Trim({ s, max, len, disabled, onSave }) {
  const [v, setV] = useState(Math.min(s.src_start, max));
  const [shown, setShown] = useState(v);
  useEffect(() => { const t = setTimeout(() => setShown(v), 120); return () => clearTimeout(t); }, [v]);
  const save = () => v !== s.src_start && onSave(v);
  return (
    <div className="studio-box">
      <div className="row-between small"><strong>Ausschnitt</strong><span className="muted">{fmt(v)} – {fmt(v + len)} von {fmt(max + len)}</span></div>
      <div className="trim-frames"><img src={frameUrl(s.file, shown)} alt="Erstes Bild" /><img src={frameUrl(s.file, Math.max(shown, shown + len - 0.1))} alt="Letztes Bild" /></div>
      <input type="range" min="0" max={max} step="0.1" value={v} disabled={disabled} aria-label="Ausschnitt verschieben" onChange={(e) => setV(+e.target.value)} onPointerUp={save} onKeyUp={save} onBlur={save} />
    </div>
  );
}

// ---------------------------------------------------------------- Player und Zeitachse

function Player({ ref_, st, scenes, hidden, sel, onSelect, onLive, volume }) {
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const audio = useRef(null);
  const clock = useRef({ t: 0, at: 0 });
  const total = st.total;
  const audioT = Math.min(t, total - 0.01);

  const seek = (x) => {
    const v = Math.min(Math.max(0, x), total - 0.05);
    clock.current = { t: v, at: performance.now() };
    if (audio.current) audio.current.currentTime = v;
    setT(v);
  };
  const pause = () => { audio.current?.pause(); setPlaying(false); };
  const play = () => {
    const from = clock.current.t >= total - 0.2 ? 0 : clock.current.t;
    seek(from);
    if (audio.current) audio.current.play().catch(() => setPlaying(false));
    setPlaying(true);
  };
  ref_.current = { seek, pause, now: () => clock.current.t, toggle: () => (hidden ? null : playing ? pause() : play()) };

  // neuer Ton oder andere Länge: Stelle behalten
  useEffect(() => { pause(); seek(clock.current.t); }, [st.audio, total]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing) return undefined;
    let raf;
    const tick = () => {
      const now = audio.current ? audio.current.currentTime : clock.current.t + (performance.now() - clock.current.at) / 1000;
      if (audio.current) clock.current = { t: now, at: performance.now() };
      if (now >= total - 0.05) { pause(); clock.current = { t: total - 0.05, at: 0 }; setT(total - 0.05); return; }
      setT(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]); // eslint-disable-line react-hooks/exhaustive-deps

  // Musik läuft als zweite Spur mit: gleiche Stelle, gleiche Blenden wie beim Rendern. Ohne Stimme lauter, damit man sie beurteilen kann
  const music = useRef(null);
  const song = st.music?.find((x) => t >= x.t0 && t < x.t1);
  useEffect(() => {
    const el = music.current;
    if (playing && el) el.play().catch(() => {});
    return () => el?.pause(); // auch beim Wechsel: Ein entferntes Audio-Element spielt sonst weiter
  }, [playing, song?.url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = music.current;
    if (!el || !song) return;
    if (Math.abs(el.currentTime - (t - song.t0)) > 0.3) el.currentTime = t - song.t0;
    el.volume = Math.min(1, volume * (st.audio ? 1 : 3)) * Math.max(0, Math.min(1, (t - song.t0) / 0.8, (song.t1 - t) / 1.6));
  }, [t, song?.url, volume]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => Object.fromEntries(scenes.map((s) => [s.id, s])), [scenes]);
  const here = st.scenes[find(st.scenes, audioT)];
  const pick = (x) => { onLive(); seek(x); onSelect(st.scenes[find(st.scenes, x)].id); };

  return (
    <>
      {st.audio && <audio ref={audio} src={st.audio} preload="auto" />}
      {song && <audio key={song.url} ref={music} src={song.url} preload="auto" />}
      {!hidden && <Stage st={st} t={audioT} playing={playing} scene={byId[here?.id]} nr={scenes.findIndex((s) => s.id === here?.id) + 1} onToggle={() => (playing ? pause() : play())} />}
      <div className="long-controls">
        <button className="icon-btn" disabled={hidden} onClick={() => (playing ? pause() : play())} title="Abspielen (Leertaste)">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <span className="long-time">{fmt(t)} / {fmt(total)}</span>
        <span className="muted small ellipsis">{st.music?.length ? "Clip-Ton hörst" : "Musik und Clip-Ton hörst"} du erst im gerenderten Video. Untertitel sind vereinfacht.</span>
      </div>
      <Timeline st={st} byId={byId} t={t} sel={sel} playing={playing} onPick={pick} onScene={(s) => { onLive(); seek(s.t0 + 0.05); onSelect(s.id); }} />
    </>
  );
}

function Stage({ st, t, playing, scene, nr, onToggle }) {
  const i = find(st.shots, t);
  const cur = st.shots[i];
  // Zwei Video-Elemente im Wechsel: Das nächste Video lädt schon, während das aktuelle läuft
  const videos = [cur, st.shots[i + 1]].filter((s) => s?.kind === "video").map((s) => ({ s, slot: st.shots.indexOf(s) % 2 }));
  const g = st.graphics.find((x) => t >= x.t0 && t < x.t1);
  const box = useRef(null);
  const [h, setH] = useState(400);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setH(e.contentRect.height));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const k = cur?.kind === "bild" ? Math.min(1, (t - cur.t0) / (cur.t1 - cur.t0)) * 0.08 : 0;
  return (
    <div className="long-stage" ref={box} onClick={onToggle}>
      {[0, 1].map((slot) => <ShotVideo key={slot} shot={videos.find((v) => v.slot === slot)?.s} active={cur?.kind === "video" && i % 2 === slot} t={t} playing={playing} />)}
      {cur?.kind === "bild" && <><img className="blur" src={frameUrl(cur.file, 0)} alt="" /><img src={frameUrl(cur.file, 0)} alt="" style={{ transform: `scale(${cur.rein ? 1 + k : 1.08 - k})` }} /></>}
      {(cur?.kind === "leer" || cur?.kind === "tafel") && scene && (
        <div className="long-card">
          <span>Szene {nr} · {scene.typ === "kamera" ? "Kamera" : scene.status === "vorschlag" ? "Vorschlag noch nicht übernommen" : "Material fehlt"}</span>
          <strong>{scene.spiel || (scene.typ === "kamera" ? "Du bist im Bild" : "Szene")}</strong>
          <p>{scene.beschreibung}</p>
        </div>
      )}
      {g && <Graphic key={`${g.t0}${JSON.stringify(g.grafik)}`} g={g} t={t} />}
      <Subtitle st={st} t={t} h={h} />
    </div>
  );
}

function ShotVideo({ shot, active, t, playing }) {
  const ref = useRef(null);
  const [failed, setFailed] = useState(null);
  const len = useRef(0);
  const want = () => {
    let x = shot.start + (active ? Math.max(0, t - shot.t0) : 0);
    if (shot.schleife && len.current > 0) x %= len.current;
    return x;
  };
  useEffect(() => {
    const v = ref.current;
    if (!v || !shot || !v.readyState) return;
    const w = want();
    const run = active && playing;
    // läuft: nur bei spürbarer Abweichung nachziehen, sonst ruckelt es
    if (!v.seeking && Math.abs(v.currentTime - w) > (run ? 0.3 : 0.03)) v.currentTime = w;
    if (run && v.paused) v.play().catch(() => {});
    if (!run && !v.paused) v.pause();
  });
  if (!shot) return null;
  return (
    <div className="long-video" style={{ visibility: active ? "visible" : "hidden" }}>
      <img className="blur" src={frameUrl(shot.file, shot.start)} alt="" />
      {failed === shot.file
        ? <><img src={frameUrl(shot.file, shot.start)} alt="" /><span className="long-note">Dein Browser kann dieses Format nicht abspielen, deshalb siehst du ein Standbild. Gerendert wird das Video normal.</span></>
        : <video ref={ref} src={`/api/media?path=${encodeURIComponent(shot.file)}`} muted playsInline preload="auto" style={{ transform: `scale(${shot.zoom})`, transformOrigin: "50% 38%" }}
          onLoadedMetadata={(e) => { len.current = e.currentTarget.duration; e.currentTarget.currentTime = want(); }} onError={() => setFailed(shot.file)} />}
    </div>
  );
}

// Dieselbe HTML-Datei wie beim Rendern; ihre Animation wird auf die Stelle im Video gestellt
function Graphic({ g, t }) {
  const ref = useRef(null);
  const sync = () => {
    const tl = ref.current?.contentWindow?.__timelines?.grafik;
    if (tl) tl.repeat(0).pause().time(Math.max(0, t - g.t0));
  };
  useEffect(sync);
  return <iframe ref={ref} title="Grafik" src={`/api/grafik/vorschau?d=${encodeURIComponent(JSON.stringify(g.grafik))}`} onLoad={sync} />;
}

function Subtitle({ st, t, h }) {
  const L = st.look;
  const max = L.anim === "bunt" ? Math.min(4, L.words) : L.anim === "clean" ? 2 : Math.min(6, L.words);
  const lines = useMemo(() => {
    const cuts = st.scenes.map((s) => s.t0 - 0.017);
    const out = [];
    let ci = 1;
    for (const w of st.words) {
      let cut = false;
      while (ci < cuts.length && w.start >= cuts[ci]) { ci += 1; cut = true; }
      const cur = out[out.length - 1];
      const last = cur?.[cur.length - 1];
      if (!cur || cut || cur.length >= max || w.start - last.end > 0.6 || /[.!?]$/.test(last.word.trim())) out.push([w]);
      else cur.push(w);
    }
    return out;
  }, [st.words, st.scenes, max]);
  const line = lines.find((l) => t >= l[0].start && t < l[l.length - 1].end + 0.1);
  if (!line) return null;
  let on = 0;
  line.forEach((w, i) => { if (t >= w.start) on = i; });
  return (
    <div className="long-sub" style={{ top: `${L.y * 100}%`, fontSize: h * L.size * 0.8 }}>
      {line.map((w, i) => <span key={i} style={i === on ? { color: L.highlight } : undefined}>{L.uppercase ? w.word.toUpperCase() : w.word} </span>)}
    </div>
  );
}

function Timeline({ st, byId, t, sel, playing, onPick, onScene }) {
  const [zoom, setZoom] = useState(1);
  const scroll = useRef(null);
  const pct = (x) => `${(x / st.total) * 100}%`;
  // beim Abspielen mitlaufen, sonst die gewählte Szene im Blick halten
  useEffect(() => {
    const el = scroll.current;
    const x = (t / st.total) * el.scrollWidth;
    if (x < el.scrollLeft + 20 || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - el.clientWidth * (playing ? 0.1 : 0.5);
  }, [t, zoom, st.total, playing]);
  return (
    <div className="long-timeline">
      <div className="long-tl-head">
        <span className="tl-key"><i className="open" />Material fehlt</span><span className="tl-key"><i className="proposal" />Vorschlag</span><span className="tl-key"><i className="changed" />seit dem Rendern geändert</span>
        <label className="push small muted">Zoom <input type="range" min="1" max="10" step="0.5" value={zoom} aria-label="Zeitachse vergrößern" onChange={(e) => setZoom(+e.target.value)} /></label>
      </div>
      <div className="long-tl-scroll" ref={scroll}>
        <div className="long-tl" style={{ width: `${zoom * 100}%` }} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(((e.clientX - r.left) / r.width) * st.total); }}>
          <div className="tl-row caps">{st.chapters.map((c, i) => <span key={i} className="ellipsis" style={{ left: pct(c.start), width: pct((st.chapters[i + 1]?.start ?? st.total) - c.start) }} title={c.title}>{c.title}</span>)}</div>
          <div className="tl-row scenes">
            {st.scenes.map((x) => {
              const s = byId[x.id];
              if (!s) return null;
              const cls = s.status === "vorschlag" ? "proposal" : isOpen(s) ? "open" : "";
              return (
                <button key={x.id} className={`tl-scene ${cls} ${sel === x.id ? "on" : ""} ${st.changed?.includes(x.id) ? "changed" : ""}`} title={s.text}
                  style={{ left: pct(x.t0), width: pct(x.t1 - x.t0), ...(s.file ? { backgroundImage: `url("${frameUrl(s.file, s.typ === "bild" ? 0 : s.src_start)}")` } : {}) }}
                  onClick={(e) => { e.stopPropagation(); onScene(x); }}><span>{s.typ === "kamera" ? "Kamera" : s.spiel || "Szene"}</span></button>
              );
            })}
          </div>
          <div className="tl-row graphics">{st.graphics.map((x) => <span key={x.t0} className="ellipsis" style={{ left: pct(x.t0), width: pct(x.t1 - x.t0) }} title={x.grafik.titel}>{x.grafik.titel}</span>)}</div>
          <div className="tl-head" style={{ left: pct(t) }} />
        </div>
      </div>
    </div>
  );
}
