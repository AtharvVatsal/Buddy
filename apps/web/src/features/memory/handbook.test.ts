import { describe, expect, it } from "vitest";
import type { Memory, MemorySummary, SessionSummary } from "@buddy/shared";
import { makeMemory, makeSession } from "@/test/fakeApi";
import { arrange, CHAPTER_ORDER, homeView, kindCounts, nextAfter, stateWords } from "./handbook";
import { delivery, files, origin, review, sessionCandidates } from "./provenance";
import { VIEWS, viewFrom, withView } from "./views";

const note = (over: Partial<Memory>) => makeMemory({ id: Math.random().toString(36).slice(2), ...over });
const summary: MemorySummary = { total: 9, pinned: 2, unreviewed: 3, neverGiven: 4, byStatus: { active: 6, outdated: 2, archived: 1 }, byCategory: { architecture: 1, decision: 2, convention: 1, debugging_lesson: 1, known_issue: 1, restriction: 2 } };

describe("views", () => {
  it("reads the view from the address, keeping the links other pages already use", () => {
    expect(viewFrom(new URLSearchParams(""))).toBe("active");
    expect(viewFrom(new URLSearchParams("review=1"))).toBe("review");
    expect(viewFrom(new URLSearchParams("given=never"))).toBe("never");
    expect(viewFrom(new URLSearchParams("view=archived"))).toBe("archived");
    expect(viewFrom(new URLSearchParams("view=nonsense"))).toBe("active");
  });

  it("writes one canonical address per view and drops the open note and one-off flags", () => {
    const from = new URLSearchParams("review=1&m=x&suggest=docs&keep=1");
    expect(withView(from, "pinned").toString()).toBe("keep=1&view=pinned");
    expect(withView(from, "never").toString()).toBe("keep=1&given=never");
    expect(withView(from, "review").toString()).toBe("keep=1&review=1");
    expect(withView(from, "active").toString()).toBe("keep=1");
  });

  it("Pinned holds the notes the briefing can carry, and Waiting for review leaves archived suggestions out", () => {
    expect(VIEWS.pinned.filters).toEqual({ status: "active", verified: true, pinned: true });
    const keep = VIEWS.review.keep ?? (() => true);
    expect(keep(note({ verified: false, status: "active" }))).toBe(true);
    expect(keep(note({ verified: false, status: "outdated" }))).toBe(true);
    expect(keep(note({ verified: false, status: "archived" }))).toBe(false);
  });

  it("counts each view with the number the summary keeps for it", () => {
    expect(VIEWS.active.count(summary)).toBe(6);
    expect(VIEWS.review.count(summary)).toBe(3);
    expect(VIEWS.never.count(summary)).toBe(4);
    // the summary's pinned number counts every status; the view counts what the briefing can carry
    expect(VIEWS.pinned.count({ ...summary, activePinned: 1 })).toBe(1);
    expect(VIEWS.pinned.count(summary)).toBeUndefined();
    expect(VIEWS.outdated.count(summary)).toBe(2);
    expect(VIEWS.archived.count(summary)).toBe(1);
  });

  it("asks the API for the notes the summary counted", () => {
    // never given: reviewed, active and never handed over, which is what the summary's neverGiven counts
    expect(VIEWS.never.filters).toEqual({ status: "active", verified: true, given: "never" });
    expect(VIEWS.review.filters).toEqual({ verified: false });
    expect(VIEWS.active.filters).toEqual({ status: "active" });
  });
});

