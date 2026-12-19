import { useEffect, useState } from "react";

// Zustand, der einen Seitenwechsel in der App übersteht (z. B. kurz zu „Masken“ und zurück).
// Liegt in sessionStorage: gilt für diesen Browser-Tab, nach dem Schließen ist er weg.
export function useSessionState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw != null ? JSON.parse(raw) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Speicher voll/gesperrt – dann eben nicht merken */
    }
  }, [key, value]);
  return [value, setValue];
}

export function clearSessionState(prefix) {
  Object.keys(sessionStorage).filter((k) => k.startsWith(prefix)).forEach((k) => sessionStorage.removeItem(k));
}
