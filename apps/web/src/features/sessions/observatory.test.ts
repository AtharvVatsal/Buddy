import { describe, expect, it } from "vitest";
import type { SessionDetail } from "@buddy/shared";
import { makeEvent, makeSession, toolEvent } from "@/test/fakeApi";
import { category, commandsRun, dayLabel, filesTouched, groupByDay, limitations, matchSession, outcome, sessionDuration, stateSentence, timelineItems } from "./observatory";

const shell = (cat: string, ok: boolean | null, exitCode: number | null = null, at?: string) =>
  toolEvent({ name: ok === null ? "Bash" : "PowerShell", kind: "shell", ok, path: null, command: { category: cat as never, exitCode } }, at);

describe("what kind of event it is", () => {
  it("tells file reads, changes, commands, test commands and reported problems apart", () => {
    expect(category(makeEvent({ kind: "session_start" }))).toBe("start");
    expect(category(makeEvent({ kind: "session_end" }))).toBe("end");
    expect(category(makeEvent({ kind: "turn_start" }))).toBe("request");
    expect(category(toolEvent({ kind: "read", path: "a.ts" }))).toBe("read");
    expect(category(toolEvent({ name: "Edit", kind: "edit", path: "a.ts" }))).toBe("change");
    expect(category(toolEvent({ name: "Write", kind: "write", path: "a.ts" }))).toBe("change");
    expect(category(shell("build", true))).toBe("command");
    // a test command is its own kind whatever its result; only a reported failure makes a problem
    expect(category(shell("test", true))).toBe("test");
    expect(category(shell("test", null))).toBe("test");
    expect(category(shell("test", false, 1))).toBe("test");
    expect(category(shell("build", false, 2))).toBe("problem");
    expect(category(toolEvent({ name: "Edit", kind: "edit", ok: false, path: "a.ts" }))).toBe("problem");
    expect(category(toolEvent({ kind: "search", name: "Grep", path: null }))).toBe("other");
  });
});

describe("outcomes, as reported", () => {
  it("never turns an unreported outcome into success", () => {
    expect(outcome(shell("test", true), "claude-code")).toEqual({ word: "Succeeded", detail: "Claude Code reported success, which for a command means exit code 0." });
    expect(outcome(shell("test", false, 3), "claude-code")).toEqual({ word: "Failed", detail: "Claude Code reported a failure with exit code 3." });
    expect(outcome(shell("test", false, null), "claude-code").detail).toBe("Claude Code reported a failure without an exit code.");
    expect(outcome(toolEvent({ kind: "shell", ok: false, interrupted: true, command: { category: "run", exitCode: null } }), "claude-code").word).toBe("Interrupted");
    expect(outcome(shell("test", null), "codex")).toEqual({ word: "Not reported", detail: "Codex doesn't tell Buddy whether a tool call succeeded." });
  });
});

describe("files touched", () => {
  it("collects each project file once with what was done to it, and counts the unnamed ones apart", () => {
    const events = [
      toolEvent({ kind: "read", path: "src/a.ts" }, "2026-10-31T09:00:05.000Z"),
      toolEvent({ name: "Edit", kind: "edit", path: "src/a.ts" }, "2026-10-31T09:00:40.000Z"),
      toolEvent({ name: "Edit", kind: "edit", path: "src/a.ts" }, "2026-10-31T09:00:50.000Z"),
      toolEvent({ kind: "read", path: "src/b.ts" }, "2026-10-31T09:01:00.000Z"),
      toolEvent({ kind: "read", path: null }),
      toolEvent({ kind: "read", path: null, sensitive: true }),
    ];
    const t = filesTouched(events);
    expect(t.files.map((f) => [f.path, f.changes, f.reads])).toEqual([
      ["src/a.ts", 2, 1],
      ["src/b.ts", 0, 1],
    ]);
    expect(t.files[0]!.first).toBe("2026-10-31T09:00:05.000Z");
    expect(t.files[0]!.last).toBe("2026-10-31T09:00:50.000Z");
    expect(t.outside).toBe(1);
    expect(t.sensitive).toBe(1);
  });
});

describe("commands and tests", () => {
  it("counts by Buddy's reading of the command, with results as reported and unknowns kept apart", () => {
    const rows = commandsRun([shell("test", true), shell("test", false, 1), shell("build", true), shell("test", null)]);
    expect(rows).toEqual([
      { category: "test", label: "Test commands", count: 3, succeeded: 1, failed: 1, unreported: 1 },
      { category: "build", label: "Builds", count: 1, succeeded: 1, failed: 0, unreported: 0 },
    ]);
  });
});

describe("the timeline", () => {
  it("puts Buddy's hand-overs and suggested notes among the agent's events, by time, and says whose record each is", () => {
    const detail: SessionDetail = {
      session: makeSession(),
      events: [makeEvent({ kind: "session_start", at: "2026-10-31T09:00:00.000Z" }), toolEvent({ kind: "read", path: "a.ts" }, "2026-10-31T09:00:30.000Z")],
      deliveries: [{ id: "d1", at: "2026-10-31T09:00:01.000Z", agent: "claude-code", channel: "briefing", noteCount: 2, notes: [] }],
      suggestedMemories: [{ id: "m1", title: "Use tabs", category: "convention", verified: false }],
      truncated: false,
    };
    const items = timelineItems(detail, { m1: "2026-10-31T09:00:20.000Z" });
    expect(items.map((i) => i.type)).toEqual(["event", "delivery", "note", "event"]);
    // a note whose time isn't known yet isn't placed at a made-up time
    expect(timelineItems(detail, {}).map((i) => i.type)).toEqual(["event", "delivery", "event"]);
  });
});

