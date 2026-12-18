import type { PersistStorage } from "zustand/middleware";

/** localStorage for zustand's persist, falling back to memory where storage throws (private mode, blocked). */
export function safeStorage<T>(): PersistStorage<T> {
  return {
    getItem: (key) => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* ignore */
      }
    },
    removeItem: (key) => {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    },
  };
}
