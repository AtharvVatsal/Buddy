import { create } from "zustand";
import { persist } from "zustand/middleware";
import { safeStorage } from "./storage";

interface LayoutState {
  /** How a session's timeline shows times: the clock, or time since the session started. */
  timelineTimes: "clock" | "since";
  setTimelineTimes: (times: "clock" | "since") => void;
}

/** How the frame is arranged: presentation only, kept across page loads. */
export const useLayout = create<LayoutState>()(
  persist(
    (set) => ({
      timelineTimes: "clock",
      setTimelineTimes: (times) => set({ timelineTimes: times }),
    }),
    { name: "buddy.layout", storage: safeStorage() },
  ),
);
