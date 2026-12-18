import { create } from "zustand";
import { persist } from "zustand/middleware";
import { safeStorage } from "./storage";

/** Below this width the sidebar starts collapsed until the developer chooses otherwise. */
export const WIDE_ENOUGH_FOR_SIDEBAR = 1280;

interface LayoutState {
  /** The developer's choice; null until they make one. */
  sidebarCollapsed: boolean | null;
  setSidebarCollapsed: (collapsed: boolean) => void;
  /** How a session's timeline shows times: the clock, or time since the session started. */
  timelineTimes: "clock" | "since";
  setTimelineTimes: (times: "clock" | "since") => void;
}

/** How the frame is arranged: presentation only, kept across page loads. */
export const useLayout = create<LayoutState>()(
  persist(
    (set) => ({
      sidebarCollapsed: null,
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      timelineTimes: "clock",
      setTimelineTimes: (times) => set({ timelineTimes: times }),
    }),
    { name: "buddy.layout", storage: safeStorage() },
  ),
);

/** Whether the sidebar is collapsed: the developer's choice, else collapsed on narrower windows. */
export function useSidebarCollapsed(): [boolean, (collapsed: boolean) => void] {
  const chosen = useLayout((s) => s.sidebarCollapsed);
  const set = useLayout((s) => s.setSidebarCollapsed);
  const auto = typeof window !== "undefined" && window.innerWidth < WIDE_ENOUGH_FOR_SIDEBAR;
  return [chosen ?? auto, set];
}
