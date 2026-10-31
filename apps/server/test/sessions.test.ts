import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IngestResultSchema, SessionDetailSchema, SessionListSchema, type AgentEventInput, type SessionSummary } from "@buddy/shared";
import { MemoryService } from "../src/modules/memory/service";
import { createTestApp, TEST_TOKEN, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let projectId: string;

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, { "src/a.ts": "x\n" });
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  projectId = res.json().id;
});
afterEach(() => t.close());

const NOW = () => Date.now();

type ToolOver = Partial<NonNullable<AgentEventInput["tool"]>>;

function ev(over: Omit<Partial<AgentEventInput>, "tool"> & { tool?: ToolOver } = {}): AgentEventInput {
  const { tool, ...rest } = over;
  const base: AgentEventInput = { id: randomUUID(), agent: "claude-code", sessionId: "sess-1", kind: "tool", at: NOW(), cwd: dir, ...rest };
  if (base.kind === "tool") base.tool = { name: "Read", kind: "read", ok: true, interrupted: false, path: "src/a.ts", ...tool };
  return base;
}

const send = (events: unknown[], token: string | null = TEST_TOKEN) =>
  t.call({ method: "POST", url: "/api/agent/events", payload: { events }, headers: token ? { authorization: `Bearer ${token}` } : {} });

const ingest = async (events: AgentEventInput[]) => {
  const res = await send(events);
  expect(res.statusCode, res.body).toBe(200);
  return IngestResultSchema.parse(res.json());
};

const sessions = async (id = projectId): Promise<SessionSummary[]> => SessionListSchema.parse((await t.call(`/api/projects/${id}/sessions`)).json()).sessions;
const detail = async (sessionId: string, qs = "") => SessionDetailSchema.parse((await t.call(`/api/projects/${projectId}/sessions/${sessionId}${qs}`)).json());

describe("ingest request validation", () => {
  it("needs the agent token", async () => {
    expect((await send([ev()], null)).statusCode).toBe(401);
    expect((await send([ev()], "b".repeat(64))).statusCode).toBe(401);
  });

  it("rejects malformed batches without storing anything", async () => {
    const cases: [string, unknown][] = [
      ["empty batch", []],
      ["over 100 events", Array.from({ length: 101 }, () => ev())],
      ["tool event without a tool", { ...ev(), tool: undefined }],
      ["non-tool event with a tool", ev({ kind: "turn_start" }) && { ...ev({ kind: "turn_start" }), tool: { name: "Read", kind: "read", ok: true } }],
      ["bad id", { ...ev(), id: "not-a-uuid" }],
      ["bad agent id", { ...ev(), agent: "Evil Agent!" }],
      ["bad session id", { ...ev(), sessionId: "has spaces" }],
      ["unknown event kind", { ...ev(), kind: "keylog" }],
      ["negative duration", ev({ tool: { durationMs: -5 } })],
      ["unknown command category", ev({ tool: { name: "Bash", kind: "shell", command: { category: "exfiltrate" as never, exitCode: 0 } } })],
    ];
    for (const [label, body] of cases) {
      const events = Array.isArray(body) ? body : [body];
      expect((await send(events)).statusCode, label).toBe(400);
    }
    expect(await sessions()).toEqual([]);
  });
});

