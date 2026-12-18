import { describe, expect, it } from "vitest";
import { activityOf } from "../src/modules/intelligence/activity";

const t = (iso: string) => Date.parse(iso);

describe("commit activity over a project's life", () => {
  it("counts by day for a short history, with the quiet days as zeros, up to the collection time", () => {
    const a = activityOf([t("2026-10-31T09:00:00Z"), t("2026-10-31T22:00:00Z"), t("2026-11-02T08:00:00Z")], t("2026-11-04T12:00:00Z"));
    expect(a).toEqual({ unit: "day", from: "2026-10-31T00:00:00.000Z", counts: [2, 0, 1, 0, 0] });
  });

  it("counts by week, from the Monday of the first commit, for a history over 120 days", () => {
    const a = activityOf([t("2026-01-07T10:00:00Z"), t("2026-01-11T23:00:00Z"), t("2026-06-01T00:00:00Z")], t("2026-06-03T00:00:00Z"));
    expect(a.unit).toBe("week");
    expect(a.from).toBe("2026-01-05T00:00:00.000Z");
    expect(a.counts[0]).toBe(2);
    expect(a.counts.at(-1)).toBe(1);
    expect(a.counts.reduce((x, y) => x + y, 0)).toBe(3);
    expect(a.counts).toHaveLength(22);
  });

  it("counts by month for a history over three years", () => {
    const a = activityOf([t("2005-07-13T20:00:00Z"), t("2005-07-30T01:00:00Z"), t("2026-12-17T12:00:00Z")], t("2026-12-18T04:00:00Z"));
    expect(a.unit).toBe("month");
    expect(a.from).toBe("2005-07-01T00:00:00.000Z");
    expect(a.counts).toHaveLength(258);
    expect([a.counts[0], a.counts[1], a.counts.at(-1)]).toEqual([2, 0, 1]);
  });

  it("keeps a commit dated after the collection time, and answers no buckets for no commits", () => {
    expect(activityOf([t("2026-11-02T08:00:00Z")], t("2026-11-01T00:00:00Z")).counts).toEqual([1]);
    expect(activityOf([], t("2026-11-01T00:00:00Z"))).toEqual({ unit: "day", from: null, counts: [] });
  });
});
