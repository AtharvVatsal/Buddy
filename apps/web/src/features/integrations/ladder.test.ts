import { describe, expect, it } from "vitest";
import type { HooksState, IntegrationStatus } from "@buddy/shared";
import { connectedCodexStatus, connectedStatus, makeClaudeStatus, makeCodexStatus } from "@/test/fakeApi";
import { AGENTS } from "./agents";
import { agentsSummary, checkParts, climb, leftToDo, type RungId } from "./ladder";

const claude = (s: IntegrationStatus, v: Parameters<typeof climb>[2] = null) => climb(s, AGENTS.claude, v);
const codex = (s: IntegrationStatus, v: Parameters<typeof climb>[2] = null) => climb(s, AGENTS.codex, v);
const rung = (l: ReturnType<typeof climb>, id: RungId) => l.rungs.find((r) => r.id === id)!;
const hooks = (project: HooksState, user: HooksState): IntegrationStatus["hooks"] => ({ project: { file: "p.json", state: project }, user: { file: "u.json", state: user } });
const OFF = { state: "missing", scope: null, detail: null } as const;
const CONNECTED = { state: "connected", scope: "project", detail: null } as const;
const SHARED = { state: "registered", scope: "user", detail: null } as const;

describe("the headline comes from the checks, not from the server's summary", () => {
  it("is Connected only when the command, one set of hooks and the MCP server are all healthy", () => {
    expect(claude(connectedStatus()).headline).toEqual({ kind: "connected", text: "Connected" });
    expect(claude(makeClaudeStatus({ hooks: hooks("missing", "installed"), mcp: CONNECTED, overall: "connected" })).headline.kind).toBe("connected");
    expect(codex(connectedCodexStatus()).headline.kind).toBe("connected");
  });

  it("is Working now when it is connected and a session is active, and not on the strength of a session alone", () => {
    const active = { state: "active", lastEventAt: new Date().toISOString() } as const;
    expect(claude({ ...connectedStatus(), lastSession: active }).headline.kind).toBe("working");
    expect(claude(makeClaudeStatus({ lastSession: active })).headline.kind).toBe("not_connected");
    expect(claude({ ...connectedStatus(), hooks: hooks("outdated", "missing"), lastSession: active }).headline.kind).toBe("attention");
  });

  it.each([
    ["project hooks partly installed", hooks("partial", "missing"), CONNECTED, "hooks-project"],
    ["project hooks pointing elsewhere", hooks("outdated", "missing"), CONNECTED, "hooks-project"],
    ["user hooks partly installed", hooks("missing", "partial"), CONNECTED, "hooks-user"],
    ["user hooks pointing elsewhere beside good ones", hooks("installed", "outdated"), CONNECTED, "hooks-user"],
    ["an MCP server that failed", hooks("installed", "missing"), { state: "failed", scope: "project", detail: "closed" }, "mcp"],
    ["hooks without an MCP server", hooks("installed", "missing"), OFF, "mcp"],
    ["an MCP server without hooks", hooks("missing", "missing"), CONNECTED, "hooks-project"],
  ] as const)("needs attention for %s, though the server says connected", (_name, h, mcp, id) => {
    const l = claude(makeClaudeStatus({ hooks: h, mcp, overall: "connected" }));
    expect(l.headline).toEqual({ kind: "attention", text: "Needs attention" });
    expect(rung(l, id).check).toBe("attention");
    expect(rung(l, id).next).toBeTruthy();
    expect(l.todo).toContain(rung(l, id).next);
  });

  it("couldn't check, rather than failed, when a required check gave no answer", () => {
    const l = claude(makeClaudeStatus({ hooks: hooks("installed", "missing"), mcp: { state: "unknown", scope: null, detail: "Checking the MCP server timed out." }, overall: "partial" }));
    expect(l.headline).toEqual({ kind: "unknown", text: "Couldn't check" });
    expect(rung(l, "mcp")).toMatchObject({ check: "unknown", text: "Checking the MCP server timed out." });
  });

  it("couldn't check when the only hooks file there is can't be read", () => {
    const l = claude(makeClaudeStatus({ hooks: hooks("unreadable", "missing") }));
    expect(l.headline.kind).toBe("unknown");
    expect(rung(l, "hooks-project").check).toBe("unknown");
    expect(rung(l, "hooks-user").check).toBe("off");
    // a second, unreadable file doesn't undo a working connection, but its own check still says so
    const ok = claude(makeClaudeStatus({ hooks: hooks("installed", "unreadable"), mcp: CONNECTED, overall: "connected" }));
    expect(ok.headline.kind).toBe("connected");
    expect(rung(ok, "hooks-user").check).toBe("unknown");
  });

  it("lets something broken outrank something unanswered", () => {
    expect(claude(makeClaudeStatus({ hooks: hooks("outdated", "missing"), mcp: { state: "unknown", scope: null, detail: "timed out" }, overall: "partial" })).headline.kind).toBe("attention");
  });

  it("is Not connected, without alarm, when nothing was set up", () => {
    const l = claude(makeClaudeStatus());
    expect(l.headline).toEqual({ kind: "not_connected", text: "Not connected" });
    expect(l.setUp).toBe(false);
    expect(l.todo).toEqual([]);
    expect(l.rungs.map((r) => r.check)).toEqual(["ok", "off", "off", "off", "info", "info"]);
  });
});

