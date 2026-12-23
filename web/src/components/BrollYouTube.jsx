import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Crosshair, Download, ExternalLink, Loader2, Pause, Play, Search, X } from "lucide-react";
import { api } from "../api.js";
import { toast } from "../toast.js";

// B-Roll Stufe 3: auf YouTube suchen, Treffer im eingebetteten Player ansehen, Segment wählen und
// nur diesen Abschnitt laden (Backend: downloader.search / start_section). Geladen wird erst nach Klick –
// das ist die Freigabe des Users (Content-ID-Risiko ist bekannt, siehe decisions/2026-12-19-b-roll-einblendungen).

const PRE = 2;   // Sekunden Vorlauf, damit der Startpunkt im Studio noch fein verschoben werden kann
const POST = 4;  // Sekunden Nachlauf
export const MAX_DUR = 300; // längste Einblendung (5 min, für Long-Form) – wie broll.MAX_DUR im Backend

const clock = (s, tenth = false) => {
  const neg = s < 0;
  const tenths = tenth ? Math.round(Math.abs(s || 0) * 10) : Math.floor(Math.abs(s || 0)) * 10; // ganze Zehntel, keine Float-Reste
  const whole = Math.floor(tenths / 10);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), sec = String(whole % 60).padStart(2, "0");
  const frac = tenth ? `,${tenths % 10}` : "";
  return (neg ? "−" : "") + (h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`) + frac;
};
const parseClock = (v) => {
  const parts = String(v).trim().replace(",", ".").split(":").map(Number);
  if (!parts.length || parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};
const views = (n) => (n == null ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} Mio. Aufrufe` : n >= 1e3 ? `${Math.round(n / 1e3)} Tsd. Aufrufe` : `${n} Aufrufe`);
const r1 = (t) => Math.round(t * 10) / 10;

let ytApi;
function loadYT() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytApi) {
    ytApi = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(s);
    });
  }
  return ytApi;
}