describe("what is stored", () => {
  it("drops every field outside the allowlist, so prompts, command text and output cannot be kept", async () => {
    const dirty = {
      ...ev({ tool: { name: "PowerShell", kind: "shell", ok: false, command: { category: "test", exitCode: 1 } } }),
      prompt: "SENTINEL_PROMPT sk-live-secret",
      last_assistant_message: "SENTINEL_ASSISTANT",
      env: { CLAUDE_CODE_MESSAGING_TOKEN: "SENTINEL_TOKEN" },
      transcript_path: "C:\\Users\\dev\\SENTINEL_TRANSCRIPT.jsonl",
    };
    (dirty.tool as Record<string, unknown>).command = { category: "test", exitCode: 1, text: "SENTINEL_COMMAND rm -rf /" };
    (dirty.tool as Record<string, unknown>).output = "SENTINEL_OUTPUT";
    (dirty.tool as Record<string, unknown>).content = "SENTINEL_CONTENT";

    expect((await send([dirty])).statusCode).toBe(200);
    const everything = JSON.stringify([
      t.database.db.all(sql`select * from session_events`),
      t.database.db.all(sql`select * from sessions`),
      (await t.call(`/api/projects/${projectId}/sessions`)).json(),
    ]);
    expect(everything).not.toContain("SENTINEL");
    expect(everything).not.toContain("sk-live");
    expect(everything).toContain("PowerShell"); // the real data did get stored
  });

  it("keeps project-relative paths and forgets paths that are outside the project", async () => {
    await ingest([
      ev({ tool: { path: "src/a.ts" } }),
      ev({ tool: { path: "../../etc/passwd" } }),
      ev({ tool: { path: "/etc/passwd" } }),
      ev({ tool: { path: "C:\\Windows\\win.ini" } }),
    ]);
    const [s] = await sessions();
    const paths = (await detail(s!.id)).events.map((e) => e.tool?.path);
    expect(paths.filter(Boolean)).toEqual(["src/a.ts"]);
    expect(paths.filter((p) => p === null)).toHaveLength(3);
    expect(JSON.stringify(t.database.db.all(sql`select path from session_events`))).not.toMatch(/passwd|win\.ini/);
  });

  it("records that a secret-looking file was touched, but never its name", async () => {
    await ingest([ev({ tool: { name: "Read", kind: "read", path: ".env.production" } }), ev({ tool: { name: "Edit", kind: "edit", path: "keys/server.pem" } }), ev({ tool: { path: "src/a.ts" } })]);
    const [s] = await sessions();
    expect(s!.touchedSensitive).toBe(true);
    const events = (await detail(s!.id)).events.filter((e) => e.tool);
    expect(events.filter((e) => e.tool!.sensitive)).toHaveLength(2);
    expect(events.filter((e) => e.tool!.sensitive).every((e) => e.tool!.path === null)).toBe(true);
    const rows = JSON.stringify(t.database.db.all(sql`select * from session_events`));
    expect(rows).not.toMatch(/\.env|server\.pem/);
    // secret-looking files don't count as files read/changed (they have no name to count)
    expect(s!.counts).toMatchObject({ filesRead: 1, filesChanged: 0 });
  });

  it("does not report a secret touch for ordinary sessions", async () => {
    await ingest([ev()]);
    expect((await sessions())[0]!.touchedSensitive).toBe(false);
  });
});

describe("which events are kept", () => {
  it("accepts events from the project folder and its subfolders, and drops everything else", async () => {
    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    const outside = join(t.workDir, "elsewhere");
    mkdirSync(outside);
    const result = await ingest([ev({ cwd: dir }), ev({ cwd: join(dir, "src", "deep") }), ev({ cwd: outside }), ev({ cwd: join(t.workDir, "shop-other") }), ev({ cwd: "relative/path" })]);
    expect(result).toEqual({ accepted: 2, duplicate: 0, ignored: 3, paused: false });
    expect((await sessions())[0]!.counts.toolCalls).toBe(2);
  });

  it("is idempotent: replaying a batch changes nothing", async () => {
    const batch = [ev({ kind: "session_start", source: "startup" }), ev(), ev({ tool: { name: "Edit", kind: "edit", path: "src/a.ts" } })];
    expect(await ingest(batch)).toEqual({ accepted: 3, duplicate: 0, ignored: 0, paused: false });
    const before = (await sessions())[0]!;
    expect(await ingest(batch)).toEqual({ accepted: 0, duplicate: 3, ignored: 0, paused: false });
    expect((await sessions())[0]).toEqual(before);
    expect(await sessions()).toHaveLength(1);
  });

  it("keeps separate agents and separate session ids apart", async () => {
    await ingest([ev({ sessionId: "a" }), ev({ sessionId: "b" }), ev({ sessionId: "a", agent: "codex" })]);
    expect(await sessions()).toHaveLength(3);
  });
});

