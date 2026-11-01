import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contextDeliveries, contextDeliveryNotes, openDatabase } from "@buddy/database";
import { DeliverySummarySchema, MemorySchema, SessionDetailSchema, SessionListSchema } from "@buddy/shared";
import { DeliveryService } from "../src/modules/context/deliveries";
import { createTestApp, TEST_TOKEN, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const TASK = "TASK-TEXT-CANARY rework the checkout flow";
const SEARCH = "SEARCH-CANARY checkout";

async function setup() {
  const dir = join(t.workDir, "shop");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, { "src/checkout.ts": "export const pay = 1;\n" });
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  const note = async (body: Record<string, unknown>) =>
    (await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { content: "Body.", ...body } })).json() as { id: string };
  const rule = await note({ category: "restriction", title: "Never charge twice", content: "Checkout retries reuse the idempotency key.", relatedFiles: ["src/checkout.ts"] });
  const pinned = await note({ category: "decision", title: "Use Stripe for checkout", content: "Checkout payments go through Stripe.", pinned: true });
  const quiet = await note({ category: "convention", title: "Tabs not spaces", content: "Indent with tabs." });
  return { id, dir, rule, pinned, quiet };
}

/** An agent-style call, identifying itself the way Buddy's MCP server does. */
const agent = (url: string, opts: { method?: "GET" | "POST"; payload?: object; agent?: string; session?: string } = {}) =>
  t.call({
    method: opts.method ?? "GET",
    url: `/api/agent${url}`,
    ...(opts.payload ? { payload: opts.payload } : {}),
    headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-buddy-agent": opts.agent ?? "claude-code", "x-buddy-session": opts.session ?? "S1" },
  });

/** A session as the hook records it. */
const startSession = (dir: string, sessionId: string, agentId = "claude-code") =>
  agent("/events", { method: "POST", payload: { events: [{ id: randomUUID(), agent: agentId, sessionId, kind: "session_start", at: Date.now(), cwd: dir, source: "startup" }] } });

const rows = () => ({ deliveries: t.database.db.select().from(contextDeliveries).all(), notes: t.database.db.select().from(contextDeliveryNotes).all() });

