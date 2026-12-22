import { describe, expect, it } from "vitest";
import { makeEvent, toolEvent } from "@/test/fakeApi";
import { describeEvent, formatDurationMs, matchesFilter } from "./describe";
import { formatDuration } from "./SessionViews";

const shell = (category: string, ok: boolean, exitCode: number | null = null, extra = {}) =>
  toolEvent({ name: "PowerShell", kind: "shell", ok, path: null, command: { category: category as never, exitCode }, ...extra });

describe("describeEvent: what the timeline says", () => {
  it("describes file work with the path, and nothing it did not observe", () => {
    expect(describeEvent(toolEvent({ kind: "read", path: "src/a.ts" }))).toMatchObject({ text: "Read", path: "src/a.ts", tone: "normal", result: null });
    expect(describeEvent(toolEvent({ name: "Edit", kind: "edit", path: "src/a.ts" }))).toMatchObject({ text: "Edited", path: "src/a.ts" });
    expect(describeEvent(toolEvent({ name: "Write", kind: "write", path: "notes.txt" }))).toMatchObject({ text: "Wrote", path: "notes.txt" });
    expect(describeEvent(toolEvent({ name: "Glob", kind: "search", path: null }))).toMatchObject({ text: "Searched the project", path: null });
    expect(describeEvent(toolEvent({ name: "WebSearch", kind: "search", path: null })).text).toBe("Searched the web");
  });

  it("calls a file outside the project exactly that, and never invents a name", () => {
    expect(describeEvent(toolEvent({ kind: "read", path: null }))).toMatchObject({ text: "Read a file outside the project", path: null });
    expect(describeEvent(toolEvent({ name: "Edit", kind: "edit", path: null })).text).toBe("Edited a file outside the project");
  });

  it("flags a secret-looking file without showing a name", () => {
    const v = describeEvent(toolEvent({ kind: "read", path: null, sensitive: true }));
    expect(v).toMatchObject({ text: "Read a file that looks like it holds secrets", path: null, tone: "warn" });
  });

  it("describes commands by what they looked like, with the observed result", () => {
    expect(describeEvent(shell("test", true))).toMatchObject({ text: "Ran a test command", result: "passed", tone: "normal" });
    expect(describeEvent(shell("test", false, 1))).toMatchObject({ text: "Ran a test command", result: "failed (exit 1)", tone: "bad" });
    expect(describeEvent(shell("build", true))).toMatchObject({ text: "Ran a build", result: "succeeded" });
    expect(describeEvent(shell("git", false, 128))).toMatchObject({ text: "Ran a git command", result: "failed (exit 128)" });
    expect(describeEvent(shell("install", true)).text).toBe("Installed or changed dependencies");
    expect(describeEvent(shell("lint", true)).text).toBe("Ran a code check");
    expect(describeEvent(shell("run", true)).text).toBe("Ran a program");
    expect(describeEvent(shell("other", true)).text).toBe("Ran a command");
    expect(describeEvent(shell("other", false, null)).result).toBe("failed"); // failure without a reported code
  });

  it("never shows command text, because it never receives any", () => {
    const v = describeEvent(shell("test", false, 1));
    expect(JSON.stringify(v)).not.toMatch(/pnpm|vitest|npm|node /);
  });

  it("marks failures and interruptions on any tool", () => {
    expect(describeEvent(toolEvent({ kind: "read", ok: false }))).toMatchObject({ result: "failed", tone: "bad" });
    expect(describeEvent(toolEvent({ kind: "shell", ok: false, interrupted: true, command: { category: "run", exitCode: null } })).result).toBe("interrupted");
  });

  it("shows slow steps' durations and friendly names for other tools", () => {
    expect(describeEvent(toolEvent({ durationMs: 2400 })).result).toBe("2.4 s");
    expect(describeEvent(toolEvent({ durationMs: 900 })).result).toBeNull();
    expect(describeEvent(shell("test", false, 2, { durationMs: 75_000 })).result).toBe("failed (exit 2) · 1 min 15 s");
    expect(describeEvent(toolEvent({ name: "mcp__buddy__buddy_get_context", kind: "other", path: null })).text).toBe("Asked Buddy: get context");
    expect(describeEvent(toolEvent({ name: "mcp__github__create_issue", kind: "other", path: null })).text).toBe("Used create issue (github)");
    expect(describeEvent(toolEvent({ name: "Task", kind: "other", path: null })).text).toBe("Used Task");
  });

  it("describes turns and session boundaries as quiet markers", () => {
    expect(describeEvent(makeEvent({ kind: "session_start", source: "resume" }))).toMatchObject({ text: "Session started (resumed)", marker: true });
    expect(describeEvent(makeEvent({ kind: "session_start", source: "startup" })).text).toBe("Session started");
    expect(describeEvent(makeEvent({ kind: "session_end", source: "prompt_input_exit" })).text).toBe("Session ended (exited)");
    expect(describeEvent(makeEvent({ kind: "turn_start" })).text).toBe("New request");
    expect(describeEvent(makeEvent({ kind: "turn_end" })).text).toBe("Finished responding");
  });
});

