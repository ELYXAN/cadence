import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from "lucide-react";

/*
 * Datums- und Zeitauswahl im shadcn-Stil (ersetzt die nicht gestaltbaren Browser-Picker).
 * Werte bleiben Strings wie bei den nativen Feldern: "YYYY-MM-DD", "HH:MM", "YYYY-MM-DDTHH:MM".
 */

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => {
  const [y, m, d] = (k || "").split("-").map(Number);
  return y ? new Date(y, m - 1, d) : null;
};
const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

// ---------------------------------------------------------------- Popover (fixiert, damit Modals es nicht abschneiden)
function usePopover() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const [pos, setPos] = useState(null);

  const place = () => {
    const t = triggerRef.current?.getBoundingClientRect();
    const p = panelRef.current?.getBoundingClientRect();
    if (!t) return;
    const h = p?.height || 320;
    const w = p?.width || 280;
    const below = window.innerHeight - t.bottom;
    const top = below < h + 12 && t.top > h + 12 ? t.top - h - 6 : t.bottom + 6;
    const left = Math.min(Math.max(8, t.left), window.innerWidth - w - 8);
    setPos({ top, left });
  };

  useLayoutEffect(() => {
    if (open) place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (!panelRef.current?.contains(e.target) && !triggerRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); } };
    const onMove = () => place();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const panel = (children, className = "") =>
    open &&
    createPortal(
      <div
        ref={panelRef}
        className={`popover ${className}`}
        style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden", top: 0, left: 0 }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>,
      document.body,
    );

  return { open, setOpen, triggerRef, panel };
}

// ---------------------------------------------------------------- Datum
export function DatePicker({ value, onChange, min, placeholder = "Datum wählen" }) {
  const { open, setOpen, triggerRef, panel } = usePopover();
  const selected = parseKey(value);
  const minDate = parseKey(min);
  const [month, setMonth] = useState(() => selected || new Date());

  useEffect(() => {
    if (open) setMonth(selected || new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const todayKey = keyOf(new Date());
  const pick = (d) => { onChange(keyOf(d)); setOpen(false); };
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const disabled = (d) => minDate && d < minDate;

  return (
    <>
      <button type="button" ref={triggerRef} className={`picker-trigger ${open ? "open" : ""}`} onClick={() => setOpen(!open)}>
        <CalendarDays size={15} />
        <span className={selected ? "" : "placeholder"}>
          {selected ? selected.toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : placeholder}
        </span>
      </button>
      {panel(
        <div className="dp">
          <div className="dp-head">
            <button type="button" className="icon-btn sm" onClick={() => shift(-1)} title="Vorheriger Monat"><ChevronLeft size={15} /></button>
            <strong>{month.toLocaleDateString("de-DE", { month: "long", year: "numeric" })}</strong>
            <button type="button" className="icon-btn sm" onClick={() => shift(1)} title="Nächster Monat"><ChevronRight size={15} /></button>
          </div>
          <div className="dp-grid">
            {WEEKDAYS.map((w) => <span key={w} className="dp-wd">{w}</span>)}
            {days.map((d) => {
              const k = keyOf(d);
              const cls = [
                "dp-day",
                d.getMonth() !== month.getMonth() && "outside",
                k === todayKey && "today",
                k === value && "selected",
              ].filter(Boolean).join(" ");
              return (
                <button type="button" key={k} className={cls} disabled={disabled(d)} onClick={() => pick(d)}>
                  {d.getDate()}
                </button>
              );
            })}
          </div>
          <div className="dp-foot">
            <button type="button" className="btn ghost sm" disabled={disabled(new Date(new Date().setHours(0, 0, 0, 0)))} onClick={() => pick(new Date())}>Heute</button>
            <button type="button" className="btn ghost sm" onClick={() => pick(tomorrow)}>Morgen</button>
          </div>
        </div>,
        "dp-pop",
      )}
    </>
  );
}

// ---------------------------------------------------------------- Uhrzeit
const QUICK = ["09:00", "12:00", "15:00", "17:00", "18:00", "20:00"];

export function TimePicker({ value, onChange, step = 5 }) {
  const { open, setOpen, triggerRef, panel } = usePopover();
  const [h, m] = (value || "18:00").split(":");
  const hours = Array.from({ length: 24 }, (_, i) => pad(i));
  const minutes = Array.from({ length: 60 / step }, (_, i) => pad(i * step));
  if (m && !minutes.includes(m)) minutes.push(m), minutes.sort();
  const hourCol = useRef(null);
  const minCol = useRef(null);

  useLayoutEffect(() => {
    if (!open) return;
    for (const col of [hourCol.current, minCol.current]) {
      const el = col?.querySelector(".selected");
      if (el) col.scrollTop = el.offsetTop - col.clientHeight / 2 + el.clientHeight / 2;
    }
  }, [open]);

  return (
    <>
      <button type="button" ref={triggerRef} className={`picker-trigger ${open ? "open" : ""}`} onClick={() => setOpen(!open)}>
        <Clock size={15} />
        <span className={value ? "" : "placeholder"}>{value ? `${value} Uhr` : "Uhrzeit wählen"}</span>
      </button>
      {panel(
        <div className="tp">
          <div className="tp-quick">
            {QUICK.map((q) => (
              <button type="button" key={q} className={`tp-chip ${q === value ? "selected" : ""}`} onClick={() => { onChange(q); setOpen(false); }}>{q}</button>
            ))}
          </div>
          <div className="tp-cols">
            <div className="tp-col" ref={hourCol}>
              <span className="tp-label">Std.</span>
              {hours.map((x) => (
                <button type="button" key={x} className={`tp-cell ${x === h ? "selected" : ""}`} onClick={() => onChange(`${x}:${m || "00"}`)}>{x}</button>
              ))}
            </div>
            <div className="tp-col" ref={minCol}>
              <span className="tp-label">Min.</span>
              {minutes.map((x) => (
                <button type="button" key={x} className={`tp-cell ${x === m ? "selected" : ""}`} onClick={() => { onChange(`${h || "18"}:${x}`); setOpen(false); }}>{x}</button>
              ))}
            </div>
          </div>
        </div>,
        "tp-pop",
      )}
    </>
  );
}

// ---------------------------------------------------------------- Datum + Uhrzeit ("YYYY-MM-DDTHH:MM")
export function DateTimePicker({ value, onChange, min }) {
  const [date, time] = (value || "").split("T");
  return (
    <div className="dtp">
      <DatePicker value={date} min={min} onChange={(d) => onChange(`${d}T${time || "18:00"}`)} />
      <TimePicker value={time} onChange={(t) => onChange(`${date}T${t}`)} />
    </div>
  );
}
