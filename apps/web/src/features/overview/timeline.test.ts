import { describe, expect, it } from "vitest";
import type { HistoryActivity, MilestoneCandidate } from "@buddy/shared";
import { commitBars, periodSpan, place, ticks, timelineRange } from "./timeline";

const DAY = 86_400_000;
const t = (iso: string) => Date.parse(iso);
const NOW = t("2026-12-21T12:00:00.000Z");
const daily: HistoryActivity = { unit: "day", from: "2026-12-01T00:00:00.000Z", counts: [3, 0, 5, 1] };

describe("the span the Overview timeline covers", () => {
  it("runs from the first commit bucket to now when the history is collected", () => {
    expect(timelineRange({ activity: daily, times: [], now: NOW })).toEqual({ start: t("2026-12-01T00:00:00.000Z"), end: NOW });
  });

  it("starts earlier when a session or note is older than the first commit", () => {
    const r = timelineRange({ activity: daily, times: ["2026-11-20T08:00:00.000Z"], now: NOW })!;
    expect(r.start).toBe(t("2026-11-20T08:00:00.000Z"));
  });

  it("without collected history, runs from the oldest dated thing it has to now", () => {
    const r = timelineRange({ activity: null, times: ["2026-12-10T00:00:00.000Z", "2026-12-02T00:00:00.000Z"], now: NOW })!;
    expect(r).toEqual({ start: t("2026-12-02T00:00:00.000Z"), end: NOW });
  });

  it("covers at least a week, so one day's work doesn't fill the whole width", () => {
    const r = timelineRange({ activity: null, times: ["2026-12-21T09:00:00.000Z"], now: NOW })!;
    expect(r.end - r.start).toBe(7 * DAY);
    expect(r.end).toBe(NOW);
  });

  it("has nothing to cover when there is nothing dated", () => {
    expect(timelineRange({ activity: null, times: [], now: NOW })).toBeNull();
    expect(timelineRange({ activity: { unit: "day", from: null, counts: [] }, times: [], now: NOW })).toBeNull();
  });
});

describe("placing things along it", () => {
  const range = { start: t("2026-12-01T00:00:00.000Z"), end: t("2026-12-11T00:00:00.000Z") };

  it("maps a time to a distance across the width, clamped to the ends", () => {
    expect(place(range, t("2026-12-06T00:00:00.000Z"), 1000)).toBe(500);
    expect(place(range, t("2026-11-01T00:00:00.000Z"), 1000)).toBe(0);
    expect(place(range, t("2027-01-01T00:00:00.000Z"), 1000)).toBe(1000);
  });

  it("draws one bar per bucket that has commits, as wide as its bucket", () => {
    const bars = commitBars(daily);
    expect(bars.map((b) => b.count)).toEqual([3, 5, 1]);
    expect(bars[1]).toMatchObject({ start: t("2026-12-03T00:00:00.000Z"), end: t("2026-12-04T00:00:00.000Z") });
  });

  it("cuts week and month buckets at their real edges", () => {
    const weekly = commitBars({ unit: "week", from: "2026-11-02T00:00:00.000Z", counts: [0, 4] });
    expect(weekly[0]).toMatchObject({ start: t("2026-11-09T00:00:00.000Z"), end: t("2026-11-16T00:00:00.000Z"), count: 4 });
    const monthly = commitBars({ unit: "month", from: "2026-01-01T00:00:00.000Z", counts: [2] });
    expect(monthly[0]).toMatchObject({ start: t("2026-01-01T00:00:00.000Z"), end: t("2026-02-01T00:00:00.000Z") });
  });

  it("puts evenly spaced dates under the axis, ending at the end", () => {
    const marks = ticks(range, 5);
    expect(marks).toHaveLength(5);
    expect(marks[0]).toBe(range.start);
    expect(marks[4]).toBe(range.end);
  });

  it("stretches a period that is still going to the end of the timeline", () => {
    const m = { startedAt: "2026-12-05T00:00:00.000Z", endedAt: "2026-12-08T00:00:00.000Z", ongoing: true } as MilestoneCandidate;
    expect(periodSpan(m, range)).toEqual({ start: t("2026-12-05T00:00:00.000Z"), end: range.end });
    expect(periodSpan({ ...m, ongoing: false }, range)).toEqual({ start: t("2026-12-05T00:00:00.000Z"), end: t("2026-12-08T00:00:00.000Z") });
  });
});
