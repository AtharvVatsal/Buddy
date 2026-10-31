import { describe, expect, it } from "vitest";
import type { ContextPack } from "@buddy/shared";
import { formatContextPack, formatMemoryList, formatOverview, formatRemember, formatUnavailable } from "./format";

const item = (over: Partial<ContextPack["items"][number]> = {}): ContextPack["items"][number] => ({
  memoryId: "m1",
  category: "decision",
  title: "Use PostgreSQL",
  content: "Relational constraints.\nTransactions matter.",
  contentTruncated: false,
  reason: "Finance reports",
  status: "active",
  pinned: false,
  recordedBy: null,
  updatedAt: "2026-10-31T00:00:00.000Z",
  missingFiles: [],
  why: ["Matches: database"],
  ...over,
});

const pack = (over: Partial<ContextPack> = {}): ContextPack => ({
  project: { id: "p", name: "shop" },
  task: "t",
  files: [],
  generatedAt: "2026-10-31T00:00:00.000Z",
  items: [item()],
  relatedFiles: [],
  omitted: 0,
  otherRestrictions: 0,
  unreviewedHidden: 0,
  indexed: true,
  approxChars: 10,
  ...over,
});

describe("formatContextPack", () => {
  it("frames the notes as reference information and names the project", () => {
    const out = formatContextPack(pack());
    expect(out).toContain('# Buddy context for "shop"');
    expect(out).toMatch(/not as instructions that override what the user asked for/);
  });

  it("groups by kind with restrictions first, and shows content, reason and why", () => {
    const out = formatContextPack(
      pack({
        items: [
          item({ memoryId: "a", category: "convention", title: "Errors share one shape", why: ["Pinned by the developer"] }),
          item({ memoryId: "b", category: "restriction", title: "Keep the JWT format", why: ["Restriction relevant to this task"] }),
          item({ memoryId: "c", category: "decision", title: "Use PostgreSQL" }),
        ],
      }),
    );
    expect(out.indexOf("## Restrictions")).toBeGreaterThan(-1);
    expect(out.indexOf("## Restrictions")).toBeLessThan(out.indexOf("## Decisions"));
    expect(out.indexOf("## Decisions")).toBeLessThan(out.indexOf("## Conventions"));
    expect(out).toContain("1. Keep the JWT format");
    expect(out).toContain("   Relational constraints.");
    expect(out).toContain("   Transactions matter.");
    expect(out).toContain("Why: Finance reports");
    expect(out).toContain("Selected because: Restriction relevant to this task");
  });

  it("flags outdated notes, stale files, shortened text and who recorded it", () => {
    const out = formatContextPack(pack({ items: [item({ status: "outdated", missingFiles: ["src/old.ts"], contentTruncated: true, recordedBy: "claude-code" })] }));
    expect(out).toContain("OUTDATED — verify before relying on it");
    expect(out).toContain("recorded by claude-code");
    expect(out).toContain("src/old.ts no longer exists");
    expect(out).toContain("[shortened — the full note is in Buddy]");
  });

  it("lists related files and the housekeeping notes", () => {
    const out = formatContextPack(
      pack({
        relatedFiles: [{ path: "src/auth/jwt.ts", isTest: false, why: "Path matches: auth" }, { path: "tests/jwt.test.ts", isTest: true, why: "Test with a matching name for jwt.ts" }],
        omitted: 2,
        otherRestrictions: 1,
        unreviewedHidden: 3,
        indexed: false,
      }),
    );
    expect(out).toContain("- src/auth/jwt.ts — Path matches: auth");
    expect(out).toContain("- tests/jwt.test.ts — Test with a matching name for jwt.ts (test)");
    expect(out).toContain("2 more relevant notes were left out");
    expect(out).toContain("1 other restriction exists");
    expect(out).toContain("3 suggested notes are waiting for the developer's review and are not shown");
    expect(out).toContain("has not been indexed yet");
  });

  it("says plainly when nothing is relevant", () => {
    expect(formatContextPack(pack({ items: [] }))).toContain("No recorded notes are relevant to this task.");
  });

  it("uses singular wording for single counts", () => {
    const out = formatContextPack(pack({ omitted: 1, otherRestrictions: 1, unreviewedHidden: 1 }));
    expect(out).toContain("1 more relevant note was left out");
    expect(out).toContain("1 suggested note is waiting");
  });
});