describe("Codex's shared MCP registration", () => {
  it("isn't a missing or broken setup in a project without hooks", () => {
    const l = codex(makeCodexStatus({ mcp: SHARED, overall: "partial" }));
    expect(l.headline).toEqual({ kind: "shared_only", text: "Not connected in this project" });
    expect(l.todo).toEqual([]);
    expect(rung(l, "hooks-project").check).toBe("off");
    expect(rung(l, "mcp").check).toBe("ok");
    expect(l.setUp).toBe(true); // it can still be checked and disconnected
  });

  it("still needs attention when that registration is broken", () => {
    expect(codex(makeCodexStatus({ mcp: { state: "failed", scope: "user", detail: "switched off in Codex." }, overall: "partial" })).headline.kind).toBe("attention");
  });
});

describe("the command", () => {
  const notFound = { state: "unknown", scope: null, detail: "The claude command was not found." } as const;
  it("isn't found: a plain fact when nothing is set up, something to fix when hooks are", () => {
    const none = claude(makeClaudeStatus({ installed: false, version: null, mcp: notFound }));
    expect(none.headline).toEqual({ kind: "not_found", text: "Claude Code not found" });
    expect(rung(none, "command").check).toBe("off");
    const some = claude(makeClaudeStatus({ installed: false, version: null, hooks: hooks("installed", "missing"), mcp: notFound, overall: "partial" }));
    expect(some.headline.kind).toBe("attention");
    expect(rung(some, "command").check).toBe("attention");
  });

  it("isn't called missing when it only gave no answer", () => {
    const l = claude(makeClaudeStatus({ installed: false, version: null, hooks: hooks("installed", "missing"), mcp: { state: "unknown", scope: null, detail: "Checking the MCP server timed out." }, overall: "partial" }));
    expect(rung(l, "command")).toMatchObject({ check: "unknown" });
    expect(rung(l, "command").text).not.toMatch(/not found/i);
    expect(l.headline.kind).toBe("unknown");
    // it answered about the MCP server, so it is there
    expect(rung(claude({ ...connectedStatus(), installed: false, version: null }), "command").check).toBe("ok");
  });
});