describe("what Buddy gives agents is recorded", () => {
  it("for the briefing and each MCP tool that returns notes, tied to the agent's session, oldest first", async () => {
    const { id, dir, rule, pinned } = await setup();
    await startSession(dir, "S1");

    expect((await t.call({ url: `/api/agent/briefing?path=${encodeURIComponent(dir)}&agent=claude-code&session=S1`, headers: { authorization: `Bearer ${TEST_TOKEN}` } })).json().text).toContain("Never charge twice");
    expect((await agent(`/projects/${id}/context`, { method: "POST", payload: { task: TASK } })).statusCode).toBe(200);
    expect((await agent(`/projects/${id}/memories/search?q=${encodeURIComponent(SEARCH)}`)).statusCode).toBe(200);
    expect((await agent(`/projects/${id}/decisions`)).statusCode).toBe(200);

    const [session] = SessionListSchema.parse((await t.call(`/api/projects/${id}/sessions`)).json()).sessions;
    const detail = SessionDetailSchema.parse((await t.call(`/api/projects/${id}/sessions/${session!.id}`)).json());
    expect(detail.deliveries.map((d) => d.channel)).toEqual(["briefing", "context", "search", "decisions"]);
    expect(detail.deliveries[0]!.notes.map((n) => n.title).sort()).toEqual(["Never charge twice", "Use Stripe for checkout"]);
    expect(detail.deliveries.every((d) => d.agent === "claude-code" && d.noteCount === d.notes.length)).toBe(true);
    expect(detail.deliveries[1]!.notes.map((n) => n.id)).toEqual(expect.arrayContaining([rule.id, pinned.id]));

    // never what was asked: no task text or search words anywhere in what was stored
    expect(JSON.stringify(rows())).not.toMatch(/CANARY|checkout flow/);
  });

  it("a request that returned no notes is still recorded (the agent asked), but an impact answer without notes is not", async () => {
    const { id } = await setup();
    await agent(`/projects/${id}/memories/search?q=zebra`);
    expect(rows().deliveries.map((d) => [d.channel, d.noteCount])).toEqual([["search", 0]]);

    await agent(`/projects/${id}/code/impact`, { method: "POST", payload: { paths: ["src/other.ts"] } });
    expect(rows().deliveries).toHaveLength(1);
    await agent(`/projects/${id}/code/impact`, { method: "POST", payload: { paths: ["src/checkout.ts"] } });
    expect(rows().deliveries.map((d) => [d.channel, d.noteCount])).toEqual([["search", 0], ["impact", 1]]);
  });

  it("never includes unreviewed suggestions, and the browser preview records nothing", async () => {
    const { id, dir } = await setup();
    await agent(`/projects/${id}/memories`, { method: "POST", payload: { category: "restriction", title: "Unreviewed checkout idea", content: "x" } });
    await t.call(`/api/projects/${id}/briefing`);
    await t.call({ method: "POST", url: `/api/projects/${id}/context`, payload: { task: "checkout" } });
    expect(rows().deliveries).toEqual([]);

    await agent(`/projects/${id}/context`, { method: "POST", payload: { task: "checkout idea" } });
    await t.call({ url: `/api/agent/briefing?path=${encodeURIComponent(dir)}`, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    const unreviewed = (await t.call(`/api/projects/${id}/memories?verified=false`)).json()[0];
    expect(rows().notes.some((n) => n.memoryId === unreviewed.id)).toBe(false);
  });

  it("keeps working with malformed identities: unknown agent, no session", async () => {
    const { id, dir } = await setup();
    await agent(`/projects/${id}/decisions`, { agent: "Not A Valid Agent!", session: "bad session id with spaces" });
    const res = await t.call({ url: `/api/agent/briefing?path=${encodeURIComponent(dir)}&agent=BAD!&session=${"x".repeat(200)}`, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().text).toContain("Never charge twice");
    expect(rows().deliveries.map((d) => [d.agent, d.externalSessionId])).toEqual([["agent", null], ["agent", null]]);
  });

  it("records nothing while recording is paused, but agents still get their answers", async () => {
    const { id } = await setup();
    await t.call({ method: "PUT", url: "/api/settings", payload: { privacy: { recordSessions: false } } });
    const res = await agent(`/projects/${id}/decisions`);
    expect(res.json().memories.length).toBeGreaterThan(0);
    expect(rows().deliveries).toEqual([]);
  });
});

describe("what the developer sees", () => {
  it("each note says how often it was given and when; the never-given ones can be listed and counted", async () => {
    const { id, rule, quiet } = await setup();
    await agent(`/projects/${id}/decisions`);
    await agent(`/projects/${id}/decisions`);

    const given = MemorySchema.parse((await t.call(`/api/projects/${id}/memories/${rule.id}`)).json()).givenToAgents;
    expect(given.count).toBe(2);
    expect(Date.parse(given.lastAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(MemorySchema.parse((await t.call(`/api/projects/${id}/memories/${quiet.id}`)).json()).givenToAgents).toEqual({ count: 0, lastAt: null });

    const never = (await t.call(`/api/projects/${id}/memories?given=never`)).json() as { title: string }[];
    expect(never.map((m) => m.title)).toEqual(["Tabs not spaces"]);
    expect((await t.call(`/api/projects/${id}/memories?given=never&q=tabs`)).json()).toHaveLength(1);
    expect((await t.call(`/api/projects/${id}/memories/summary`)).json().neverGiven).toBe(1);
  });

  it("the overview counts deliveries, distinct notes, and Claude Code sessions that got nothing (Codex is left out)", async () => {
    const { id, dir } = await setup();
    await startSession(dir, "S1");
    await startSession(dir, "S2");
    await startSession(dir, "C1", "codex");
    await agent(`/projects/${id}/decisions`, { session: "S1" });
    await agent(`/projects/${id}/memories/search?q=stripe`, { session: "S1" });

    const s = DeliverySummarySchema.parse((await t.call(`/api/projects/${id}/deliveries/summary`)).json());
    expect(s).toEqual({ days: 7, deliveries: 2, notesGiven: 2, claudeSessions: 2, claudeSessionsWithoutContext: 1 });
    expect((await t.call(`/api/projects/${id}/deliveries/summary?days=0`)).statusCode).toBe(400);
  });

  it("a note deleted since keeps the count of what was given, but drops out of the list", async () => {
    const { id, dir, quiet } = await setup();
    await startSession(dir, "S1");
    await agent(`/projects/${id}/memories/search?q=tabs`);
    await t.call({ method: "DELETE", url: `/api/projects/${id}/memories/${quiet.id}` });
    const [session] = SessionListSchema.parse((await t.call(`/api/projects/${id}/sessions`)).json()).sessions;
    const [d] = SessionDetailSchema.parse((await t.call(`/api/projects/${id}/sessions/${session!.id}`)).json()).deliveries;
    expect([d!.noteCount, d!.notes]).toEqual([1, []]);
  });
});

describe("deleting", () => {
  it("one session deletes only what was given to it; deleting all sessions deletes all of it", async () => {
    const { id, dir } = await setup();
    await startSession(dir, "S1");
    await startSession(dir, "S2");
    await agent(`/projects/${id}/decisions`, { session: "S1" });
    await agent(`/projects/${id}/decisions`, { session: "S2" });

    const list = SessionListSchema.parse((await t.call(`/api/projects/${id}/sessions`)).json()).sessions;
    const details = await Promise.all(list.map(async (s) => ({ s, d: SessionDetailSchema.parse((await t.call(`/api/projects/${id}/sessions/${s.id}`)).json()) })));
    expect(details.every((x) => x.d.deliveries.length === 1)).toBe(true);

    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}/sessions/${list[0]!.id}` })).statusCode).toBe(204);
    expect(rows().deliveries).toHaveLength(1);

    await t.call({ method: "DELETE", url: `/api/projects/${id}/sessions` });
    expect(rows().deliveries).toEqual([]);
  });

  it("old records go with the session retention period, and recording never throws", () => {
    const handle = openDatabase(":memory:");
    let now = Date.parse("2026-11-01T00:00:00Z");
    const errors: unknown[] = [];
    const service = new DeliveryService(handle.db, () => true, () => now, randomUUID, (err) => errors.push(err));
    // a project to point at, written directly: this test is about the service alone
    handle.db.run(sql`insert into projects (id, name, root_path, created_at, updated_at) values ('p', 'p', '/p', 0, 0)`);
    service.record({ projectId: "p", agent: "claude-code", sessionId: "S1", channel: "search", memoryIds: [] });
    now += 10 * 24 * 3600_000;
    service.record({ projectId: "p", agent: "claude-code", sessionId: "S1", channel: "search", memoryIds: [] });
    expect(service.purgeOlderThan(7)).toBe(1);

    // a note that doesn't exist breaks the insert: the error is reported, not thrown, and nothing half-written remains
    expect(() => service.record({ projectId: "p", agent: "claude-code", sessionId: "S1", channel: "context", memoryIds: ["no-such-note"] })).not.toThrow();
    expect(errors).toHaveLength(1);
    expect(handle.db.select().from(contextDeliveries).all()).toHaveLength(1);
    handle.close();
  });
});
