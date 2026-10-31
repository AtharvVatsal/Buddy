import { create } from "zustand";
import { persist } from "zustand/middleware";

interface SelectionState {
  selectedProjectId: string | null;
  selectProject: (id: string | null) => void;
}

/** The only client-side state that outlives a page load: which project is open. */
export const useSelection = create<SelectionState>()(
  persist(
    (set) => ({
      selectedProjectId: null,
      selectProject: (id) => set({ selectedProjectId: id }),
    }),
    {
      name: "buddy.selection",
      // localStorage can throw (private mode / blocked storage); fall back to memory.
      storage: {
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
      },
    },
  ),
);