describe("session lifecycle", () => {
  it("summarises a whole session from observed events", async () => {
    const t0 = NOW() - 120_000;
    await ingest([
      ev({ kind: "session_start", at: t0, source: "startup" }),
      ev({ kind: "turn_start", at: t0 + 1000 }),
      ev({ at: t0 + 5_000, tool: { name: "Read", kind: "read", path: "src/a.ts" } }),
      ev({ at: t0 + 6_000, tool: { name: "Read", kind: "read", path: "src/a.ts" } }), // same file twice
      ev({ at: t0 + 7_000, tool: { name: "Read", kind: "read", path: "src/b.ts" } }),
      ev({ at: t0 + 10_000, tool: { name: "PowerShell", kind: "shell", ok: false, command: { category: "test", exitCode: 1 } } }),
      ev({ at: t0 + 20_000, tool: { name: "Edit", kind: "edit", path: "src/a.ts" } }),
      ev({ at: t0 + 21_000, tool: { name: "Write", kind: "write", path: "src/new.ts" } }),
      ev({ at: t0 + 22_000, tool: { name: "Edit", kind: "edit", ok: false, path: "src/never.ts" } }), // failed edits don't count
      ev({ at: t0 + 30_000, tool: { name: "PowerShell", kind: "shell", ok: true, command: { category: "test", exitCode: null } } }),
      ev({ at: t0 + 31_000, tool: { name: "PowerShell", kind: "shell", ok: true, command: { category: "git", exitCode: null } } }),
      ev({ kind: "turn_end", at: t0 + 40_000 }),
      ev({ kind: "session_end", at: t0 + 41_000, reason: "prompt_input_exit" }),
    ]);

    const [s] = await sessions();
    expect(s).toMatchObject({
      agent: "claude-code",
      state: "ended",
      endReason: "prompt_input_exit",
      durationSeconds: 41,
      counts: { toolCalls: 9, filesRead: 2, filesChanged: 2, commands: 3, failures: 2, testsRun: 2, testsPassed: 1, testsFailed: 1 },
    });
    expect(s!.startedAt).toBe(new Date(t0).toISOString());
    expect(s!.endedAt).toBe(new Date(t0 + 41_000).toISOString());
    // the *latest* observed test result wins, and success implies exit code 0
    expect(s!.lastTest).toMatchObject({ passed: true, exitCode: 0 });

    const d = await detail(s!.id);
    expect(d.events.map((e) => e.kind)).toEqual(["session_start", "turn_start", ...Array(9).fill("tool"), "turn_end", "session_end"]);
    expect(d.events.map((e) => e.at)).toEqual([...d.events.map((e) => e.at)].sort());
    const failedTest = d.events.find((e) => e.tool?.command?.exitCode === 1)!;
    expect(failedTest.tool).toMatchObject({ ok: false, command: { category: "test", exitCode: 1 } });
  });

  it("reports no test result when none was observed", async () => {
    await ingest([ev(), ev({ tool: { name: "PowerShell", kind: "shell", command: { category: "build", exitCode: null } } })]);
    expect((await sessions())[0]!.lastTest).toBeNull();
    expect((await sessions())[0]!.counts.testsRun).toBe(0);
  });

  it("tells active from quiet from ended using the time of the last activity", async () => {
    await ingest([ev({ sessionId: "live", at: NOW() }), ev({ sessionId: "stale", at: NOW() - 10 * 60_000 }), ev({ sessionId: "done", at: NOW() - 10 * 60_000 }), ev({ sessionId: "done", kind: "session_end", at: NOW() - 9 * 60_000, reason: "other" })]);
    const byId = Object.fromEntries((await sessions()).map((s) => [s.id, s]));
    const states = Object.values(byId).map((s) => s.state).sort();
    expect(states).toEqual(["active", "ended", "quiet"]);
  });

  it("handles late and out-of-order events", async () => {
    const t0 = NOW() - 60_000;
    // the end arrives first (e.g. the start was spooled while Buddy was down), then the earlier events
    await ingest([ev({ kind: "session_end", at: t0 + 30_000, reason: "other" })]);
    await ingest([ev({ kind: "session_start", at: t0 }), ev({ at: t0 + 10_000 })]);
    const [s] = await sessions();
    expect(s!.startedAt).toBe(new Date(t0).toISOString());
    expect(s!.endedAt).toBe(new Date(t0 + 30_000).toISOString());
    expect(s!.state).toBe("ended");
    expect(s!.counts.toolCalls).toBe(1);
  });

  it("reopens a session that shows activity after its end (a resumed session)", async () => {
    const t0 = NOW() - 60_000;
    await ingest([ev({ kind: "session_start", at: t0 }), ev({ kind: "session_end", at: t0 + 5_000, reason: "other" })]);
    expect((await sessions())[0]!.state).toBe("ended");
    await ingest([ev({ kind: "session_start", at: NOW(), source: "resume" })]);
    const [s] = await sessions();
    expect(s).toMatchObject({ state: "active", endedAt: null, endReason: null });
  });

  it("does not trust wildly wrong clocks", async () => {
    await ingest([ev({ at: NOW() + 30 * 24 * 3600_000 })]);
    const [s] = await sessions();
    expect(Date.parse(s!.lastEventAt)).toBeLessThan(NOW() + 60_000);
  });
});

