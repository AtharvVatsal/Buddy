import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inspectDatabaseFile, knownMigrationCount, openDatabase, restoreDatabaseFile } from "@buddy/database";
import { BackupFileSchema, SettingsSchema, StorageSummarySchema, type AgentEventInput } from "@buddy/shared";
import { createTestApp, TEST_TOKEN, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, { "src/a.ts": "x\n" });
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
});
afterEach(() => t.close());

const settings = async () => SettingsSchema.parse((await t.call("/api/settings")).json());
const put = (body: object) => t.call({ method: "PUT", url: "/api/settings", payload: body });

function ev(over: Partial<AgentEventInput> = {}): AgentEventInput {
  return { id: randomUUID(), agent: "claude-code", sessionId: "s1", kind: "turn_start", at: Date.now(), cwd: dir, ...over } as AgentEventInput;
}
const send = (events: AgentEventInput[]) => t.call({ method: "POST", url: "/api/agent/events", payload: { events }, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
const sessionCount = async () => (await t.call(`/api/projects/${id}/sessions`)).json().sessions.length;

describe("settings", () => {
  it("start with recording on and nothing deleted automatically", async () => {
    expect(await settings()).toEqual({ privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } });
  });

  it("change one preference without touching the others", async () => {
    expect((await put({ privacy: { recordSessions: false } })).json().privacy).toEqual({ recordSessions: false, sessionRetentionDays: null });
    expect((await put({ privacy: { sessionRetentionDays: 30 } })).json().privacy).toEqual({ recordSessions: false, sessionRetentionDays: 30 });
    expect((await put({ privacy: { sessionRetentionDays: null } })).json().privacy.sessionRetentionDays).toBeNull();
    expect((await put({})).statusCode).toBe(200);
  });

  it("refuse values and fields that make no sense", async () => {
    for (const body of [{ privacy: { sessionRetentionDays: 0 } }, { privacy: { sessionRetentionDays: -5 } }, { privacy: { sessionRetentionDays: 1.5 } }, { privacy: { sessionRetentionDays: 99999 } }, { privacy: { recordSessions: "yes" } }, { colour: "red" }]) {
      expect((await put(body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await settings()).privacy).toEqual({ recordSessions: true, sessionRetentionDays: null });
  });

  it("survive a restart, and a damaged stored value falls back to the defaults", async () => {
    const workDir = t.workDir;
    const file = join(workDir, "persist.db");
    const first = await createTestApp({ dbFile: file });
    await first.call({ method: "PUT", url: "/api/settings", payload: { privacy: { recordSessions: false, sessionRetentionDays: 90 } } });
    await first.app.close();
    first.database.close();

    const db = openDatabase(file);
    const second = await (await import("../src/app")).createApp({ config: { host: "127.0.0.1", port: 47321, trustedPorts: [], dataDir: join(workDir, "data2"), dbFile: file, webDistDir: null }, database: db, agentToken: TEST_TOKEN, logger: false });
    const kept = await second.inject({ url: "/api/settings", headers: { host: "127.0.0.1:47321" } });
    expect(kept.json().privacy).toEqual({ recordSessions: false, sessionRetentionDays: 90 });
    await second.close();

    db.db.run(`update app_settings set value = '{not json' where key = 'privacy'` as never);
    const third = await (await import("../src/app")).createApp({ config: { host: "127.0.0.1", port: 47321, trustedPorts: [], dataDir: join(workDir, "data2"), dbFile: file, webDistDir: null }, database: db, agentToken: TEST_TOKEN, logger: false });
    expect((await third.inject({ url: "/api/settings", headers: { host: "127.0.0.1:47321" } })).json().privacy).toEqual({ recordSessions: true, sessionRetentionDays: null });
    await third.close();
    db.close();
    first.database.close = () => undefined; // already closed above; the helper's cleanup calls it again
  });

  it("are not reachable with an agent token from a browser origin, and agents have no route to them", async () => {
    expect((await t.call({ url: "/api/agent/settings", headers: { authorization: `Bearer ${TEST_TOKEN}` } })).statusCode).toBe(404);
    expect((await t.call({ method: "PUT", url: "/api/settings", payload: { privacy: { recordSessions: false } }, headers: { origin: "http://evil.example" } })).statusCode).toBe(403);
    expect((await settings()).privacy.recordSessions).toBe(true);
  });
});

describe("pausing recording", () => {
  it("stores nothing while paused, says so, and resumes when switched back on", async () => {
    await put({ privacy: { recordSessions: false } });
    const paused = await send([ev(), ev({ kind: "session_start" })]);
    expect(paused.json()).toEqual({ accepted: 0, duplicate: 0, ignored: 2, paused: true });
    expect(await sessionCount()).toBe(0);

    await put({ privacy: { recordSessions: true } });
    expect((await send([ev({ id: randomUUID() })])).json()).toMatchObject({ accepted: 1, paused: false });
    expect(await sessionCount()).toBe(1);
  });

  it("keeps what was already recorded", async () => {
    await send([ev()]);
    await put({ privacy: { recordSessions: false } });
    expect(await sessionCount()).toBe(1);
  });
});

describe("retention", () => {
  const day = 24 * 3600_000;
  const record = async (sessionId: string, daysAgo: number) => {
    await send([ev({ sessionId, at: Date.now() - daysAgo * day })]);
    // events with a timestamp far in the past are accepted (within 7 days of skew) — older ones are clamped to now, so write directly
    t.database.db.run(`update sessions set last_event_at = ${Date.now() - daysAgo * day} where external_id = '${sessionId}'` as never);
  };

  it("deletes sessions older than the chosen period, and only those, as soon as it is chosen", async () => {
    await record("fresh", 1);
    await record("middling", 20);
    await record("old", 45);
    await record("ancient", 400);
    expect(await sessionCount()).toBe(4);

    await put({ privacy: { sessionRetentionDays: 30 } });
    const ids = (await t.call(`/api/projects/${id}/sessions`)).json().sessions.length;
    expect(ids).toBe(2);

    await put({ privacy: { sessionRetentionDays: 7 } });
    expect(await sessionCount()).toBe(1); // only "fresh" is within a week
  });

  it("deletes a purged session's events too", async () => {
    await record("old", 100);
    await put({ privacy: { sessionRetentionDays: 30 } });
    expect(t.database.db.get<{ n: number }>(`select count(*) as n from session_events` as never)?.n ?? 0).toBe(0);
  });

  it("keeps everything when no period is set", async () => {
    await record("ancient", 900);
    await put({ privacy: { recordSessions: true } });
    expect(await sessionCount()).toBe(1);
  });
});

describe("deleting every recorded session of a project", () => {
  it("removes them all, reports how many, and leaves other projects alone", async () => {
    const other = join(t.workDir, "other");
    mkdirSync(other, { recursive: true });
    writeFiles(other, { "a.ts": "x\n" });
    const otherId = (await t.call({ method: "POST", url: "/api/projects", payload: { path: other } })).json().id;
    await send([ev({ sessionId: "a" }), ev({ sessionId: "b" }), ev({ sessionId: "c", cwd: other })]);

    const res = await t.call({ method: "DELETE", url: `/api/projects/${id}/sessions` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deletedSessions: 2 });
    expect(await sessionCount()).toBe(0);
    expect((await t.call(`/api/projects/${otherId}/sessions`)).json().sessions).toHaveLength(1);
    expect((await t.call({ method: "DELETE", url: "/api/projects/nope/sessions" })).statusCode).toBe(404);
  });
});

describe("storage and backups", () => {
  let file: TestApp;
  beforeEach(async () => {
    file = await createTestApp({ dbFile: join(t.workDir, "buddy.db") });
    const d = join(file.workDir, "proj");
    mkdirSync(d, { recursive: true });
    writeFiles(d, { "a.ts": "export const a = 1;\n" });
    await file.call({ method: "POST", url: "/api/projects", payload: { path: d } });
    await file.call({ method: "POST", url: `/api/projects/${(await file.call("/api/projects")).json()[0].id}/memories`, payload: { title: "Use PostgreSQL", content: "Relational.", category: "decision" } });
  });
  afterEach(() => file.close());

  it("reports where data lives, how big it is and what it holds", async () => {
    const s = StorageSummarySchema.parse((await file.call("/api/storage")).json());
    expect(s.databaseFile).toMatch(/buddy\.db$/);
    expect(s.databaseBytes).toBeGreaterThan(0);
    expect(s.counts).toMatchObject({ projects: 1, memories: 1 });
    expect(s.backups).toEqual([]);
  });

  it("makes a backup that is a complete, checked copy, and lists it", async () => {
    const res = await file.call({ method: "POST", url: "/api/storage/backups" });
    expect(res.statusCode).toBe(201);
    const b = BackupFileSchema.parse(res.json());
    expect(b.name).toMatch(/^buddy-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}\.db$/);
    expect(existsSync(b.path)).toBe(true);
    expect(inspectDatabaseFile(b.path)).toMatchObject({ ok: true, counts: { projects: 1, memories: 1 } });
    expect(StorageSummarySchema.parse((await file.call("/api/storage")).json()).backups.map((x) => x.name)).toEqual([b.name]);
  });

  it("keeps the ten newest backups — never the oldest — and never overwrites one", async () => {
    const made: string[] = [];
    for (let i = 0; i < 12; i++) made.push(BackupFileSchema.parse((await file.call({ method: "POST", url: "/api/storage/backups" })).json()).name);
    expect(new Set(made).size).toBe(12);
    expect(StorageSummarySchema.parse((await file.call("/api/storage")).json()).backups.map((x) => x.name)).toEqual(made.slice(2).reverse());
  });

  it("a backup restores into a working database with the same data", async () => {
    const b = BackupFileSchema.parse((await file.call({ method: "POST", url: "/api/storage/backups" })).json());
    const target = join(file.workDir, "restored", "buddy.db");
    restoreDatabaseFile(target, b.path);
    const db = openDatabase(target);
    expect(db.db.get<{ n: number }>(`select count(*) as n from memories` as never)?.n).toBe(1);
    db.close();
  });
});

describe("inspecting and restoring database files", () => {
  const make = (name: string) => join(t.workDir, name);

  it("accepts a real Buddy database and refuses everything else, with a reason", () => {
    const real = make("real.db");
    openDatabase(real).close();
    expect(inspectDatabaseFile(real)).toMatchObject({ ok: true, problem: null, counts: { projects: 0, memories: 0, sessions: 0 } });

    expect(inspectDatabaseFile(make("nope.db"))).toMatchObject({ ok: false, problem: "That file does not exist." });

    writeFileSync(make("text.db"), "this is not a database at all, just some text".repeat(50));
    expect(inspectDatabaseFile(make("text.db")).ok).toBe(false);

    const other = openDatabase(make("other.db"));
    other.db.run(`drop table __drizzle_migrations` as never);
    other.close();
    expect(inspectDatabaseFile(make("other.db"))).toMatchObject({ ok: false, problem: "That file is not a Buddy database." });
  });

  it("refuses a database written by a newer Buddy", () => {
    const file = make("future.db");
    const db = openDatabase(file);
    for (let i = 0; i <= 12; i++) db.db.run(`insert into __drizzle_migrations (hash, created_at) values ('future-${i}', ${Date.now() + i})` as never);
    db.close();
    expect(inspectDatabaseFile(file)).toMatchObject({ ok: false, newerThanThisBuddy: true });
    expect(() => restoreDatabaseFile(make("live.db"), file)).toThrow(/newer version of Buddy/);
    expect(existsSync(make("live.db"))).toBe(false); // nothing was touched
    expect(knownMigrationCount()).toBeGreaterThan(5);
  });

  it("detects a damaged file", () => {
    const file = make("damaged.db");
    const good = openDatabase(file);
    good.db.run(`insert into projects (id, name, root_path, created_at, updated_at) values ('a','a','/a',1,1)` as never);
    good.close();
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes.subarray(0, 4096), Buffer.alloc(4096, 0xff), bytes.subarray(8192)]));
    expect(inspectDatabaseFile(file).ok).toBe(false);
  });

  it("restoring keeps the database it replaces, drops its write-ahead log, and can itself be undone", () => {
    const live = make("live.db");
    const first = openDatabase(live);
    first.db.run(`insert into projects (id, name, root_path, created_at, updated_at) values ('p1','one','/one',1,1)` as never);
    first.close();
    const backup = make("backup.db");
    copyFileSync(live, backup);

    const later = openDatabase(live);
    later.db.run(`insert into projects (id, name, root_path, created_at, updated_at) values ('p2','two','/two',2,2)` as never);
    later.close();
    writeFileSync(`${live}-wal`, "stale log"); // as if Buddy had stopped uncleanly

    const { previous } = restoreDatabaseFile(live, backup, new Date("2026-10-31T12:00:00Z"));
    expect(previous).toMatch(/live\.db\.before-restore-2026-10-31T12-00-00-000Z$/);
    expect(existsSync(`${live}-wal`)).toBe(false);

    const restored = openDatabase(live);
    expect(restored.db.all<{ id: string }>(`select id from projects` as never).map((r) => r.id)).toEqual(["p1"]);
    restored.close();
    expect(inspectDatabaseFile(previous!)).toMatchObject({ ok: true, counts: { projects: 2 } }); // the undo is intact
  });

  it("restores into a folder that does not exist yet", () => {
    const backup = make("b.db");
    openDatabase(backup).close();
    const target = join(t.workDir, "fresh", "deeper", "buddy.db");
    expect(restoreDatabaseFile(target, backup).previous).toBeNull();
    expect(inspectDatabaseFile(target).ok).toBe(true);
  });
});
