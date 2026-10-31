import path from "node:path";
import { describe, expect, it } from "vitest";
import { categorizeCommand, normalize, normalizeAll, parseArgs, patchFiles, toolKind } from "../buddy-hook.mjs";
import fixture from "./fixtures/codex-0.164.json";

const payloads = fixture.payloads as Record<string, any>[];
const NOW = 1_800_000_000_000;
const events = payloads.map((p) => ({ in: p, out: normalize(p, NOW, path.win32, "codex") as any }));
const recorded = events.filter((e) => e.out);

describe("normalising real Codex 0.164 payloads", () => {
  it("records the same kinds of events as for Claude Code, attributed to codex", () => {
    expect(recorded.map((e) => e.in.hook_event_name + (e.in.tool_name ? `:${e.in.tool_name}` : ""))).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PostToolUse:Bash",
      "PostToolUse:Bash",
      "PostToolUse:Bash",
      "Stop",
      "SessionEnd",
    ]);
    for (const e of recorded) expect(e.out).toMatchObject({ agent: "codex", sessionId: fixture.session, cwd: fixture.fakeCwd, at: NOW });
    // PreToolUse carries nothing PostToolUse lacks
    for (const e of events.filter((x) => x.in.hook_event_name === "PreToolUse")) expect(e.out).toBeNull();
  });

  it("treats a tool call's outcome as unknown: Codex reports no failure event, exit code or duration", () => {
    const tools = recorded.filter((e) => e.out.kind === "tool").map((e) => e.out.tool);
    expect(tools).toHaveLength(3);
    for (const t of tools) {
      expect(t).toMatchObject({ name: "Bash", kind: "shell", ok: null, interrupted: false });
      expect(t.command.exitCode).toBeNull();
      expect(t.durationMs).toBeUndefined();
    }
    // the first call really failed ("FAIL", exit 1) — Buddy must not claim to know that
    expect(tools[0].command.category).toBe("test");
    expect(tools[2].command.category).toBe("test"); // `... ; node test.js`
  });

  it("maps session start/end the way Codex sends them", () => {
    expect(recorded[0]!.out).toMatchObject({ kind: "session_start", source: "startup" });
    expect(recorded.at(-1)!.out).toMatchObject({ kind: "session_end", reason: "other" });
    expect(normalize({ ...payloads[0], source: "fork" }, NOW, path.win32, "codex")).toMatchObject({ source: "fork" });
    expect(normalize({ ...payloads[0], source: "wat" }, NOW, path.win32, "codex")).toMatchObject({ source: "other" });
  });

  it("never lets the prompt, assistant message, command text or output through", () => {
    const out = JSON.stringify(recorded.map((e) => e.out));
    for (const needle of ["SENTINEL", "sk-live", "Please fix", "node test.js", "Get-Content", "add.js", "FAIL", "ok\\n", "exec-", "gpt-", "bypassPermissions", "turn_id", "tool_response", "model"]) {
      expect(out, needle).not.toContain(needle);
    }
    expect([...new Set(out.match(/[A-Za-z]:\\\\[^"]*/g) ?? [])]).toEqual([fixture.fakeCwd.replaceAll("\\", "\\\\")]);
  });

  it("only emits allowlisted fields", () => {
    for (const e of recorded) {
      expect(Object.keys(e.out).every((k) => ["id", "agent", "sessionId", "kind", "at", "cwd", "source", "reason", "tool"].includes(k)), Object.keys(e.out).join()).toBe(true);
      if (e.out.tool) expect(Object.keys(e.out.tool).every((k) => ["name", "kind", "ok", "interrupted", "path", "command"].includes(k))).toBe(true);
    }
  });

  it("defaults to claude-code, so an existing Claude Code registration keeps working", () => {
    expect(normalize(payloads[0], NOW, path.win32)).toMatchObject({ agent: "claude-code" });
    const tool = normalize(payloads.find((p) => p.hook_event_name === "PostToolUse"), NOW, path.win32)!;
    expect(tool.tool.ok).toBe(true); // Claude Code: a PostToolUse is a success
  });
});

describe("Codex tool names", () => {
  it("maps Codex's shell tool (called Bash even on Windows) and its patch tool", () => {
    expect(toolKind("Bash")).toBe("shell");
    expect(toolKind("apply_patch")).toBe("edit");
    expect(toolKind("update_plan")).toBe("other");
    expect(toolKind("mcp__buddy__buddy_get_context")).toBe("other");
  });

  it("classifies PowerShell-flavoured commands as Codex runs them", () => {
    expect(categorizeCommand("node test.js")).toBe("test");
    expect(categorizeCommand("(Get-Content add.js -Raw).Replace('a','b') | Set-Content add.js; node test.js")).toBe("test");
    expect(categorizeCommand("Get-Content add.js")).toBe("other");
  });
});

describe("--agent", () => {
  it("selects codex and ignores any other value", () => {
    expect(parseArgs(["PostToolUse", "--agent", "codex"]).agent).toBe("codex");
    expect(parseArgs(["--agent", "codex", "PostToolUse"])).toMatchObject({ event: "PostToolUse", agent: "codex" });
    expect(parseArgs(["PostToolUse"]).agent).toBe("claude-code");
    expect(parseArgs(["PostToolUse", "--agent", "evil agent"]).agent).toBe("claude-code");
  });
});

describe("Codex apply_patch", () => {
  const patch = [
    "*** Begin Patch",
    "*** Update File: src/add.js",
    "@@",
    "-return a-b",
    "+return a+b",
    "*** Add File: notes/new.txt",
    "+SENTINEL_PATCH_CONTENT",
    "*** Delete File: old.js",
    "*** Update File: src/add.js",
    "*** Move to: lib/add.js",
    "*** Update File: ../outside.js",
    "*** End Patch",
  ].join("\r\n");
  const call = (tool_input: unknown) => ({ ...payloads.find((p) => p.hook_event_name === "PostToolUse")!, tool_name: "apply_patch", tool_input });

  it("reads only the file headers, wherever the patch text sits in tool_input", () => {
    const expected = [
      { kind: "edit", path: "src/add.js" },
      { kind: "write", path: "notes/new.txt" },
      { kind: "edit", path: "old.js" },
      { kind: "write", path: "lib/add.js" },
    ];
    for (const input of [{ command: patch }, { input: patch }, patch, { a: 1, patch, b: ["x"] }]) {
      expect(normalizeAllOf(call(input)).map((e) => ({ kind: e.tool.kind, path: e.tool.path }))).toEqual(expected);
    }
  });

  it("makes one tool event per file with distinct ids, and keeps nothing from the patch itself", () => {
    const events = normalizeAllOf(call({ command: patch }));
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    for (const e of events) expect(e.tool).toMatchObject({ name: "apply_patch", ok: null });
    const out = JSON.stringify(events);
    for (const needle of ["SENTINEL_PATCH_CONTENT", "return a", "Begin Patch", "outside.js"]) expect(out, needle).not.toContain(needle);
  });

  it("still records the call when no file can be named", () => {
    for (const input of [{ command: "no headers here" }, {}, undefined, 7]) {
      const events = normalizeAllOf(call(input));
      expect(events).toHaveLength(1);
      expect(events[0]!.tool).toMatchObject({ name: "apply_patch", kind: "edit" });
      expect(events[0]!.tool.path).toBeUndefined();
    }
  });

  it("is a Codex-only behaviour, and caps how many files one patch can name", () => {
    expect(normalizeAll(call({ command: patch }), NOW, path.win32, "claude-code")).toHaveLength(1);
    const many = Array.from({ length: 80 }, (_, i) => `*** Add File: f${i}.txt`).join("\n");
    expect(patchFiles({ command: many }, "C:\work\demo", path.win32).length).toBe(50);
  });
});

function normalizeAllOf(p: any) {
  return normalizeAll(p, NOW, path.win32, "codex");
}