describe("reading sessions", () => {
  it("lists newest first, honours limits, and validates the query", async () => {
    await ingest([ev({ sessionId: "old", at: NOW() - 3 * 3600_000 }), ev({ sessionId: "mid", at: NOW() - 2 * 3600_000 }), ev({ sessionId: "new", at: NOW() - 3600_000 })]);
    const all = await sessions();
    expect(all.map((s) => Date.parse(s.startedAt))).toEqual([...all.map((s) => Date.parse(s.startedAt))].sort((a, b) => b - a));
    const limited = SessionListSchema.parse((await t.call(`/api/projects/${projectId}/sessions?limit=2`)).json());
    expect(limited.sessions).toHaveLength(2);
    expect((await t.call(`/api/projects/${projectId}/sessions?limit=0`)).statusCode).toBe(400);
    expect((await t.call(`/api/projects/${projectId}/sessions?limit=101`)).statusCode).toBe(400);
  });

  it("returns the newest events of a long session and says it was cut", async () => {
    const t0 = NOW() - 100_000;
    await ingest(Array.from({ length: 30 }, (_, i) => ev({ at: t0 + i * 1000, tool: { name: "Read", kind: "read", path: `src/f${i}.ts` } })));
    const [s] = await sessions();
    const d = await detail(s!.id, "?limit=10");
    expect(d.events).toHaveLength(10);
    expect(d.truncated).toBe(true);
    expect(d.events.at(-1)!.tool!.path).toBe("src/f29.ts");
    expect(d.events[0]!.tool!.path).toBe("src/f20.ts");
    expect((await detail(s!.id)).truncated).toBe(false);
  });

  it("answers 404 for unknown projects and sessions", async () => {
    expect((await t.call("/api/projects/nope/sessions")).statusCode).toBe(404);
    expect((await t.call(`/api/projects/${projectId}/sessions/nope`)).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${projectId}/sessions/nope` })).statusCode).toBe(404);
  });

  it("never shows one project's sessions to another", async () => {
    const other = join(t.workDir, "other");
    mkdirSync(other);
    const otherId = (await t.call({ method: "POST", url: "/api/projects", payload: { path: other } })).json().id as string;
    await ingest([ev({ cwd: dir }), ev({ cwd: other, sessionId: "sess-other" })]);

    expect(await sessions(projectId)).toHaveLength(1);
    expect(await sessions(otherId)).toHaveLength(1);
    const mine = (await sessions(projectId))[0]!;
    expect((await t.call(`/api/projects/${otherId}/sessions/${mine.id}`)).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${otherId}/sessions/${mine.id}` })).statusCode).toBe(404);
    expect(await sessions(projectId)).toHaveLength(1);
  });
});

describe("notes suggested during a session", () => {
  it("ties suggestions to the session whose id the MCP server used", async () => {
    await ingest([ev({ sessionId: "sess-A" }), ev({ sessionId: "sess-B" })]);
    const memory = new MemoryService(t.database.db);
    const mine = memory.create(projectId, { category: "convention", title: "From session A", content: "x" }, { agent: "claude-code", session: "sess-A" });
    memory.create(projectId, { category: "convention", title: "From session B", content: "x" }, { agent: "claude-code", session: "sess-B" });
    memory.create(projectId, { category: "convention", title: "Typed by the developer", content: "x" });
    memory.create(projectId, { category: "convention", title: "Another agent, same id", content: "x" }, { agent: "codex", session: "sess-A" });
    memory.update(projectId, mine.id, { verified: true });

    const all = await sessions();
    const a = all.find((s) => s.counts.toolCalls === 1 && s.id)!;
    const details = await Promise.all(all.map((s) => detail(s.id)));
    const titles = details.map((d) => d.suggestedMemories.map((m) => m.title));
    expect(titles.flat().sort()).toEqual(["From session A", "From session B"]);
    expect(details.find((d) => d.suggestedMemories.some((m) => m.title === "From session A"))!.suggestedMemories).toEqual([
      { id: mine.id, title: "From session A", category: "convention", verified: true },
    ]);
    expect(a).toBeDefined();
  });

  it("never shows another project's notes, even with the same session id", async () => {
    const other = join(t.workDir, "other");
    mkdirSync(other);
    const otherId = (await t.call({ method: "POST", url: "/api/projects", payload: { path: other } })).json().id as string;
    await ingest([ev({ sessionId: "shared-id" })]);
    new MemoryService(t.database.db).create(otherId, { category: "decision", title: "Other project's note", content: "x" }, { agent: "claude-code", session: "shared-id" });
    const [s] = await sessions();
    expect((await detail(s!.id)).suggestedMemories).toEqual([]);
  });
});

