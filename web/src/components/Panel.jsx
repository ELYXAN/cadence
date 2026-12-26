import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ChevronRight, Ellipsis, Undo2 } from "lucide-react";

// Bausteine der Werkzeugleiste im Clip-Studio und der Shorts-Seiten: Abschnitt, Aufklapper, Schalter, „⋯“-Menü.

/** Abschnitt mit Überschrift. `action` steht rechts daneben. */
export function Block({ title, action, children }) {
  return (
    <section className="pb">
      {(title || action) && <div className="pb-head">{title && <h3>{title}</h3>}{action}</div>}
      {children}
    </section>
  );
}

/** Details, die man selten braucht: zu, bis man sie öffnet. */
export function Fold({ label, count, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="fold">
      <button className="fold-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} className={open ? "turned" : ""} />{label}{count != null && <span className="count">{count}</span>}
      </button>
      {open && <div className="fold-body">{children}</div>}
    </div>
  );
}

export function Toggle({ label, checked, onChange, disabled }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** items: [{ label, icon, onClick | href, danger, disabled }], leere Einträge fallen weg. */
export function Menu({ items, title = "Mehr" }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); box.current?.querySelector("button")?.focus(); } };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key, true); };
  }, [open]);
  const list = items.filter(Boolean);
  if (!list.length) return null;
  return (
    <div className="menu" ref={box}>
      <button className="icon-btn" aria-haspopup="menu" aria-expanded={open} title={title} onClick={() => setOpen(!open)}><Ellipsis size={16} /></button>
      {open && (
        <div className="menu-list" role="menu">
          {list.map(({ label, icon: Icon, onClick, href, danger, disabled, external }) => {
            const props = { role: "menuitem", className: `menu-item ${danger ? "danger" : ""}` };
            return href ? <a {...props} key={label} href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})} onClick={() => setOpen(false)}><Icon size={15} />{label}</a>
              : <button {...props} key={label} disabled={disabled} onClick={() => { setOpen(false); onClick(); }}><Icon size={15} />{label}</button>;
          })}
        </div>
      )}
    </div>
  );
}

/** Wie viele Clips hat das Video? Bei nur einem gibt es nichts zu unterscheiden, dann bleibt die Auswahl weg. */
export const ClipCount = createContext(2);

/** Gültigkeit einer Einstellung: ganzes Video oder nur dieser Clip. */
export default function Scope({ scope, setScope, own, onReset }) {
  const count = useContext(ClipCount);
  if (count < 2) return null;
  return (
    <div className="scope">
      {own && <button className="icon-btn sm" onClick={onReset} title="Wieder wie die anderen Clips"><Undo2 size={13} /></button>}
      <div className="segmented small">
        <button className={scope === "video" ? "active" : ""} onClick={() => setScope("video")} title="Änderungen gelten für alle Clips dieses Videos">Alle Clips</button>
        <button className={scope === "clip" ? "active" : ""} onClick={() => setScope("clip")} title="Änderungen gelten nur für diesen Clip">Nur dieser</button>
      </div>
    </div>
  );
}