export default function BrollYouTube({ b, onClose, onDone }) {
  const [query, setQuery] = useState(b.suche || [b.spiel, b.szene, "gameplay no commentary"].filter(Boolean).join(" "));
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [sel, setSel] = useState(null);
  const [start, setStart] = useState(0);
  const [dur, setDur] = useState(b.dur || 3);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(0);
  const [segPlay, setSegPlay] = useState(false);
  const [embedError, setEmbedError] = useState(false);
  const [dl, setDl] = useState(null);
  const host = useRef(null);
  const player = useRef(null);

  const search = async (q = query) => {
    if (!q.trim()) return;
    setSearching(true);
    try {
      const r = await api.brollSearch(q);
      setResults(r);
      if (r.length && !sel) pick(r[0]);
    } catch (e) {
      toast(e.message, "bad");
    } finally {
      setSearching(false);
    }
  };
  useEffect(() => { search(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (r) => {
    setSel(r);
    setStart(0);
    setNow(0);
    setLength(r.duration || 0);
    setEmbedError(false);
    setSegPlay(false);
  };

  // eingebetteter Player für den gewählten Treffer
  useEffect(() => {
    if (!sel) return undefined;
    let alive = true;
    loadYT().then((YT) => {
      if (!alive || !host.current) return;
      player.current?.destroy?.();
      const el = document.createElement("div");
      host.current.replaceChildren(el);
      player.current = new YT.Player(el, {
        videoId: sel.id, width: "100%", height: "100%",
        playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onError: () => setEmbedError(true),
          onReady: () => { const d = player.current?.getDuration?.(); if (d) setLength(d); },
        },
      });
    });
    const id = setInterval(() => {
      const t = player.current?.getCurrentTime?.();
      if (typeof t === "number") setNow(t);
    }, 200);
    return () => { alive = false; clearInterval(id); };
  }, [sel]);
  useEffect(() => () => player.current?.destroy?.(), []);

  // "Segment abspielen": am Ende des Segments anhalten
  useEffect(() => {
    if (segPlay && now >= start + dur) {
      player.current?.pauseVideo?.();
      setSegPlay(false);
    }
  }, [now, segPlay, start, dur]);

  const seek = (t) => { player.current?.seekTo?.(Math.max(0, t), true); setNow(Math.max(0, t)); };
  const setStartAt = (t) => setStart(r1(Math.max(0, Math.min(t, (length || Infinity) - 0.5))));
  const playSegment = () => {
    if (segPlay) { player.current?.pauseVideo?.(); setSegPlay(false); return; }
    seek(start);
    player.current?.playVideo?.();
    setSegPlay(true);
  };

  const from = Math.max(0, start - PRE);
  const to = start + dur + POST;
  const tooLate = length && start >= length;

  const load = async () => {
    player.current?.pauseVideo?.();
    try {
      let s = await api.brollDownload(sel.url, from, to);
      setDl(s);
      while (s.status !== "fertig" && s.status !== "fehler") {
        await new Promise((r) => setTimeout(r, 800));
        s = await api.ytStatus(s.id);
        setDl(s);
      }
      if (s.status === "fehler") throw new Error(s.error || "Download fehlgeschlagen");
      onDone({ file: s.path, src_start: r1(start - from), dur, quelle_url: s.url, quelle_titel: s.title, quelle_kanal: s.channel || sel.channel || "", quelle_start: start });
    } catch (e) {
      toast(e.message, "bad");
      setDl(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { e.stopPropagation(); if (!dl) onClose(); }}>
      <div className="modal yt-broll" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong>B-Roll auf YouTube suchen</strong>
            <div className="muted small">{b.spiel || b.szene ? `${b.spiel}${b.szene ? ` – ${b.szene}` : ""}` : "Szene suchen, Segment wählen, nur diesen Abschnitt laden."}</div>
          </div>
          <button className="icon-btn" disabled={!!dl} onClick={onClose} title="Schließen"><X size={16} /></button>
        </div>

        <form className="ytb-search" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="z. B. Elden Ring Malenia boss fight no commentary 4K" />
          <button className="btn" disabled={searching || !query.trim()}>{searching ? <Loader2 size={14} className="spin" /> : <Search size={14} />}Suchen</button>
        </form>

        <div className="ytb-grid">
          <div className="ytb-results">
            {searching && !results && <div className="empty-small"><Loader2 size={14} className="spin" /> Suche läuft …</div>}
            {results && results.length === 0 && <div className="empty-small">Keine Treffer – anderen Suchbegriff probieren.</div>}
            {(results || []).map((r) => (
              <button key={r.id} className={`ytb-hit ${sel?.id === r.id ? "on" : ""}`} onClick={() => pick(r)} disabled={!!dl}>
                <div className="ytb-thumb"><img src={r.thumbnail} alt="" loading="lazy" />{r.duration ? <span>{clock(r.duration)}</span> : null}</div>
                <div className="ytb-meta">
                  <strong className="clamp2">{r.title}</strong>
                  <span className="muted small ellipsis">{r.channel}{r.views != null ? ` · ${views(r.views)}` : ""}</span>
                  <div className="ytb-tags">
                    {r.good.map((g) => <span key={g} className="chip-soft ok-text">{g}</span>)}
                    {r.bad.map((g) => <span key={g} className="chip-soft warn-text">{g}</span>)}
                  </div>
                </div>
              </button>
            ))}
          </div>

          <div className="ytb-detail">
            {!sel ? <div className="empty-small">Treffer wählen.</div> : (
              <>
                <div className="ytb-player" ref={host} />
                {embedError && (
                  <p className="small warn-text">Dieses Video darf nicht eingebettet werden. <a href={`${sel.url}&t=${Math.floor(start)}s`} target="_blank" rel="noreferrer">Auf YouTube öffnen</a> und den Startpunkt unten eintragen.</p>
                )}

                <Overview length={length} now={now} start={start} dur={dur} from={from} to={to} onSeek={seek} />
                <ZoomBar now={now} start={start} dur={dur} from={from} to={to} length={length}
                  onSeek={seek} onChange={(s, d) => { setStartAt(s); setDur(r1(Math.min(Math.max(d, 0.5), MAX_DUR))); }} />

                <div className="ytb-legend">
                  <span><i className="sw seg" />Einblendung <b>{clock(start, true)} – {clock(start + dur, true)}</b> ({dur.toString().replace(".", ",")} s)</span>
                  <span><i className="sw buf" />Puffer, wird mitgeladen</span>
                  <span><i className="sw head" />Player {clock(now, true)}</span>
                </div>

                <div className="ytb-controls">
                  <TimeField label="Start" value={start} onChange={setStartAt} />
                  <label className="field ytb-len"><span>Länge</span>
                    <div className="ytb-unit">
                      <input type="number" min="0.5" max={MAX_DUR} step="0.5" value={dur} onChange={(e) => setDur(r1(Math.min(Math.max(+e.target.value || 0.5, 0.5), MAX_DUR)))} />
                      <em>s</em>
                    </div>
                  </label>
                  <div className="ytb-ctl-btns">
                    <button className="btn sm" onClick={() => setStartAt(now)} title="Start auf die aktuelle Position im Player setzen"><Crosshair size={13} />Start = Player</button>
                    <button className="btn sm" onClick={() => now > start + 0.5 && setDur(r1(Math.min(now - start, MAX_DUR)))} disabled={now <= start + 0.5} title="Ende auf die aktuelle Position im Player setzen"><Crosshair size={13} />Ende = Player</button>
                    <button className="btn sm" onClick={playSegment} disabled={embedError}>{segPlay ? <Pause size={13} /> : <Play size={13} />}{segPlay ? "Stopp" : "Segment abspielen"}</button>
                  </div>
                </div>

                <div className="ytb-warn"><AlertTriangle size={14} /><span>Fremdes Material kann Content ID auslösen. Nur kurz einsetzen. Kanal und Link werden an der Einblendung gespeichert.</span></div>

                {dl ? (
                  <div className="field"><span>{dl.status === "fertig" ? "Fertig" : `Lade ${clock(from)} – ${clock(to)} …`}
                    <em> {Math.round((dl.progress || 0) * 100)} %{dl.eta != null ? ` · noch ${clock(dl.eta)}` : ""}</em></span>
                    <div className="progress"><div className="bar" style={{ width: `${Math.round((dl.progress || 0) * 100)}%` }} /></div>
                  </div>
                ) : (
                  <div className="ytb-foot">
                    <div className="ytb-foot-left">
                      <a className="btn sm ghost" href={`${sel.url}&t=${Math.floor(start)}s`} target="_blank" rel="noreferrer"><ExternalLink size={13} />Auf YouTube öffnen</a>
                      {to - from > 30 && <span className="muted small">Laden dauert ca. {clock(Math.max(10, (to - from) / 1.8))} (YouTube drosselt)</span>}
                    </div>
                    <button className="btn primary" onClick={load} disabled={tooLate}>
                      <Download size={14} />{tooLate ? "Start liegt hinter dem Videoende" : `${clock(from)} – ${clock(to)} laden (${Math.round(to - from)} s)`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TimeField({ label, value, onChange }) {
  const [text, setText] = useState(clock(value, true));
  const [edit, setEdit] = useState(false);
  useEffect(() => { if (!edit) setText(clock(value, true)); }, [value, edit]);
  const commit = () => { const v = parseClock(text); setEdit(false); if (v != null) onChange(v); else setText(clock(value, true)); };
  return (
    <label className="field ytb-time"><span>{label}</span>
      <input value={text} onFocus={() => setEdit(true)} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </label>
  );
}

// Ganze Videolänge: wo liegt das Segment, wo steht der Player. Klick springt dorthin.
function Overview({ length, now, start, dur, from, to, onSeek }) {
  const ref = useRef(null);
  if (!length) return null;
  const pct = (t) => `${Math.min(100, Math.max(0, (t / length) * 100))}%`;
  const click = (e) => {
    const r = ref.current.getBoundingClientRect();
    onSeek(((e.clientX - r.left) / r.width) * length);
  };
  return (
    <div className="ytb-ov-wrap">
      <div className="ytb-ov" ref={ref} onClick={click} title="Klicken, um im Video zu springen">
        <div className="ytb-ov-buf" style={{ left: pct(from), width: `max(3px, ${pct(to - from)})` }} />
        <div className="ytb-ov-seg" style={{ left: pct(start), width: `max(3px, ${pct(dur)})` }} />
        <div className="ytb-head" style={{ left: pct(now) }} />
      </div>
      <div className="ytb-ov-scale"><span>0:00</span><span>ganzes Video</span><span>{clock(length)}</span></div>
    </div>
  );
}

// Zoom auf die Umgebung des Segments: Segment verschieben (ziehen), Ränder ziehen = Start/Ende ändern,
// Klick daneben = im Player dorthin springen.
function ZoomBar({ now, start, dur, from, to, length, onSeek, onChange }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const span = Math.max(30, Math.ceil((to - from + 16) / 10) * 10);
  const [win, setWin] = useState(() => Math.max(0, from - (span - (to - from)) / 2));
  // Fenster nachführen, wenn das Segment herausläuft (nicht während des Ziehens)
  useEffect(() => {
    if (drag.current) return;
    if (from < win || to > win + span) setWin(Math.max(0, Math.min(from - (span - (to - from)) / 2, (length || Infinity) - span)));
  }, [from, to, span]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = win + span;
  const pct = (t) => `${((t - win) / span) * 100}%`;
  const tAt = (x) => { const r = ref.current.getBoundingClientRect(); return win + ((x - r.left) / r.width) * span; };

  const down = (mode) => (e) => {
    e.stopPropagation();
    e.preventDefault();
    drag.current = { mode, t0: tAt(e.clientX), start, dur };
    const move = (ev) => {
      const d = drag.current;
      const dt = tAt(ev.clientX) - d.t0;
      if (d.mode === "move") onChange(Math.max(0, d.start + dt), d.dur);
      else if (d.mode === "l") { const s = Math.min(Math.max(0, d.start + dt), d.start + d.dur - 0.5); onChange(s, d.start + d.dur - s); }
      else onChange(d.start, d.dur + dt);
    };
    const up = () => { drag.current = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const step = span <= 30 ? 5 : span <= 60 ? 10 : span <= 180 ? 30 : 60;
  const ticks = [];
  for (let t = Math.ceil(win / step) * step; t <= end; t += step) ticks.push(t);

  return (
    <div className="ytb-zoom-wrap">
      <div className="ytb-zoom" ref={ref} onClick={(e) => onSeek(tAt(e.clientX))} title="Klicken, um im Video zu springen">
        {ticks.map((t) => <div key={t} className="ytb-tick" style={{ left: pct(t) }} />)}
        <div className="ytb-buf" style={{ left: pct(from), width: `${((to - from) / span) * 100}%` }} />
        <div className="ytb-seg" style={{ left: pct(start), width: `${(dur / span) * 100}%` }} onPointerDown={down("move")} onClick={(e) => e.stopPropagation()} title="Ziehen zum Verschieben">
          <span className="ytb-grip l" onPointerDown={down("l")} title="Start ziehen" />
          <span className="ytb-seg-label">{dur.toString().replace(".", ",")} s</span>
          <span className="ytb-grip r" onPointerDown={down("r")} title="Ende ziehen" />
        </div>
        {now >= win && now <= end && <div className="ytb-head" style={{ left: pct(now) }} />}
      </div>
      <div className="ytb-zoom-scale">
        {ticks.map((t) => <span key={t} style={{ left: pct(t) }}>{clock(t)}</span>)}
      </div>
    </div>
  );
}
