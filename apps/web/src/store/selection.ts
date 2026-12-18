import { create } from "zustand";
import { persist } from "zustand/middleware";
import { safeStorage } from "./storage";

interface SelectionState {
  selectedProjectId: string | null;
  selectProject: (id: string | null) => void;
}

/** Which project is open: kept across page loads. */
export const useSelection = create<SelectionState>()(
  persist(
    (set) => ({
      selectedProjectId: null,
      selectProject: (id) => set({ selectedProjectId: id }),
    }),
    { name: "buddy.selection", storage: safeStorage() },
  ),
);
