import type { HistoryActivity, MilestoneCandidate } from "@buddy/shared";
import { bucketStart } from "@/features/history/dates";

const DAY = 86_400_000;
/** The shortest stretch drawn: a day's work across the whole width would look like a lot more than it was. */
const MIN_SPAN = 7 * DAY;

export interface Range {
  start: number;
  end: number;
}

/**
 * What the Overview timeline covers, in milliseconds: from the first collected commit bucket (or, without collected
 * history, the oldest commit, session, note or finding it has) to now. Null when nothing is dated.
 */
export function timelineRange({ activity, times, now }: { activity: HistoryActivity | null; times: readonly string[]; now: number }): Range | null {
  const stamps = times.map((x) => Date.parse(x)).filter((x) => Number.isFinite(x));
  const first = activity?.from && activity.counts.length > 0 ? Date.parse(activity.from) : null;
  const all = first === null ? stamps : [first, ...stamps];
  if (all.length === 0) return null;
  const end = Math.max(now, ...all);
  return { start: Math.min(...all, end - MIN_SPAN), end };
}

/** Where a time falls across a width, clamped to its ends. */
export function place(r: Range, time: number, width: number): number {
  const f = (time - r.start) / Math.max(1, r.end - r.start);
  return Math.min(1, Math.max(0, f)) * width;
}

export interface Bar {
  start: number;
  end: number;
  count: number;
  /** Which bucket, so its name can be read out. */
  index: number;
}

/** One bar per day, week or month that has commits, spanning that bucket. */
export function commitBars(a: HistoryActivity): Bar[] {
  if (!a.from) return [];
  const bars: Bar[] = [];
  a.counts.forEach((count, index) => {
    if (count > 0) bars.push({ start: Date.parse(bucketStart(a, index)), end: Date.parse(bucketStart(a, index + 1)), count, index });
  });
  return bars;
}

/** `n` evenly spaced times from the start to the end, for the dates under the axis. */
export function ticks(r: Range, n: number): number[] {
  return Array.from({ length: n }, (_, i) => r.start + ((r.end - r.start) * i) / Math.max(1, n - 1));
}

/** A milestone candidate's stretch; one still going runs to the end of the timeline. */
export function periodSpan(m: Pick<MilestoneCandidate, "startedAt" | "endedAt" | "ongoing">, r: Range): Range {
  return { start: Date.parse(m.startedAt), end: m.ongoing ? r.end : Date.parse(m.endedAt) };
}
