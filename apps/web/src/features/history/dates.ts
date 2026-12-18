import type { HistoryActivity } from "@buddy/shared";

const DAY = 86_400_000;
const DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };

/** "Oct 31, 2026", in local time (commit times), or in UTC for activity buckets, which the server cuts in UTC. */
export const day = (iso: string, utc = false) => new Date(iso).toLocaleDateString(undefined, utc ? { ...DATE, timeZone: "UTC" } : DATE);

/** "Oct 31 – Nov 1, 2026", "Dec 28, 2025 – Jan 3, 2026", or "Dec 10, 2026 – now" for a stretch nothing ends yet. */
export function span(start: string, end: string | null): string {
  if (end === null) return `${day(start)} – now`;
  const a = new Date(start);
  const b = new Date(end);
  if (a.getFullYear() !== b.getFullYear()) return `${day(start)} – ${day(end)}`;
  const short = a.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return day(start) === day(end) ? day(end) : `${short} – ${day(end)}`;
}

/** Whole days between two times. */
export const daysBetween = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / DAY);

/** The start of bucket `i`, as an ISO time. */
export function bucketStart(a: HistoryActivity, i: number): string {
  const from = new Date(a.from!);
  if (a.unit === "month") return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1)).toISOString();
  return new Date(from.getTime() + i * (a.unit === "week" ? 7 : 1) * DAY).toISOString();
}

/** How a bucket reads: "Nov 4, 2026", "week of Dec 14, 2026", "Dec 2026". */
export function bucketName(a: HistoryActivity, i: number): string {
  const start = bucketStart(a, i);
  if (a.unit === "month") return new Date(start).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
  return a.unit === "week" ? `week of ${day(start, true)}` : day(start, true);
}

/** Where a time falls along the chart, from 0 (start of the first bucket) to 1 (end of the last), clamped. */
export function position(a: HistoryActivity, iso: string): number {
  const n = a.counts.length;
  if (n === 0 || !a.from) return 0;
  const from = new Date(a.from);
  const t = new Date(iso);
  let buckets: number;
  if (a.unit === "month") {
    const months = (t.getUTCFullYear() - from.getUTCFullYear()) * 12 + (t.getUTCMonth() - from.getUTCMonth());
    const start = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1);
    const next = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
    buckets = months + (t.getTime() - start) / (next - start);
  } else {
    buckets = (t.getTime() - from.getTime()) / ((a.unit === "week" ? 7 : 1) * DAY);
  }
  return Math.min(1, Math.max(0, buckets / n));
}