describe("deleting recorded activity", () => {
  it("deletes one session and its events", async () => {
    await ingest([ev({ sessionId: "keep" }), ev({ sessionId: "drop" }), ev({ sessionId: "drop" })]);
    const drop = (await sessions()).find((s) => s.counts.toolCalls === 2)!;
    expect((await t.call({ method: "DELETE", url: `/api/projects/${projectId}/sessions/${drop.id}` })).statusCode).toBe(204);
    expect(await sessions()).toHaveLength(1);
    expect(t.database.db.all<{ n: number }>(sql`select count(*) as n from session_events`)[0]!.n).toBe(1);
  });

  it("removing the project removes its sessions and events", async () => {
    await ingest([ev(), ev()]);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${projectId}` })).statusCode).toBe(204);
    expect(t.database.db.all<{ n: number }>(sql`select count(*) as n from sessions`)[0]!.n).toBe(0);
    expect(t.database.db.all<{ n: number }>(sql`select count(*) as n from session_events`)[0]!.n).toBe(0);
  });
});

describe("agents that do not report outcomes (Codex)", () => {
  const codex = (over: Omit<Partial<AgentEventInput>, "tool"> & { tool?: ToolOver } = {}) => ev({ agent: "codex", sessionId: "codex-1", ...over });
  const shell = (category: "test" | "other", ok: boolean | null = null): ToolOver => ({ name: "Bash", kind: "shell", ok, path: undefined, command: { category, exitCode: null } });

  it("accepts a null outcome and stores it as unknown, never as success or failure", async () => {
    const res = await ingest([codex({ kind: "session_start", source: "fork" }), codex({ tool: shell("test") })]);
    expect(res.accepted).toBe(2);
    const [s] = await sessions();
    const d = await detail(s!.id);
    expect(s!.agent).toBe("codex");
    expect(d.events.find((e) => e.kind === "tool")!.tool).toMatchObject({ ok: null, command: { category: "test", exitCode: null } });
    expect(d.events[0]!.source).toBe("fork");
  });

  it("counts unknown results separately: not as failures, not as passes", async () => {
    await ingest([codex({ tool: shell("test") }), codex({ tool: shell("other") }), codex({ tool: shell("test") })]);
    const [s] = await sessions();
    expect(s!.counts).toMatchObject({ toolCalls: 3, commands: 3, failures: 0, testsRun: 2, testsPassed: 0, testsFailed: 0, testsUnreported: 2, unreportedOutcomes: 3 });
    expect(s!.lastTest).toMatchObject({ passed: null, exitCode: null });
  });

  it("keeps Claude Code's observed outcomes exact when both agents work in one project", async () => {
    await ingest([ev({ tool: { name: "PowerShell", kind: "shell", ok: false, path: undefined, command: { category: "test", exitCode: 1 } } }), codex({ tool: shell("test") })]);
    const all = await sessions();
    const claude = all.find((x) => x.agent === "claude-code")!;
    const other = all.find((x) => x.agent === "codex")!;
    expect(claude.counts).toMatchObject({ failures: 1, testsFailed: 1, testsUnreported: 0, unreportedOutcomes: 0 });
    expect(claude.lastTest).toMatchObject({ passed: false, exitCode: 1 });
    expect(other.counts).toMatchObject({ failures: 0, testsFailed: 0, testsUnreported: 1, unreportedOutcomes: 1 });
  });

  it("counts a file edit whose outcome is unknown as touched, but a reported failure as nothing", async () => {
    await ingest([
      codex({ tool: { name: "apply_patch", kind: "edit", ok: null, path: "src/a.ts" } }),
      ev({ sessionId: "sess-2", tool: { name: "Edit", kind: "edit", ok: false, path: "src/a.ts" } }),
    ]);
    const all = await sessions();
    expect(all.find((x) => x.agent === "codex")!.counts.filesChanged).toBe(1);
    expect(all.find((x) => x.agent === "claude-code")!.counts.filesChanged).toBe(0);
  });
});
