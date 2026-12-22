import type { Memory, MemorySummary } from "@buddy/shared";
import { BRIEFING_PINNED, type MemoryFilters } from "./queries";

/** The summary, plus the one count it doesn't keep: pinned notes the briefing can carry (read from the list). */
export type ViewCounts = MemorySummary & { activePinned?: number };

/** The handbook's views. Each lists exactly the notes its count counts, so a count never disagrees with its list. */
export type ViewId = "active" | "review" | "never" | "pinned" | "outdated" | "archived";

export interface ViewMeta {
  label: string;
  /** What the view holds, said once under its title. */
  about: string;
  filters: MemoryFilters;
  /** Further narrowing the list API can't express; the count already matches it. */
  keep?: (m: Memory) => boolean;
  /** `undefined` while the number isn't known yet: no number is shown rather than a wrong one. */
  count: (s: ViewCounts) => number | undefined;
}

export const VIEW_ORDER: ViewId[] = ["active", "review", "never", "pinned", "outdated", "archived"];

export const VIEWS: Record<ViewId, ViewMeta> = {
  active: {
    label: "All active",
    about: "Grouped by kind, restrictions first: they reach every agent at session start.",
    filters: { status: "active" },
    count: (s) => s.byStatus.active,
  },
  review: {
    label: "Waiting for review",
    about: "Notes suggested by agents or found in your docs. No agent sees them until you approve them.",
    // archived suggestions stay in Archived (not reviewed); the summary's `unreviewed` already leaves them out
    filters: { verified: false },
    keep: (m) => m.status !== "archived",
    count: (s) => s.unreviewed,
  },
  never: {
    label: "Never given to an agent",
    about: "Reviewed, active notes Buddy hasn't handed to any agent yet. A clearer title, a related file or a pin helps one reach the next session.",
    filters: { status: "active", verified: true, given: "never" },
    count: (s) => s.neverGiven,
  },
  pinned: {
    label: "Pinned",
    about: "Reviewed, active pinned notes go into the session briefing while they fit.",
    filters: BRIEFING_PINNED,
    count: (s) => s.activePinned,
  },
  outdated: {
    label: "Outdated",
    about: "Left out of the session briefing. An agent that asks Buddy can still get one, marked outdated.",
    filters: { status: "outdated" },
    count: (s) => s.byStatus.outdated,
  },
  archived: {
    label: "Archived",
    about: "Kept for you, never given to an agent. Restore one to use it again.",
    filters: { status: "archived" },
    count: (s) => s.byStatus.archived,
  },
};

const NAMED: ViewId[] = ["pinned", "outdated", "archived"];

/** `?review=1` and `?given=never` are the links the Overview and attention already use; the rest are `?view=`. */
export function viewFrom(params: URLSearchParams): ViewId {
  if (params.get("review") === "1") return "review";
  if (params.get("given") === "never") return "never";
  const v = params.get("view") as ViewId | null;
  return v && NAMED.includes(v) ? v : "active";
}

export function withView(prev: URLSearchParams, view: ViewId): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const k of ["review", "given", "view", "m", "suggest"]) next.delete(k);
  if (view === "review") next.set("review", "1");
  else if (view === "never") next.set("given", "never");
  else if (view !== "active") next.set("view", view);
  return next;
}