describe("arranging notes into a handbook", () => {
  const conv = note({ category: "convention", title: "c" });
  const rule = note({ category: "restriction", title: "r" });
  const dec = note({ category: "decision", title: "d" });
  const sug = note({ category: "restriction", title: "s", verified: false, sourceAgent: "claude-code" });

  it("puts restrictions first, because they reach every agent, and skips empty chapters", () => {
    expect(CHAPTER_ORDER[0]).toBe("restriction");
    const sections = arrange([conv, dec, rule], { view: "archived", searching: false });
    expect(sections.map((s) => s.key)).toEqual(["restriction", "decision", "convention"]);
    expect(sections[0]!.title).toBe("Restrictions");
  });

  it("keeps suggestions waiting for review out of the chapters of the active view", () => {
    const sections = arrange([conv, sug, rule], { view: "active", searching: false });
    expect(sections.map((s) => s.key)).toEqual(["waiting", "restriction", "convention"]);
    expect(sections[0]!.notes).toEqual([sug]);
    expect(sections[1]!.notes).toEqual([rule]);
  });

  it("keeps the search's order: a relevance ranking isn't regrouped", () => {
    const sections = arrange([conv, rule, dec], { view: "active", searching: true });
    expect(sections).toHaveLength(1);
    expect(sections[0]!.notes).toEqual([conv, rule, dec]);
  });

  it("lists the review queue as one list, in the API's order", () => {
    const a = note({ verified: false, category: "decision" });
    const b = note({ verified: false, category: "restriction" });
    expect(arrange([a, b], { view: "review", searching: false }).map((s) => s.notes)).toEqual([[a, b]]);
  });

  it("counts kinds in what is listed", () => {
    expect(kindCounts([conv, rule, sug])).toMatchObject({ restriction: 2, convention: 1, decision: 0 });
  });

  it("finds the note to open after one is approved or rejected: the next, else the one before", () => {
    const ids = ["a", "b", "c"];
    expect(nextAfter(ids, "b")).toBe("c");
    expect(nextAfter(ids, "c")).toBe("b");
    expect(nextAfter(["a"], "a")).toBeNull();
    expect(nextAfter(ids, "zz")).toBeNull();
  });

  it("says which view a note lives in, for a note opened from a link that the view doesn't hold", () => {
    expect(homeView(note({ status: "archived" }))).toBe("archived");
    expect(homeView(note({ status: "outdated" }))).toBe("outdated");
    expect(homeView(note({ verified: false }))).toBe("review");
    expect(homeView(note({}))).toBe("active");
  });

  it("names a note's state in words, a rename apart from a missing file", () => {
    expect(stateWords(note({ pinned: true, status: "outdated" })).map((w) => w.text)).toEqual(["Pinned", "Outdated"]);
    expect(stateWords(note({ verified: false })).map((w) => w.text)).toEqual(["Waiting for review"]);
    expect(stateWords(note({ relatedFiles: ["a", "b"], missingFiles: ["a", "b"], movedFiles: [{ from: "a", to: "z" }] })).map((w) => w.text)).toEqual(["1 file missing, 1 renamed"]);
    // archived notes aren't given, so a missing file there isn't a warning
    expect(stateWords(note({ status: "archived", missingFiles: ["a"], relatedFiles: ["a"] })).map((w) => w.text)).toEqual(["Archived"]);
    // an archived note keeps its pin and its review state, said so they can't be read as live
    expect(stateWords(note({ status: "archived", pinned: true }))).toEqual([
      { text: "Archived", tone: "quiet" },
      { text: "Pinned if restored", tone: "quiet" },
    ]);
    expect(stateWords(note({ status: "archived", verified: false }))).toEqual([
      { text: "Archived", tone: "quiet" },
      { text: "Not reviewed", tone: "quiet" },
    ]);
  });
});

