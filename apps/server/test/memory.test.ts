import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memories, memoryFiles } from "@buddy/database";
import { MemorySchema, MemorySummarySchema, SimilarMemoriesSchema, type Memory } from "@buddy/shared";
import { createTestApp, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

async function project(name: string, files: Record<string, string> = {}): Promise<string> {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, files);
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}

const base = (id: string) => `/api/projects/${id}/memories`;

async function remember(projectId: string, body: Record<string, unknown> = {}): Promise<Memory> {
  const res = await t.call({
    method: "POST",
    url: base(projectId),
    payload: { category: "decision", title: "Use PostgreSQL", content: "We need relational constraints and transactions.", ...body },
  });
  expect(res.statusCode, res.body).toBe(201);
  return MemorySchema.parse(res.json());
}

async function search(projectId: string, q: string, extra = ""): Promise<Memory[]> {
  const res = await t.call(`${base(projectId)}?q=${encodeURIComponent(q)}${extra}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

/** Looks in the FTS table itself (no join), so a stale index entry cannot hide behind a missing row. */
const ftsHits = (word: string): number =>
  t.database.db.all<{ rowid: number }>(sql`select rowid from memories_fts where memories_fts match ${`"${word}"`}`).length;

describe("creating and reading memories", () => {
  it("creates a memory with sensible defaults and returns it", async () => {
    const id = await project("a");
    const m = await remember(id, { reason: "Relational data", relatedFiles: ["src/db.ts"] });
    expect(m).toMatchObject({
      projectId: id,
      category: "decision",
      title: "Use PostgreSQL",
      reason: "Relational data",
      status: "active",
      pinned: false,
      verified: true,
      sourceAgent: null,
      sourceSession: null,
      relatedFiles: ["src/db.ts"],
      snippet: null,
    });
    expect(m.createdAt).toBe(m.updatedAt);

    expect((await t.call(`${base(id)}/${m.id}`)).json()).toMatchObject({ id: m.id, title: "Use PostgreSQL" });
  });

  it("trims text, turns a blank reason into null, and normalises related files", async () => {
    const id = await project("a");
    const m = await remember(id, {
      title: "  Padded title  ",
      content: "  body  ",
      reason: "   ",
      relatedFiles: ["src\\auth\\jwt.ts", "./src/auth/jwt.ts", "src/auth/jwt.ts", "docs/readme.md/"],
    });
    expect(m).toMatchObject({ title: "Padded title", content: "body", reason: null });
    expect(m.relatedFiles).toEqual(["docs/readme.md", "src/auth/jwt.ts"]);
  });

  it.each([
    ["an empty title", { title: "   " }],
    ["a title over 200 characters", { title: "x".repeat(201) }],
    ["empty content", { content: "" }],
    ["content over 10,000 characters", { content: "x".repeat(10_001) }],
    ["an unknown category", { category: "gossip" }],
    ["more than 20 related files", { relatedFiles: Array.from({ length: 21 }, (_, i) => `f${i}.ts`) }],
    ["a parent-directory path", { relatedFiles: ["../secrets.txt"] }],
    ["a nested parent-directory path", { relatedFiles: ["src/../../etc/passwd"] }],
    ["an absolute POSIX path", { relatedFiles: ["/etc/passwd"] }],
    ["an absolute Windows path", { relatedFiles: ["C:\\Windows\\system32"] }],
    ["a home-relative path", { relatedFiles: ["~/.ssh/id_rsa"] }],
  ])("rejects %s with a 400 and a readable message", async (_label, bad) => {
    const id = await project("a");
    const res = await t.call({ method: "POST", url: base(id), payload: { category: "decision", title: "T", content: "C", ...bad } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("validation_error");
    expect(res.json().error.message.length).toBeGreaterThan(5);
    expect(await search(id, "")).toEqual([]);
  });

  it("answers 404 for unknown projects and memories", async () => {
    const id = await project("a");
    expect((await t.call(base("nope"))).statusCode).toBe(404);
    expect((await t.call({ method: "POST", url: base("nope"), payload: { category: "decision", title: "T", content: "C" } })).statusCode).toBe(404);
    expect((await t.call(`${base(id)}/missing`)).statusCode).toBe(404);
    expect((await t.call({ method: "PATCH", url: `${base(id)}/missing`, payload: { pinned: true } })).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: `${base(id)}/missing` })).statusCode).toBe(404);
  });
});

describe("listing and filtering", () => {
  it("lists pinned first, then most recently updated", async () => {
    const id = await project("a");
    const first = await remember(id, { title: "First" });
    await new Promise((r) => setTimeout(r, 5));
    const second = await remember(id, { title: "Second" });
    await new Promise((r) => setTimeout(r, 5));
    const third = await remember(id, { title: "Third", pinned: true });
    expect((await search(id, "")).map((m) => m.id)).toEqual([third.id, second.id, first.id]);
  });

  it("filters by category, status and pinned, and honours limit", async () => {
    const id = await project("a");
    await remember(id, { category: "architecture", title: "Layers" });
    const conv = await remember(id, { category: "convention", title: "Errors" });
    await remember(id, { category: "convention", title: "Naming", pinned: true });
    await t.call({ method: "PATCH", url: `${base(id)}/${conv.id}`, payload: { status: "archived" } });

    expect((await search(id, "", "&category=convention")).map((m) => m.title).sort()).toEqual(["Errors", "Naming"]);
    expect((await search(id, "", "&status=archived")).map((m) => m.title)).toEqual(["Errors"]);
    expect((await search(id, "", "&status=active&category=convention")).map((m) => m.title)).toEqual(["Naming"]);
    expect((await search(id, "", "&pinned=true")).map((m) => m.title)).toEqual(["Naming"]);
    expect(await search(id, "", "&limit=1")).toHaveLength(1);
  });

  it("rejects invalid filter values instead of ignoring them", async () => {
    const id = await project("a");
    for (const qs of ["category=nope", "status=deleted", "pinned=maybe", "limit=0", "limit=99999"]) {
      expect((await t.call(`${base(id)}?${qs}`)).statusCode, qs).toBe(400);
    }
  });
});

describe("full-text search", () => {
  it("finds by stem and by prefix, in title, content and reason", async () => {
    const id = await project("a");
    await remember(id, { title: "Authentication architecture", content: "Sessions are JWT based.", reason: "Legacy compatibility" });
    await remember(id, { title: "Database choice", content: "PostgreSQL gives us transactions." });

    expect((await search(id, "authenticating")).map((m) => m.title)).toEqual(["Authentication architecture"]); // stem
    expect((await search(id, "auth")).map((m) => m.title)).toEqual(["Authentication architecture"]); // prefix of last word
    expect((await search(id, "jwt")).map((m) => m.title)).toEqual(["Authentication architecture"]); // content
    expect((await search(id, "legacy")).map((m) => m.title)).toEqual(["Authentication architecture"]); // reason
    expect((await search(id, "transaction")).map((m) => m.title)).toEqual(["Database choice"]); // stem of "transactions"
  });

  it("requires every word to match, in any order, case-insensitively", async () => {
    const id = await project("a");
    await remember(id, { title: "Payments", content: "Idempotency keys are required for Stripe." });
    expect(await search(id, "STRIPE idempotency")).toHaveLength(1);
    expect(await search(id, "stripe refunds")).toEqual([]);
  });

  it("ranks a title match above a body-only match", async () => {
    const id = await project("a");
    await remember(id, { title: "Release notes", content: "Mentions caching once, in passing." });
    const titled = await remember(id, { title: "Caching strategy", content: "Redis in front of the API." });
    expect((await search(id, "caching"))[0]?.id).toBe(titled.id);
  });

  it("returns a snippet with match markers and leaves HTML untouched (the client escapes it)", async () => {
    const id = await project("a");
    await remember(id, { title: "Tokens", content: "Refresh tokens rotate on use. <script>alert(1)</script>" });
    const [hit] = await search(id, "rotate");
    expect(hit?.snippet).toContain("\u0002rotate\u0003");
    expect(hit?.snippet).not.toContain("&lt;");
    // plain list responses carry no snippet
    expect((await search(id, ""))[0]?.snippet).toBeNull();
  });

  it("combines search with category and status filters", async () => {
    const id = await project("a");
    await remember(id, { category: "decision", title: "Caching decision", content: "Use Redis." });
    const lesson = await remember(id, { category: "debugging_lesson", title: "Caching bug", content: "Stale keys." });
    expect(await search(id, "caching")).toHaveLength(2);
    expect((await search(id, "caching", "&category=debugging_lesson")).map((m) => m.id)).toEqual([lesson.id]);
    await t.call({ method: "PATCH", url: `${base(id)}/${lesson.id}`, payload: { status: "archived" } });
    expect(await search(id, "caching", "&status=active")).toHaveLength(1);
  });

  it.each(['"', '""', "AND", "OR", "NOT", "NEAR(", "-x", "col:val", "title:x", "(", ")", "*", "a*b", "'; drop table memories;--", "\\", "   ", "!!!", "日本語", "ünïcode"])(
    "never errors on awkward input %j",
    async (q) => {
      const id = await project("a");
      await remember(id, { title: "Anything", content: "Some content here." });
      const res = await t.call(`${base(id)}?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(Array.isArray(res.json())).toBe(true);
      // the table is still there
      expect(await search(id, "")).toHaveLength(1);
    },
  );

  it("matches non-ASCII text and strips diacritics", async () => {
    const id = await project("a");
    await remember(id, { title: "Café menu", content: "Résumé of the naïve approach." });
    expect(await search(id, "cafe")).toHaveLength(1);
    expect(await search(id, "resume")).toHaveLength(1);
  });
});