describe("matchesFilter", () => {
  const events = {
    read: toolEvent({ kind: "read" }),
    edit: toolEvent({ name: "Edit", kind: "edit" }),
    failedEdit: toolEvent({ name: "Edit", kind: "edit", ok: false }),
    shellOk: shell("run", true),
    shellBad: shell("test", false, 1),
    secret: toolEvent({ kind: "read", path: null, sensitive: true }),
    marker: makeEvent({ kind: "turn_start" }),
  };

  it("filters by what the reader is looking for", () => {
    const pick = (f: Parameters<typeof matchesFilter>[1]) => Object.entries(events).filter(([, e]) => matchesFilter(e, f)).map(([k]) => k);
    expect(pick("all")).toEqual(Object.keys(events));
    // every file the agent read, wrote or edited, whatever came of it
    expect(pick("files")).toEqual(["read", "edit", "failedEdit", "secret"]);
    expect(pick("commands")).toEqual(["shellOk", "shellBad"]);
    // only what the agent reported as failed: a secrets-looking name is Buddy's flag, not a reported problem
    expect(pick("problems")).toEqual(["failedEdit", "shellBad"]);
  });
});

describe("durations", () => {
  it("reads naturally", () => {
    expect(formatDurationMs(450)).toBe("450 ms");
    expect(formatDurationMs(1500)).toBe("1.5 s");
    expect(formatDurationMs(12_000)).toBe("12 s");
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(720)).toBe("12 min");
    expect(formatDuration(3900)).toBe("1 h 5 min");
  });
});

describe("describeEvent: outcomes the agent did not report (Codex)", () => {
  const unreported = (category: string, extra = {}) =>
    toolEvent({ name: "Bash", kind: "shell", ok: null, path: null, command: { category: category as never, exitCode: null }, ...extra });

  it("says a command's result wasn't reported instead of guessing", () => {
    expect(describeEvent(unreported("test"))).toMatchObject({ text: "Ran a test command", result: "result not reported", tone: "normal" });
    expect(describeEvent(unreported("other"))).toMatchObject({ text: "Ran a command", result: "result not reported", tone: "normal" });
    expect(describeEvent(toolEvent({ name: "apply_patch", kind: "edit", ok: null, path: "src/a.ts" }))).toMatchObject({ text: "Edited", path: "src/a.ts", result: null, tone: "normal" });
  });

  it("keeps a reported duration, and still never calls it a failure", () => {
    expect(describeEvent(unreported("build", { durationMs: 2400 })).result).toBe("result not reported · 2.4 s");
  });

  it("does not count unreported calls as problems, but does count unreported edits as file work", () => {
    expect(matchesFilter(makeEvent({ ...unreported("test") }), "problems")).toBe(false);
    expect(matchesFilter(makeEvent({ ...unreported("test") }), "commands")).toBe(true);
    expect(matchesFilter(toolEvent({ name: "apply_patch", kind: "edit", ok: null, path: "a.ts" }), "files")).toBe(true);
  });

  it("understands a forked Codex session", () => {
    expect(describeEvent(makeEvent({ kind: "session_start", source: "fork" })).text).toBe("Session started (forked from another session)");
  });
});