describe("provenance", () => {
  it("says who a note came from", () => {
    expect(origin(note({ sourceAgent: null })).title).toBe("Written by you");
    expect(origin(note({ sourceAgent: "buddy-docs" })).title).toBe("Suggested from your docs");
    expect(origin(note({ sourceAgent: "claude-code" })).title).toBe("Suggested by Claude Code");
  });

  it("states the review without inventing when it happened", () => {
    expect(review(note({ sourceAgent: null })).title).toBe("Yours, so nothing to review");
    const approved = review(note({ sourceAgent: "codex", verified: true }));
    expect(approved.title).toBe("Approved by you");
    expect(approved.detail).toMatch(/doesn't record when/);
    expect(review(note({ sourceAgent: "codex", verified: false }))).toMatchObject({ title: "Waiting for your review", tone: "signal" });
  });

  it("explains delivery from the count Buddy keeps and the rule that applies", () => {
    expect(delivery(note({ givenToAgents: { count: 3, lastAt: new Date(Date.now() - 2 * 86_400_000).toISOString() } })).title).toBe("Given to agents 3 times");
    expect(delivery(note({ givenToAgents: { count: 1, lastAt: new Date().toISOString() } })).title).toBe("Given to an agent once");
    expect(delivery(note({ category: "restriction" })).detail).toMatch(/session briefing/);
    expect(delivery(note({ category: "decision" })).detail).toMatch(/asks Buddy/);
    expect(delivery(note({ verified: false })).detail).toMatch(/until you approve/);
    expect(delivery(note({ verified: false, status: "archived" })).detail).toMatch(/Archived notes are never given/);
    expect(delivery(note({ pinned: true, status: "archived" })).detail).not.toMatch(/session briefing/);
    expect(delivery(note({ status: "archived" })).detail).toMatch(/never given/);
    expect(delivery(note({ status: "outdated" })).detail).toMatch(/marked outdated/);
  });

  it("says what is known about a note's files, and when it can't be known", () => {
    expect(files(note({ relatedFiles: [] }), true).title).toBe("No related files");
    expect(files(note({ relatedFiles: ["a"] }), false).title).toBe("Its files can't be checked yet");
    expect(files(note({ relatedFiles: ["a", "b"] }), true).title).toBe("Its files are in the latest index");
    expect(files(note({ relatedFiles: ["a", "b"], missingFiles: ["b"] }), true)).toMatchObject({ title: "1 of 2 files isn't in the latest index", tone: "signal" });
    expect(files(note({ relatedFiles: ["a"], missingFiles: ["a"], movedFiles: [{ from: "a", to: "b" }] }), true).title).toBe("Its file was renamed");
  });

  it("finds the recorded sessions that could hold a suggestion: same agent, started before it was written, newest first", () => {
    const at = "2026-12-20T10:30:00.000Z";
    const m = note({ sourceAgent: "claude-code", sourceSession: "ext-1", createdAt: at });
    const s = (over: Partial<SessionSummary>) => makeSession({ ...over });
    const during = s({ id: "during", startedAt: "2026-12-20T10:00:00.000Z", endedAt: "2026-12-20T11:00:00.000Z", lastEventAt: "2026-12-20T11:00:00.000Z" });
    const codex = s({ id: "codex", agent: "codex", startedAt: "2026-12-20T10:00:00.000Z", endedAt: "2026-12-20T11:00:00.000Z" });
    const before = s({ id: "before", startedAt: "2026-12-19T10:00:00.000Z", endedAt: "2026-12-19T11:00:00.000Z", lastEventAt: "2026-12-19T11:00:00.000Z" });
    const live = s({ id: "live", state: "active", startedAt: "2026-12-20T10:20:00.000Z", endedAt: null, lastEventAt: "2026-12-20T10:25:00.000Z" });
    // a session that went quiet before the note was written still counts: agents pick up again after a pause
    const quiet = s({ id: "quiet", startedAt: "2026-12-20T08:00:00.000Z", endedAt: null, lastEventAt: "2026-12-20T08:05:00.000Z" });
    const later = s({ id: "later", startedAt: "2026-12-20T11:00:00.000Z", endedAt: null, lastEventAt: "2026-12-20T11:05:00.000Z" });
    expect(sessionCandidates([during, codex, before, live, quiet, later], m).map((x) => x.id)).toEqual(["live", "during", "quiet", "before"]);
    const many = Array.from({ length: 8 }, (_, i) => s({ id: `s${i}`, startedAt: new Date(Date.parse(at) - (i + 1) * 3600_000).toISOString() }));
    expect(sessionCandidates(many, m)).toHaveLength(5);
    expect(sessionCandidates([during], note({ sourceAgent: null, sourceSession: null }))).toEqual([]);
    expect(sessionCandidates([during], note({ sourceAgent: "claude-code", sourceSession: null }))).toEqual([]);
  });
});
