import { create } from "zustand";

interface UiState {
  addProjectOpen: boolean;
  setAddProjectOpen: (open: boolean) => void;
}

/** Ephemeral UI flags that several distant components need (not persisted). */
export const useUi = create<UiState>((set) => ({
  addProjectOpen: false,
  setAddProjectOpen: (open) => set({ addProjectOpen: open }),
}));