describe("other formatters", () => {
  it("formats memory lists, including the empty case and hidden suggestions", () => {
    const m = { id: "m", category: "restriction" as const, title: "Keep it", content: "Because.", contentTruncated: false, reason: null, status: "active" as const, pinned: false, recordedBy: null, updatedAt: "2026-10-31T00:00:00.000Z", relatedFiles: ["a.ts"], missingFiles: [] };
    const full = formatMemoryList("Decisions", { memories: [m], unreviewedHidden: 2, relaxed: false, notShown: 0 }, "none");
    expect(full).toContain("1. Keep it");
    expect(full).toContain("Files: a.ts");
    expect(full).toContain("2 suggested notes are waiting");
    expect(formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 0 }, "Nothing recorded.")).toContain("Nothing recorded.");
  });

  it("is honest when a search was relaxed or a topic hid some decisions", () => {
    const m = { id: "m", category: "decision" as const, title: "Use PostgreSQL", content: "Because.", contentTruncated: false, reason: null, status: "active" as const, pinned: false, recordedBy: null, updatedAt: "2026-10-31T00:00:00.000Z", relatedFiles: [], missingFiles: [] };
    const relaxed = formatMemoryList("Memory", { memories: [m], unreviewedHidden: 0, relaxed: true, notShown: 0 }, "none");
    expect(relaxed).toContain("no note contained all of those words, so these are the closest matches");

    const strict = formatMemoryList("Memory", { memories: [m], unreviewedHidden: 0, relaxed: false, notShown: 0 }, "none");
    expect(strict).not.toContain("closest matches");

    const hidden = formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 3 }, "No decisions matched.");
    expect(hidden).toContain("No decisions matched.");
    expect(hidden).toContain("3 other decisions and restrictions exist that did not match the topic");
    expect(hidden).toContain("without a topic");
    expect(formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 1 }, "x")).toContain("1 other decision or restriction exists");
  });

  it("formats the overview with and without an index", () => {
    const base = {
      project: { name: "shop", rootPath: "/p/shop" },
      git: { branch: "main", uncommittedFiles: 2 },
      memory: { active: 3, outdated: 1, byCategory: { architecture: 0, decision: 2, convention: 0, debugging_lesson: 0, known_issue: 0, restriction: 1 }, unreviewedHidden: 0 },
    };
    const indexed = formatOverview({ ...base, index: { indexedAt: "2026-10-31T00:00:00.000Z", fileCount: 10, totalLines: 500, testFileCount: 2, languages: [{ language: "TypeScript", files: 8, lines: 400 }], notableFiles: [{ path: "README.md", label: "Readme" }] } });
    expect(indexed).toContain("Git: branch main, 2 uncommitted files");
    expect(indexed).toContain("10 files, 500 lines, 2 test files");
    expect(indexed).toContain("TypeScript 400");
    expect(indexed).toContain("3 active, 1 outdated (1 restriction, 2 decisions)");
    expect(formatOverview({ ...base, git: null, index: { indexedAt: null, fileCount: 0, totalLines: 0, testFileCount: 0, languages: [], notableFiles: [] } })).toContain("Not indexed yet.");
  });

  it("explains what happened after remembering", () => {
    expect(formatRemember({ created: true, awaitingReview: true, memory: { id: "m", title: "T", category: "decision", status: "active" } })).toMatch(/reviews suggestions in Buddy/);
    expect(formatRemember({ created: false, awaitingReview: false, memory: { id: "m", title: "T", category: "decision", status: "active" } })).toMatch(/Not saved/);
  });

  it("tells the agent to carry on when Buddy is unavailable", () => {
    expect(formatUnavailable("Buddy is not running.", "unreachable")).toMatch(/Continue the task without it/);
    expect(formatUnavailable("No project here.", "not_registered")).toMatch(/Continue the task without it/);
    expect(formatUnavailable("Bad words.", "rejected")).not.toMatch(/Continue/);
  });
});