describe("what doesn't apply, and what is only information", () => {
  it("doesn't ask for a second set of hooks", () => {
    expect(rung(claude(connectedStatus()), "hooks-user")).toMatchObject({ check: "not_needed" });
    expect(rung(claude(makeClaudeStatus({ hooks: hooks("missing", "installed"), mcp: CONNECTED })), "hooks-project")).toMatchObject({ check: "not_needed" });
  });

  it("never counts an old session or no lost activity as health", () => {
    const l = claude(makeClaudeStatus({ lastSession: { state: "ended", lastEventAt: "2026-10-31T09:00:00.000Z" } }));
    expect(rung(l, "session").check).toBe("info");
    expect(rung(l, "lost")).toMatchObject({ check: "info", text: "None reported in the last 30 days." });
  });

  it("says when activity was lost, over which time and that it covers every project, without calling the connection broken", () => {
    const l = claude({ ...connectedStatus(), droppedEvents: { count: 37, firstAt: "2026-12-01T10:00:00.000Z", lastAt: "2026-12-20T10:00:00.000Z" } });
    expect(rung(l, "lost").check).toBe("lost");
    expect(rung(l, "lost").text).toMatch(/^37 events from Claude Code weren't recorded between .*2026.* and .*2026/);
    expect(rung(l, "lost").text).toMatch(/every project/);
    expect(l.headline.kind).toBe("connected");
  });
});

describe("a connection check that was just run", () => {
  const pass = { ok: true, message: "fine" };
  it("overrides a healthy headline when it finds something broken, or gets no answer", () => {
    expect(claude(connectedStatus(), { hooks: pass, mcp: pass }).headline.kind).toBe("connected");
    expect(claude(connectedStatus(), { hooks: { ok: false, message: "Buddy rejected the hook's token." }, mcp: pass }).headline.kind).toBe("attention");
    expect(claude(connectedStatus(), { hooks: pass, mcp: { ok: false, message: "Checking the MCP server timed out." } }).headline.kind).toBe("unknown");
  });
  it("tells a failure from no answer", () => {
    expect(checkParts({ hooks: { ok: false, message: "Buddy rejected the hook's token." }, mcp: { ok: false, message: "The claude command did not answer in time." } }).map((p) => p.check)).toEqual(["attention", "unknown"]);
  });
  it("doesn't alarm a project that only has the shared registration", () => {
    expect(codex(makeCodexStatus({ mcp: SHARED, overall: "partial" }), { hooks: { ok: false, message: "No Buddy hooks are installed." }, mcp: pass }).headline.kind).toBe("shared_only");
  });
});

describe("one line for the top bar", () => {
  it("names each agent's own state, and shows the most pressing", () => {
    expect(agentsSummary([claude(connectedStatus()), codex(makeCodexStatus())])).toEqual({ tone: "ok", label: "Agents: Claude Code connected, Codex not connected" });
    expect(agentsSummary([claude(connectedStatus()), codex(makeCodexStatus({ hooks: hooks("outdated", "missing"), mcp: SHARED, overall: "connected" }))])).toEqual({ tone: "attention", label: "Agents: Claude Code connected, Codex needs attention" });
    expect(agentsSummary([claude(makeClaudeStatus()), codex(makeCodexStatus({ mcp: SHARED, overall: "partial" }))]).tone).toBe("off");
  });
});

describe("answers seen from the real commands", () => {
  const unknown = (detail: string, scope: "user" | null = null) => claude(makeClaudeStatus({ hooks: hooks("installed", "missing"), mcp: { state: "unknown", scope, detail }, overall: "partial" }));

  it("says how to get an answer when Claude Code doesn't trust the folder yet", () => {
    const r = rung(unknown("- Not checked (folder not trusted; run `claude` here)", "user"), "mcp");
    expect(r.check).toBe("unknown");
    expect(r.text).toBe("Not checked (folder not trusted; run `claude` here).");
    expect(r.next).toBe("Open Claude Code in this project once and trust the folder, then refresh.");
  });

  it("only advises asking again when asking again could help", () => {
    expect(rung(unknown("Checking the MCP server timed out."), "mcp").next).toBe("Refresh to ask again.");
    expect(rung(unknown("Claude configuration file at C:/x/.claude.json is corrupted: JSON Parse error"), "mcp").next).toBe("Put that right, then refresh.");
  });

  it("gives the same headline right after a check as the page does without one", () => {
    const s = makeClaudeStatus({ hooks: hooks("installed", "missing"), mcp: { state: "unknown", scope: null, detail: "Claude configuration file is corrupted" }, overall: "partial" });
    const v = { hooks: { ok: true, message: "fine" }, mcp: { ok: false, message: "Claude configuration file is corrupted" } };
    expect(claude(s, v).headline.kind).toBe(claude(s).headline.kind);
    expect(checkParts(v, s).map((p) => p.check)).toEqual(["ok", "unknown"]);
  });
});

describe("what a connect or disconnect still has to do", () => {
  const on = connectedStatus();
  it("is nothing once the requested scope is as asked", () => {
    expect(leftToDo(on, AGENTS.claude, "connect", "project")).toEqual([]);
    expect(leftToDo(makeClaudeStatus(), AGENTS.claude, "disconnect", "project")).toEqual([]);
    // Codex's shared registration is meant to stay when one project is disconnected
    expect(leftToDo(makeCodexStatus({ mcp: SHARED }), AGENTS.codex, "disconnect", "project")).toEqual([]);
  });

  it("notices that the requested scope wasn't written, though another one works", () => {
    expect(leftToDo(on, AGENTS.claude, "connect", "user")).toEqual([expect.objectContaining({ title: "Hooks for all projects", text: "Not installed." })]);
  });

  it("lists both halves when nothing was written, and only the hooks beside Codex's shared registration", () => {
    expect(leftToDo(makeClaudeStatus(), AGENTS.claude, "connect", "project").map((l) => l.id)).toEqual(["hooks-project", "mcp"]);
    expect(leftToDo(makeCodexStatus({ mcp: SHARED }), AGENTS.codex, "connect", "project").map((l) => l.id)).toEqual(["hooks-project"]);
  });

  it("names what a disconnect left behind, and never advises reconnecting", () => {
    const left = leftToDo(makeClaudeStatus({ hooks: hooks("partial", "installed"), mcp: CONNECTED }), AGENTS.claude, "disconnect", "project");
    expect(left.map((l) => l.id)).toEqual(["hooks-project", "mcp"]);
    expect(left.map((l) => l.next).join(" ")).not.toMatch(/reconnect/i);
    expect(leftToDo(makeCodexStatus({ mcp: SHARED }), AGENTS.codex, "disconnect", "user").map((l) => l.id)).toEqual(["mcp"]);
  });
});
