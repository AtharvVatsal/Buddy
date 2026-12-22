import type { Memory, MemoryCategory } from "@buddy/shared";
import { CATEGORY_META } from "./meta";
import type { ViewId } from "./views";

/** Restrictions first: they are the notes every agent receives at session start. Then the reasons, the shape, the rules, the open problems, the lessons. */
export const CHAPTER_ORDER: MemoryCategory[] = ["restriction", "decision", "architecture", "convention", "known_issue", "debugging_lesson"];

export interface Section {
  key: string;
  /** Null for a plain list (search results, the review queue), which has no chapter heading of its own. */
  title: string | null;
  about: string | null;
  kind: MemoryCategory | null;
  notes: Memory[];
}

/**
 * The handbook's order. Within a chapter the API's order stands (pinned first, then the latest change). Search
 * results keep their relevance ranking, and the review queue is one list. In the active view, suggestions nobody has
 * reviewed are set apart at the top, because no agent sees them and they shouldn't read as part of the handbook.
 */
export function arrange(notes: Memory[], { view, searching }: { view: ViewId; searching: boolean }): Section[] {
  if (searching || view === "review") return notes.length ? [{ key: searching ? "results" : "queue", title: null, about: null, kind: null, notes }] : [];
  const sections: Section[] = [];
  let rest = notes;
  if (view === "active") {
    const waiting = notes.filter((m) => !m.verified);
    rest = notes.filter((m) => m.verified);
    if (waiting.length)
      sections.push({ key: "waiting", title: "Waiting for your review", about: "No agent sees these until you approve them.", kind: null, notes: waiting });
  }
  for (const kind of CHAPTER_ORDER) {
    const inKind = rest.filter((m) => m.category === kind);
    if (inKind.length) sections.push({ key: kind, title: CATEGORY_META[kind].chapter, about: null, kind, notes: inKind });
  }
  return sections;
}

export function kindCounts(notes: Memory[]): Record<MemoryCategory, number> {
  const out = Object.fromEntries(CHAPTER_ORDER.map((k) => [k, 0])) as Record<MemoryCategory, number>;
  for (const m of notes) out[m.category] += 1;
  return out;
}

/** After a decision removes `id` from a list, the note to open next: the one after it, else the one before. */
export function nextAfter(ids: string[], id: string): string | null {
  const at = ids.indexOf(id);
  if (at === -1) return null;
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/** The view a note belongs in, to offer when a link opened it somewhere it isn't listed. */
export function homeView(m: Memory): ViewId {
  if (m.status === "archived") return "archived";
  if (m.status === "outdated") return "outdated";
  if (!m.verified) return "review";
  return "active";
}

export interface Word {
  text: string;
  tone: "accent" | "signal" | "quiet";
}

/** "1 file missing", "2 files renamed", "1 file missing, 1 renamed": a rename isn't counted as a missing file. */
export function missingLabel(gone: number, renamed: number): string {
  const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
  if (renamed === 0) return `${files(gone)} missing`;
  if (gone === 0) return `${files(renamed)} renamed`;
  return `${files(gone)} missing, ${renamed} renamed`;
}

/** A note's state in words, beside its title. Never colour alone. */
export function stateWords(m: Memory): Word[] {
  const out: Word[] = [];
  // an archived note keeps its pin and review state, but neither is live while it is archived
  if (m.status === "archived") {
    out.push({ text: "Archived", tone: "quiet" });
    if (m.pinned) out.push({ text: "Pinned if restored", tone: "quiet" });
    if (!m.verified) out.push({ text: "Not reviewed", tone: "quiet" });
    return out;
  }
  if (m.pinned) out.push({ text: "Pinned", tone: "accent" });
  if (m.status === "outdated") out.push({ text: "Outdated", tone: "signal" });
  if (!m.verified) out.push({ text: "Waiting for review", tone: "signal" });
  if (m.missingFiles.length > 0) out.push({ text: missingLabel(m.missingFiles.length - m.movedFiles.length, m.movedFiles.length), tone: "signal" });
  return out;
}
