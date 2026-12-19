import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, Info } from "lucide-react";
import { subscribe } from "../toast.js";

const ICONS = { ok: CheckCircle2, bad: AlertTriangle, info: Info };

export default function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(
    () =>
      subscribe((t) => {
        setItems((list) => [...list, t]);
        setTimeout(() => setItems((list) => list.filter((x) => x.id !== t.id)), t.tone === "bad" ? 6000 : 2600);
      }),
    [],
  );
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => {
        const Icon = ICONS[t.tone] || Info;
        return (
          <div key={t.id} className={`toast ${t.tone}`}>
            <Icon size={16} />
            <span>{t.message}</span>
          </div>
        );
      })}
    </div>
  );
}
