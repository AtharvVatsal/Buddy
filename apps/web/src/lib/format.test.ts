import { describe, expect, it } from "vitest";
import { describeChanges } from "@/features/git/CommitRail";
import { formatBytes, formatNumber, plural, timeAgo } from "./format";

describe("formatNumber and formatBytes", () => {
  it("groups thousands", () => {
    expect(formatNumber(96402)).toBe("96,402");
  });

  it("scales bytes to a readable unit", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(250 * 1024 * 1024)).toBe("250 MB");
  });
});

const NOW = new Date("2026-10-31T12:00:00Z").getTime();
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

describe("timeAgo", () => {
  it("uses friendly relative phrases", () => {
    expect(timeAgo(ago(10), NOW)).toBe("just now");
    expect(timeAgo(ago(5 * 60), NOW)).toBe("5 minutes ago");
    expect(timeAgo(ago(3 * 3600), NOW)).toBe("3 hours ago");
    expect(timeAgo(ago(24 * 3600), NOW)).toBe("yesterday");
    expect(timeAgo(ago(3 * 24 * 3600), NOW)).toBe("3 days ago");
  });
});

describe("plural", () => {
  it("pluralises by count", () => {
    expect(plural(1, "change")).toBe("1 change");
    expect(plural(2, "change")).toBe("2 changes");
    expect(plural(0, "change")).toBe("0 changes");
  });
});

describe("describeChanges", () => {
  it("returns null for a clean tree", () => {
    expect(describeChanges({ staged: 0, unstaged: 0, untracked: 0, conflicted: 0 })).toBeNull();
  });

  it("lists only the kinds that are present, conflicts first", () => {
    expect(describeChanges({ staged: 2, unstaged: 0, untracked: 3, conflicted: 1 })).toBe("1 conflict, 2 staged, 3 untracked");
  });
});