describe("editing", () => {
  it("updates fields, replaces related files, and re-indexes the text for search", async () => {
    const id = await project("a");
    const m = await remember(id, { title: "Queue choice", content: "Use zebracorn broker.", relatedFiles: ["a.ts", "b.ts"] });
    expect(await search(id, "zebracorn")).toHaveLength(1);

    const res = await t.call({
      method: "PATCH",
      url: `${base(id)}/${m.id}`,
      payload: { content: "Use narwhalmq instead.", reason: "Zebracorn was abandoned", category: "decision", relatedFiles: ["c.ts"] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ content: "Use narwhalmq instead.", relatedFiles: ["c.ts"] });

    expect(await search(id, "narwhalmq")).toHaveLength(1);
    expect(ftsHits("narwhalmq")).toBe(1);
    // "zebracorn" still appears in the new reason, but the old *content* entry is gone: one hit, not two
    expect(ftsHits("zebracorn")).toBe(1);
  });

  it("supports clearing the reason and the related files", async () => {
    const id = await project("a");
    const m = await remember(id, { reason: "because", relatedFiles: ["x.ts"] });
    const res = await t.call({ method: "PATCH", url: `${base(id)}/${m.id}`, payload: { reason: "", relatedFiles: [] } });
    expect(res.json()).toMatchObject({ reason: null, relatedFiles: [] });
  });

  it("rejects an empty or invalid patch", async () => {
    const id = await project("a");
    const m = await remember(id);
    for (const payload of [{}, { title: "" }, { status: "deleted" }, { relatedFiles: ["../x"] }]) {
      expect((await t.call({ method: "PATCH", url: `${base(id)}/${m.id}`, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await t.call(`${base(id)}/${m.id}`)).json().title).toBe("Use PostgreSQL");
  });

  it("pinning does not change 'last updated'; editing text does", async () => {
    const id = await project("a");
    const m = await remember(id);
    await new Promise((r) => setTimeout(r, 15));
    const pinned = (await t.call({ method: "PATCH", url: `${base(id)}/${m.id}`, payload: { pinned: true } })).json();
    expect(pinned.pinned).toBe(true);
    expect(pinned.updatedAt).toBe(m.updatedAt);

    const edited = (await t.call({ method: "PATCH", url: `${base(id)}/${m.id}`, payload: { title: "Use Postgres 16" } })).json();
    expect(new Date(edited.updatedAt).getTime()).toBeGreaterThan(new Date(m.updatedAt).getTime());
  });

  it("archives, marks outdated and restores", async () => {
    const id = await project("a");
    const m = await remember(id);
    for (const status of ["outdated", "archived", "active"] as const) {
      const res = await t.call({ method: "PATCH", url: `${base(id)}/${m.id}`, payload: { status } });
      expect(res.json().status).toBe(status);
    }
  });
});

describe("deleting is permanent", () => {
  it("removes the memory, its files and every trace in the search index", async () => {
    const id = await project("a");
    const m = await remember(id, { title: "Wombatquartz", content: "Quokkaflux details.", reason: "Numbatreason", relatedFiles: ["a.ts"] });
    expect(ftsHits("wombatquartz")).toBe(1);

    expect((await t.call({ method: "DELETE", url: `${base(id)}/${m.id}` })).statusCode).toBe(204);

    expect(await search(id, "wombatquartz")).toEqual([]);
    expect((await t.call(`${base(id)}/${m.id}`)).statusCode).toBe(404);
    for (const word of ["wombatquartz", "quokkaflux", "numbatreason"]) expect(ftsHits(word), word).toBe(0);
    expect(t.database.db.select().from(memories).all()).toEqual([]);
    expect(t.database.db.select().from(memoryFiles).all()).toEqual([]);
    t.database.db.run(sql`insert into memories_fts(memories_fts) values ('integrity-check')`); // throws if the index is corrupt
  });

  it("removing a project removes its memories from storage and search", async () => {
    const id = await project("a");
    await remember(id, { title: "Platypusword", content: "Echidnaword" });
    expect(ftsHits("platypusword")).toBe(1);

    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}` })).statusCode).toBe(204);
    expect(t.database.db.select().from(memories).all()).toEqual([]);
    expect(t.database.db.select().from(memoryFiles).all()).toEqual([]);
    expect(ftsHits("platypusword")).toBe(0);
    expect(ftsHits("echidnaword")).toBe(0);
  });
});

describe("project isolation", () => {
  it("never shows one project's memories to another, by list, search, id or write", async () => {
    const a = await project("a");
    const b = await project("b");
    const secretA = await remember(a, { title: "Kangaroo protocol", content: "Only for project A." });
    await remember(b, { title: "Wallaby protocol", content: "Only for project B." });

    expect((await search(b, "")).map((m) => m.title)).toEqual(["Wallaby protocol"]);
    expect(await search(b, "kangaroo")).toEqual([]);
    expect((await search(a, "protocol")).map((m) => m.title)).toEqual(["Kangaroo protocol"]);

    expect((await t.call(`${base(b)}/${secretA.id}`)).statusCode).toBe(404);
    expect((await t.call({ method: "PATCH", url: `${base(b)}/${secretA.id}`, payload: { title: "hijacked" } })).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: `${base(b)}/${secretA.id}` })).statusCode).toBe(404);
    expect((await t.call(`${base(a)}/${secretA.id}`)).json().title).toBe("Kangaroo protocol");

    const similar = await t.call({ method: "POST", url: `${base(b)}/similar`, payload: { title: "Kangaroo protocol" } });
    expect(similar.json().matches).toEqual([]);
    expect(MemorySummarySchema.parse((await t.call(`${base(b)}/summary`)).json()).total).toBe(1);
  });
});

describe("related files that no longer exist", () => {
  it("flags related files missing from the project's index", async () => {
    const id = await project("indexed", { "src/a.ts": "export {};\n" });
    await waitForIndexDone(t, id);
    const m = await remember(id, { relatedFiles: ["src/a.ts", "src/gone.ts"] });
    expect(m.relatedFiles).toEqual(["src/a.ts", "src/gone.ts"]);
    expect(m.missingFiles).toEqual(["src/gone.ts"]);
    expect((await search(id, "postgresql"))[0]?.missingFiles).toEqual(["src/gone.ts"]);
  });
});

describe("summary", () => {
  it("counts by status and category, always listing all six categories", async () => {
    const id = await project("a");
    expect(MemorySummarySchema.parse((await t.call(`${base(id)}/summary`)).json())).toEqual({
      total: 0,
      pinned: 0,
      unreviewed: 0,
      neverGiven: 0,
      byStatus: { active: 0, outdated: 0, archived: 0 },
      byCategory: { architecture: 0, decision: 0, convention: 0, debugging_lesson: 0, known_issue: 0, restriction: 0 },
    });

    await remember(id, { category: "decision", title: "One", pinned: true });
    await remember(id, { category: "decision", title: "Two" });
    const old = await remember(id, { category: "restriction", title: "Three" });
    const archived = await remember(id, { category: "restriction", title: "Four" });
    await t.call({ method: "PATCH", url: `${base(id)}/${old.id}`, payload: { status: "outdated" } });
    await t.call({ method: "PATCH", url: `${base(id)}/${archived.id}`, payload: { status: "archived" } });

    const s = MemorySummarySchema.parse((await t.call(`${base(id)}/summary`)).json());
    // the two active, reviewed notes have never been handed to an agent
    expect(s).toMatchObject({ total: 4, pinned: 1, neverGiven: 2, byStatus: { active: 2, outdated: 1, archived: 1 } });
    expect(s.byCategory.decision).toBe(2);
    expect(s.byCategory.restriction).toBe(1); // the archived one is not counted
  });
});

describe("duplicate hints", () => {
  it("reports an exact title match ignoring case and spacing", async () => {
    const id = await project("a");
    const existing = await remember(id, { title: "Database   Choice" });
    const res = await t.call({ method: "POST", url: `${base(id)}/similar`, payload: { title: "  database choice " } });
    const body = SimilarMemoriesSchema.parse(res.json());
    expect(body.matches).toHaveLength(1);
    expect(body.matches[0]).toMatchObject({ exact: true, memory: { id: existing.id } });
  });

  it("reports related memories when every word of a multi-word title appears", async () => {
    const id = await project("a");
    const related = await remember(id, { title: "Authentication architecture", content: "JWT sessions." });
    await remember(id, { title: "Logging format", content: "JSON lines." });
    const res = await t.call({ method: "POST", url: `${base(id)}/similar`, payload: { title: "JWT authentication" } });
    expect(res.json().matches.map((m: { memory: Memory; exact: boolean }) => [m.memory.id, m.exact])).toEqual([[related.id, false]]);
  });

  it("stays quiet for one-word titles that aren't exact, for unrelated titles, and for the memory being edited", async () => {
    const id = await project("a");
    const m = await remember(id, { title: "Caching", content: "Use Redis for caching." });
    const ask = async (payload: object) => (await t.call({ method: "POST", url: `${base(id)}/similar`, payload })).json().matches;

    expect(await ask({ title: "Cache" })).toEqual([]);
    expect(await ask({ title: "Completely different words" })).toEqual([]);
    expect(await ask({ title: "" })).toEqual([]);
    expect(await ask({ title: "Caching", excludeId: m.id })).toEqual([]);
    expect((await ask({ title: "Caching" })).map((x: { exact: boolean }) => x.exact)).toEqual([true]);
  });
});

describe("memory sources", () => {
  it("records who wrote a memory; agent-written memories start unverified", async () => {
    const { MemoryService } = await import("../src/modules/memory/service");
    const id = await project("a");
    const service = new MemoryService(t.database.db);

    const byAgent = service.create(id, { category: "debugging_lesson", title: "Header bug", content: "Normalise headers." }, { agent: "claude-code", session: "s-1" });
    expect(byAgent).toMatchObject({ sourceAgent: "claude-code", sourceSession: "s-1", verified: false });

    const trusted = service.create(id, { category: "decision", title: "Reviewed", content: "x" }, { agent: "claude-code", verified: true });
    expect(trusted.verified).toBe(true);

    service.update(id, byAgent.id, { verified: true });
    expect(service.get(id, byAgent.id).verified).toBe(true);
  });

  it("does not report missing files for a project that has never been indexed", async () => {
    const { MemoryService } = await import("../src/modules/memory/service");
    const { openDatabase, projects } = await import("@buddy/database");
    const db = openDatabase(":memory:");
    try {
      db.db.insert(projects).values({ id: "p", name: "p", rootPath: "/p", createdAt: 1, updatedAt: 1 }).run();
      const service = new MemoryService(db.db);
      const m = service.create("p", { category: "decision", title: "T", content: "C", relatedFiles: ["src/anything.ts"] });
      expect(m.relatedFiles).toEqual(["src/anything.ts"]);
      expect(m.missingFiles).toEqual([]);
    } finally {
      db.close();
    }
  });
});
