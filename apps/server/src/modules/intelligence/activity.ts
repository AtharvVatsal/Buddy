import type { HistoryActivity } from "@buddy/shared";

const DAY = 86_400_000;
/** Up to this span, a bar per day; up to three years, per week; beyond, per month. Keeps a chart under ~260 bars. */
const DAYS_BY_DAY = 120;
const DAYS_BY_WEEK = 3 * 365;

type Unit = HistoryActivity["unit"];

function startOf(unit: Unit, ms: number): number {
  const d = new Date(ms);
  if (unit === "month") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  // getUTCDay: Sunday is 0; weeks start on Monday
  return unit === "week" ? day - ((d.getUTCDay() + 6) % 7) * DAY : day;
}

function indexOf(unit: Unit, from: number, ms: number): number {
  if (unit === "month") {
    const a = new Date(from);
    const b = new Date(ms);
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  }
  return Math.floor((startOf(unit, ms) - from) / (unit === "week" ? 7 * DAY : DAY));
}

/** Commits per bucket over the whole history (author times in ms), up to `until` or the latest commit if later. */
export function activityOf(authoredAt: readonly number[], until: number): HistoryActivity {
  if (authoredAt.length === 0) return { unit: "day", from: null, counts: [] };
  let first = Infinity;
  let last = until;
  for (const t of authoredAt) {
    if (t < first) first = t;
    if (t > last) last = t;
  }
  const days = (last - first) / DAY;
  const unit: Unit = days <= DAYS_BY_DAY ? "day" : days <= DAYS_BY_WEEK ? "week" : "month";
  const from = startOf(unit, first);
  const counts = new Array<number>(indexOf(unit, from, last) + 1).fill(0);
  for (const t of authoredAt) counts[indexOf(unit, from, t)]! += 1;
  return { unit, from: new Date(from).toISOString(), counts };
}