describe("the session index", () => {
  it("groups sessions by the day they started", () => {
    const now = new Date("2026-10-31T15:00:00");
    expect(dayLabel("2026-10-31T09:00:00", now)).toBe("Today");
    expect(dayLabel("2026-10-30T09:00:00", now)).toBe("Yesterday");
    expect(dayLabel("2026-10-20T09:00:00", now)).toMatch(/Oct/);
    const groups = groupByDay([makeSession({ id: "a", startedAt: "2026-10-31T09:00:00" }), makeSession({ id: "b", startedAt: "2026-10-31T08:00:00" }), makeSession({ id: "c", startedAt: "2026-10-30T09:00:00" })], now);
    expect(groups.map((g) => [g.label, g.sessions.map((s) => s.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Yesterday", ["c"]],
    ]);
  });

  it("matches a search on the agent's name, or on a file the session touched", () => {
    const s = makeSession({ agent: "codex" });
    expect(matchSession(s, "codex", undefined)).toEqual({ match: true, file: null });
    const events = [toolEvent({ name: "Edit", kind: "edit", path: "src/store/orders.ts" })];
    expect(matchSession(s, "orders", events)).toEqual({ match: true, file: "src/store/orders.ts" });
    expect(matchSession(s, "billing", events)).toEqual({ match: false, file: null });
    // without the session's events, a file search can't say no yet
    expect(matchSession(s, "billing", undefined)).toEqual({ match: null, file: null });
  });
});

describe("state, in Buddy's words", () => {
  it("never calls a quiet session ended", () => {
    expect(stateSentence(makeSession({ state: "active", endedAt: null }))).toMatch(/^Working now: /);
    const quiet = stateSentence(makeSession({ state: "quiet", endedAt: null, endReason: null }));
    expect(quiet).toMatch(/^No recent activity: /);
    expect(quiet).toMatch(/may still be open/);
    expect(stateSentence(makeSession({ state: "ended", endReason: "prompt_input_exit" }))).toBe("Ended: Claude Code reported the session ended (exited).");
  });
});

describe("recording limitations", () => {
  it("always names what is never recorded, and adds what applies to this session", () => {
    const base: SessionDetail = { session: makeSession(), events: [], suggestedMemories: [], deliveries: [], truncated: false };
    const always = limitations(base, { droppedEvents: null, retentionDays: null });
    expect(always.join(" ")).toMatch(/prompts/);
    expect(always.join(" ")).toMatch(/command text/);
    expect(always.join(" ")).toMatch(/file contents/);

    const codex: SessionDetail = { ...base, session: makeSession({ agent: "codex", counts: { ...makeSession().counts, unreportedOutcomes: 4 } }), truncated: true };
    const all = limitations(codex, { droppedEvents: 7, retentionDays: 30 }).join(" ");
    expect(all).toMatch(/4 tool calls have no outcome/);
    expect(all).toMatch(/earlier events aren't shown/);
    expect(all).toMatch(/7 events/);
    expect(all).toMatch(/30 days/);
    expect(all).toMatch(/which session a note or an answer belongs to/);
  });
});

describe("how long a session took, in words its state allows", () => {
  it("says active for a working session, lasted for an ended one, and only the recorded span for a quiet one", () => {
    expect(sessionDuration(makeSession({ state: "active", endedAt: null, durationSeconds: 300 }))).toMatchObject({ label: "Active for", value: "5 min", established: true });
    expect(sessionDuration(makeSession({ state: "ended", durationSeconds: 720 }))).toMatchObject({ label: "Lasted", value: "12 min", established: true });
    // quiet: Buddy can't say the session was active the whole time, only how far apart its first and last events were
    expect(sessionDuration(makeSession({ state: "quiet", endedAt: null, durationSeconds: 130 }))).toMatchObject({ label: "Recorded activity spanned", value: "2 min", established: true });
    expect(sessionDuration(makeSession({ agent: "codex", state: "quiet", endedAt: null, durationSeconds: 130 }))).toMatchObject({ label: "Recorded activity spanned", established: true });
  });

  it("doesn't present 0 seconds as a duration when nothing came after the start", () => {
    const startOnly = { endedAt: null, durationSeconds: 0, lastEventAt: "2026-10-31T09:00:00.000Z" };
    for (const state of ["quiet", "active"] as const) {
      expect(sessionDuration(makeSession({ ...startOnly, state }))).toEqual({ label: "Duration", value: "Not established", established: false, why: "only the session's start was recorded" });
    }
    expect(sessionDuration(makeSession({ agent: "codex", ...startOnly, state: "quiet" })).established).toBe(false);
    // events after the start but within the same second still give no span to report
    expect(sessionDuration(makeSession({ state: "quiet", endedAt: null, durationSeconds: 0, lastEventAt: "2026-10-31T09:00:00.300Z" })).why).toBe("everything recorded happened within one second");
    // an ended session has a recorded start and end, so even an instant is a fact
    expect(sessionDuration(makeSession({ state: "ended", durationSeconds: 0 }))).toMatchObject({ label: "Lasted", value: "under a second", established: true });
  });
});
