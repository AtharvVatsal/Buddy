import type { CommitDetail, MilestoneCandidate } from "@buddy/shared";
import { daysBetween } from "./dates";

/** Commits read per step when walking a period's main line. */
export const COMMITS_PER_STEP = 10;
/** A gap between periods this long is shown as quiet time, when no pause rule already says so. */
const QUIET_DAYS = 14;

export interface LineStep {
  /** Newest first. */
  commits: CommitDetail[];
  /** The commit to carry on from, or null once the period's first commit (or a root) was read. */
  next: string | null;
  /** Why the walk stopped short: a commit that couldn't be read (`next` is that commit, to try again). */
  failed: string | null;
}

/**
 * Reads a period's main line, newest first: from `start` along first parents until `stopAt` (included) or `limit`
 * commits. Periods are cut along the default branch's first-parent line, so this meets every one of its line commits.
 * A commit that can't be read ends the step with what was read before it.
 */
export async function walkLine(get: (sha: string) => Promise<CommitDetail>, start: string, stopAt: string, limit: number): Promise<LineStep> {
  const commits: CommitDetail[] = [];
  let at: string | null = start;
  while (at !== null && commits.length < limit) {
    let c: CommitDetail;
    try {
      c = await get(at);
    } catch (err) {
      return { commits, next: at, failed: err instanceof Error ? err.message : String(err) };
    }
    commits.push(c);
    at = c.commit.sha === stopAt ? null : (c.commit.parents[0] ?? null);
  }
  return { commits, next: at, failed: null };
}

/**
 * Whether the checkout's newest commits are the whole collected history. They are commits the collection reaches, so
 * with the same count they are the same commits, and the history can be drawn one commit at a time.
 */
export function everyCommitKnown(collected: number, recent: readonly unknown[]): boolean {
  return collected > 0 && collected === recent.length;
}

export interface Placed {
  left: number;
  row: number;
}

/** Steps the label search may take before it gives up and the caller falls back to its compact form. */
const PLACE_BUDGET = 20_000;

/**
 * Where each label goes: on one of `rows` rows (0 is nearest the axis), starting at its dot, ending at it, or centred
 * on it, always inside 0..width and over its dot, so a vertical leader joins them. No two labels on a row come within
 * `gap` of each other, and no leader runs through a label on a lower row. A small search, since a greedy pass can
 * box a dot in under an earlier label. Null when there is no such layout (or it takes too long to find): the caller
 * then uses a compact form, never overlapping or clipped labels.
 */
export function placeLabels(items: readonly { x: number; width: number }[], width: number, rows: number, gap: number): Placed[] | null {
  const LEADER = 2;
  const out: (Placed & { x: number; to: number })[] = [];
  let steps = 0;
  const fits = (x: number, left: number, w: number, row: number) =>
    out.every((q) => {
      if (q.row === row) return left + w + gap <= q.left || left >= q.to + gap;
      // our leader passes rows below us; a label above us has its leader passing our row
      if (q.row < row) return x < q.left - LEADER || x > q.to + LEADER;
      return q.x < left - LEADER || q.x > left + w + LEADER;
    });
  const place = (i: number): boolean => {
    if (i === items.length) return true;
    const { x, width: w } = items[i]!;
    if (w > width) return false;
    const candidates = [...new Set([x, x - w, Math.min(Math.max(0, x - w / 2), width - w)])].filter((l) => l >= 0 && l + w <= width && l <= x && l + w >= x);
    for (let row = 0; row < rows; row++)
      for (const left of candidates) {
        if (++steps > PLACE_BUDGET) return false;
        if (!fits(x, left, w, row)) continue;
        out.push({ left, row, x, to: left + w });
        if (place(i + 1)) return true;
        out.pop();
      }
    return false;
  };
  return place(0) ? out.map(({ left, row }) => ({ left, row })) : null;
}

export interface MarkGroup extends Placed {
  /** Indexes of the first and last mark it stands for (marks in time order). */
  first: number;
  last: number;
  /** "3", or "2–5" for marks too close to number apart. */
  label: string;
  width: number;
  /** Where its leader meets the axis: the middle of its marks. */
  x: number;
}

/**
 * Numbered marks for commits too close to label in full, in time order. Neighbours merge into one range ("2–5") only
 * until every mark fits apart; every commit stays in exactly one mark.
 */
export function groupMarks(xs: readonly number[], measure: (label: string) => number, width: number, rows: number, gap: number): MarkGroup[] {
  let spans = xs.map((_, i) => ({ first: i, last: i }));
  for (;;) {
    const marks = spans.map(({ first, last }) => {
      const label = first === last ? String(first + 1) : `${first + 1}–${last + 1}`;
      return { first, last, label, width: measure(label), x: (xs[first]! + xs[last]!) / 2 };
    });
    const placed = placeLabels(marks, width, rows, gap);
    if (placed) return marks.map((m, i) => ({ ...m, ...placed[i]! }));
    if (spans.length === 1) return marks.map((m) => ({ ...m, left: Math.min(Math.max(0, m.x - m.width / 2), Math.max(0, width - m.width)), row: 0 }));
    // merge the two neighbouring marks whose commits are closest together
    let k = 0;
    for (let i = 1; i < spans.length - 1; i++) if (xs[spans[i + 1]!.first]! - xs[spans[i]!.last]! < xs[spans[k + 1]!.first]! - xs[spans[k]!.last]!) k = i;
    spans = [...spans.slice(0, k), { first: spans[k]!.first, last: spans[k + 1]!.last }, ...spans.slice(k + 2)];
  }
}

/** The period `?period=N` names, or the latest one. */
export function periodParam(periods: readonly MilestoneCandidate[], param: string | null): MilestoneCandidate | null {
  const n = param !== null && /^\d+$/.test(param) ? Number(param) : null;
  return periods.find((m) => m.index === n) ?? periods.at(-1) ?? null;
}

export interface EndText {
  text: string;
  label: "observed" | "documented";
}

/** What ended a period, a version once with every file that says it: "Tag v1.2", "Version 0.1.0 in CHANGELOG.md and package.json". Pauses are told as quiet time. */
export function endsText(m: MilestoneCandidate): EndText[] {
  const out: EndText[] = [];
  const versions = new Map<string, string[]>();
  for (const e of m.ends) {
    if (e.kind === "tag") out.push({ text: `Tag ${e.name}`, label: "observed" });
    else if (e.kind === "version" || e.kind === "changelog") versions.set(e.version, [...(versions.get(e.version) ?? []), e.path]);
  }
  for (const [v, paths] of versions) out.push({ text: `Version ${v} in ${[...new Set(paths)].join(" and ")}`, label: "documented" });
  return out;
}

/** Days without commits on the main line after a period: its pause, or the gap before the next one when it is long. */
export function quietAfter(m: MilestoneCandidate, next: MilestoneCandidate | undefined): number | null {
  const pause = m.ends.find((e) => e.kind === "pause");
  if (pause?.kind === "pause") return pause.days;
  if (!next) return null;
  const gap = daysBetween(m.endedAt, next.startedAt);
  return gap >= QUIET_DAYS ? gap : null;
}
