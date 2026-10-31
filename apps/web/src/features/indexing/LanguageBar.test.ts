import { describe, expect, it } from "vitest";
import { formatShare, toSlices } from "./LanguageBar";

const langs = (...pairs: [string, number][]) => pairs.map(([language, lines]) => ({ language, files: 1, lines }));

describe("toSlices", () => {
  it("returns nothing when there are no lines to chart", () => {
    expect(toSlices([])).toEqual([]);
    expect(toSlices(langs(["A", 0]))).toEqual([]);
  });

  it("computes shares that sum to one", () => {
    const slices = toSlices(langs(["TypeScript", 75], ["Python", 25]));
    expect(slices.map((s) => s.share)).toEqual([0.75, 0.25]);
  });

  it("folds languages beyond the limit into Other, keeping totals intact", () => {
    const slices = toSlices(langs(["A", 50], ["B", 20], ["C", 10], ["D", 8], ["E", 6], ["F", 4], ["G", 2]));
    expect(slices).toHaveLength(6);
    expect(slices.at(-1)).toMatchObject({ label: "Other (2)", lines: 6, files: 2 });
    expect(slices.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
  });

  it("gives each of the top series its own colour and uses the neutral one for Other", () => {
    const slices = toSlices(langs(["A", 6], ["B", 5], ["C", 4], ["D", 3], ["E", 2], ["F", 1]));
    expect(new Set(slices.slice(0, 5).map((s) => s.color)).size).toBe(5);
    expect(slices[5]!.color).toBe("var(--color-chart-other)");
  });
});

describe("formatShare", () => {
  it("rounds and never shows 0% for something present", () => {
    expect(formatShare(0.624)).toBe("62%");
    expect(formatShare(0.004)).toBe("<1%");
    expect(formatShare(1)).toBe("100%");
  });
});
