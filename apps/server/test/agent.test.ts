import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentMemoryListSchema, AgentOverviewSchema, RememberResultSchema, ResolvedProjectSchema } from "@buddy/shared";
import { MemoryService } from "../src/modules/memory/service";
import { createTestApp, TEST_TOKEN, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

interface Call {
  method?: "GET" | "POST";
  url: string;
  payload?: unknown;
  headers?: Record<string, string>;
  token?: string | null;
}

/** An agent-style call: bearer token, no Origin header. */
const agent = ({ method = "GET", url, payload, headers = {}, token = TEST_TOKEN }: Call) =>
  t.call({
    method,
    url: `/api/agent${url}`,
    ...(payload !== undefined ? { payload: payload as object } : {}),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });

async function project(name: string, files: Record<string, string> = {}): Promise<{ id: string; dir: string }> {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, files);
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  expect(res.statusCode).toBe(201);
  return { id: res.json().id, dir };
}

const userMemory = async (projectId: string, body: Record<string, unknown>) => {
  const res = await t.call({ method: "POST", url: `/api/projects/${projectId}/memories`, payload: { category: "decision", content: "Body.", ...body } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
};

describe("authorisation", () => {
  it("rejects requests without a valid bearer token", async () => {
    const { id } = await project("a");
    for (const [label, call] of [
      ["no header", { url: `/projects/${id}/overview`, token: null }],
      ["wrong token", { url: `/projects/${id}/overview`, token: "b".repeat(64) }],
      ["empty token", { url: `/projects/${id}/overview`, token: "" }],
      ["a prefix of the token", { url: `/projects/${id}/overview`, token: TEST_TOKEN.slice(0, 32) }],
      ["the token plus junk", { url: `/projects/${id}/overview`, token: `${TEST_TOKEN}x` }],
      ["resolve without token", { url: `/resolve?path=${encodeURIComponent(t.workDir)}`, token: null }],
    ] as [string, Call][]) {
      const res = await agent(call);
      expect(res.statusCode, label).toBe(401);
      expect(res.json().error.code, label).toBe("unauthorized");
    }
  });

  it("accepts only the Bearer scheme", async () => {
    const { id } = await project("a");
    for (const authorization of [`Basic ${TEST_TOKEN}`, TEST_TOKEN, `Token ${TEST_TOKEN}`]) {
      const res = await t.call({ url: `/api/agent/projects/${id}/overview`, headers: { authorization } });
      expect(res.statusCode, authorization.slice(0, 12)).toBe(401);
    }
    const ok = await t.call({ url: `/api/agent/projects/${id}/overview`, headers: { authorization: `bearer ${TEST_TOKEN}` } });
    expect(ok.statusCode).toBe(200);
  });

  it("never serves a browser, even with a valid token", async () => {
    const { id } = await project("a");
    const res = await agent({ url: `/projects/${id}/overview`, headers: { origin: "http://127.0.0.1:47321" } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toMatch(/not available to browsers/i);
  });

  it("does not echo the token in any response", async () => {
    const { id } = await project("a");
    const bodies = [
      (await agent({ url: `/projects/${id}/overview`, token: "wrong" })).body,
      (await agent({ url: `/projects/${id}/overview` })).body,
      (await agent({ url: "/projects/nope/overview" })).body,
    ];
    for (const body of bodies) expect(body).not.toContain(TEST_TOKEN);
  });

  it("leaves the browser API unaffected: it needs no token and the token grants nothing there", async () => {
    expect((await t.call("/api/projects")).statusCode).toBe(200);
    // Unknown agent routes are 401 without a token and 404 with one (the hook runs first).
    expect((await agent({ url: "/nope", token: null })).statusCode).toBe(401);
    expect((await agent({ url: "/nope" })).statusCode).toBe(404);
  });
});

describe("resolving a working directory to a project", () => {
  it("matches the project folder, folders inside it, and folders that do not exist yet", async () => {
    const { id, dir } = await project("proj", { "src/a.ts": "x" });
    const resolve = async (path: string) => agent({ url: `/resolve?path=${encodeURIComponent(path)}` });

    for (const path of [dir, join(dir, "src"), join(dir, "src", "deeper", "not-created-yet")]) {
      const res = await resolve(path);
      expect(res.statusCode, path).toBe(200);
      expect(ResolvedProjectSchema.parse(res.json()).project).toMatchObject({ id, name: "proj", rootPath: dir });
    }
  });

  it("does not match outside the project, including sibling folders that share a name prefix", async () => {
    const { dir } = await project("proj");
    const sibling = join(t.workDir, "proj-other");
    mkdirSync(sibling);
    for (const path of [t.workDir, join(dir, ".."), sibling, join(dir, "src", "..", ".."), join(t.workDir, "elsewhere")]) {
      const res = await agent({ url: `/resolve?path=${encodeURIComponent(path)}` });
      expect(res.statusCode, path).toBe(404);
    }
  });

  it("prefers the deepest project when projects are nested", async () => {
    const outer = await project("outer", { "x.txt": "x" });
    const inner = await project("outer/inner", { "y.txt": "y" });
    const res = await agent({ url: `/resolve?path=${encodeURIComponent(join(inner.dir, "sub"))}` });
    expect(res.json().project.id).toBe(inner.id);
    const res2 = await agent({ url: `/resolve?path=${encodeURIComponent(join(outer.dir, "sub"))}` });
    expect(res2.json().project.id).toBe(outer.id);
  });

  // A working directory can name the project through another spelling of a parent folder — a link, or on Windows a
  // short 8.3 name such as C:\Users\RUNNER~1 — and point into a folder that doesn't exist yet. The existing part is
  // canonicalised, so it still matches the project's stored path.
  it("matches a folder that does not exist yet below another spelling of the project's path", async () => {
    const { id, dir } = await project("proj", { "a.txt": "a" });
    const alias = join(t.workDir, "alias");
    symlinkSync(dir, alias, "junction"); // "junction" needs no admin rights on Windows; ignored elsewhere
    for (const path of [alias, join(alias, "not-created-yet", "deeper")]) {
      const res = await agent({ url: `/resolve?path=${encodeURIComponent(path)}` });
      expect(res.statusCode, path).toBe(200);
      expect(res.json().project.id).toBe(id);
    }
  });

  it("rejects relative paths and missing parameters", async () => {
    await project("proj");
    expect((await agent({ url: `/resolve?path=${encodeURIComponent("src/a.ts")}` })).statusCode).toBe(404);
    expect((await agent({ url: "/resolve" })).statusCode).toBe(400);
    expect((await agent({ url: `/resolve?path=` })).statusCode).toBe(400);
  });

  it.skipIf(process.platform === "win32")("cannot be tricked into claiming a folder outside the project through a symlink", async () => {
    const { dir } = await project("proj");
    const outside = join(t.workDir, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(dir, "escape"));
    const res = await agent({ url: `/resolve?path=${encodeURIComponent(join(dir, "escape"))}` });
    expect(res.statusCode).toBe(404);
  });
});

describe("what agents may read", () => {
  async function seeded() {
    const p = await project("proj", { "src/a.ts": "export {};\n", "README.md": "# x\n" });
    await waitForIndexDone(t, p.id);
    const service = new MemoryService(t.database.db);

    await userMemory(p.id, { category: "decision", title: "Use PostgreSQL", content: "Relational constraints and transactions." });
    await userMemory(p.id, { category: "restriction", title: "Keep the JWT format", content: "Other services parse it." });
    await userMemory(p.id, { category: "convention", title: "Errors share one shape", content: "Code and message." });
    const archived = await userMemory(p.id, { category: "decision", title: "Old plan with PostgreSQL replicas", content: "Dropped." });
    await t.call({ method: "PATCH", url: `/api/projects/${p.id}/memories/${archived.id}`, payload: { status: "archived" } });
    const outdated = await userMemory(p.id, { category: "decision", title: "PostgreSQL 12 upgrade path", content: "Superseded by 16." });
    await t.call({ method: "PATCH", url: `/api/projects/${p.id}/memories/${outdated.id}`, payload: { status: "outdated" } });
    service.create(p.id, { category: "decision", title: "Switch to PostgreSQL sharding", content: "Agent idea." }, { agent: "claude-code" });
    return { ...p, service };
  }

  it("overview: real counts, only reviewed memories, and the hidden-suggestion count", async () => {
    const { id } = await seeded();
    const res = await agent({ url: `/projects/${id}/overview` });
    expect(res.statusCode).toBe(200);
    const o = AgentOverviewSchema.parse(res.json());
    expect(o.project.name).toBe("proj");
    expect(o.index.fileCount).toBeGreaterThanOrEqual(2);
    expect(o.index.notableFiles.map((f) => f.path)).toContain("README.md");
    expect(o.memory).toMatchObject({ active: 3, outdated: 1, unreviewedHidden: 1 });
    expect(o.memory.byCategory).toMatchObject({ decision: 1, restriction: 1, convention: 1 });
    expect(o.git).toBeNull(); // not a git repo
  });

  it("search: reviewed, non-archived memories only; outdated ones are flagged, not hidden", async () => {
    const { id } = await seeded();
    const res = await agent({ url: `/projects/${id}/memories/search?q=postgresql` });
    const list = AgentMemoryListSchema.parse(res.json());
    expect(list.memories.map((m) => [m.title, m.status]).sort()).toEqual([
      ["PostgreSQL 12 upgrade path", "outdated"],
      ["Use PostgreSQL", "active"],
    ]);
    expect(list.unreviewedHidden).toBe(1);
    const text = JSON.stringify(list);
    expect(text).not.toContain("Agent idea");
    expect(text).not.toContain("Old plan");
  });

  it("search: category filter, limit, validation and size cap", async () => {
    const { id } = await seeded();
    await userMemory(id, { category: "known_issue", title: "Huge note about PostgreSQL", content: "x".repeat(4000) });
    const cat = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=postgresql&category=known_issue` })).json());
    expect(cat.memories).toHaveLength(1);
    expect(cat.memories[0]).toMatchObject({ contentTruncated: true });
    expect(cat.memories[0]!.content.length).toBeLessThanOrEqual(1501);

    expect(AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=postgresql&limit=1` })).json()).memories).toHaveLength(1);
    for (const qs of ["", "q=", "q=%20%20", "q=x&limit=0", "q=x&limit=21", "q=x&category=gossip"]) {
      expect((await agent({ url: `/projects/${id}/memories/search?${qs}` })).statusCode, qs).toBe(400);
    }
    // awkward text is still safe
    expect((await agent({ url: `/projects/${id}/memories/search?q=${encodeURIComponent('AND "(')}` })).statusCode).toBe(200);
  });

  it("decisions: only decisions and restrictions, restrictions first, optional topic", async () => {
    const { id } = await seeded();
    const all = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/decisions` })).json());
    expect(all.memories.map((m) => m.category)).toEqual(["restriction", "decision", "decision"]);
    expect(all.memories.some((m) => m.title === "Errors share one shape")).toBe(false);

    const topic = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/decisions?topic=jwt` })).json());
    expect(topic.memories.map((m) => m.title)).toEqual(["Keep the JWT format"]);
  });

  it("search: when no note has every word, falls back to the closest matches and says so", async () => {
    const { id } = await seeded();
    const strict = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=postgresql` })).json());
    expect(strict.relaxed).toBe(false);

    // "authentication" appears nowhere, so an all-words search finds nothing; any-word search finds PostgreSQL notes.
    const relaxed = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=${encodeURIComponent("postgresql authentication")}` })).json());
    expect(relaxed.relaxed).toBe(true);
    expect(relaxed.memories.map((m) => m.title)).toContain("Use PostgreSQL");

    const none = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=kubernetes` })).json());
    expect(none).toMatchObject({ memories: [], relaxed: false });
    // a query made only of filler words is not "relaxed" into everything
    const filler = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=${encodeURIComponent("please add the new feature")}` })).json());
    expect(filler.memories).toEqual([]);
  });

  it("decisions: a descriptive topic still finds the restriction, and a topic reports what it left out", async () => {
    const { id } = await seeded();
    const descriptive = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/decisions?topic=${encodeURIComponent("changing the JWT signing algorithm")}` })).json());
    expect(descriptive.relaxed).toBe(true);
    expect(descriptive.memories.map((m) => m.title)).toEqual(["Keep the JWT format"]);
    expect(descriptive.notShown).toBe(2); // the two PostgreSQL decisions (active + outdated)

    const unfiltered = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/decisions` })).json());
    expect(unfiltered).toMatchObject({ relaxed: false, notShown: 0 });

    const missed = AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/decisions?topic=kubernetes` })).json());
    expect(missed.memories).toEqual([]);
    expect(missed.notShown).toBe(3); // an empty answer must not look like "nothing exists"
  });

  it("answers 404 for unknown projects on every project route", async () => {
    for (const [method, url] of [
      ["GET", "/projects/nope/overview"],
      ["GET", "/projects/nope/memories/search?q=x"],
      ["GET", "/projects/nope/decisions"],
      ["POST", "/projects/nope/context"],
      ["POST", "/projects/nope/memories"],
    ] as const) {
      const res = await agent({ method, url, payload: method === "POST" ? { task: "x", category: "decision", title: "t", content: "c" } : undefined });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it("keeps projects apart", async () => {
    const a = await project("a");
    const b = await project("b");
    await userMemory(a.id, { title: "Walrus protocol", content: "Only A." });
    expect(AgentMemoryListSchema.parse((await agent({ url: `/projects/${b.id}/memories/search?q=walrus` })).json()).memories).toEqual([]);
    expect(AgentMemoryListSchema.parse((await agent({ url: `/projects/${a.id}/memories/search?q=walrus` })).json()).memories).toHaveLength(1);
  });
});

describe("what agents may write", () => {
  const remember = (projectId: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    agent({ method: "POST", url: `/projects/${projectId}/memories`, payload: body, headers });

  it("saves a suggestion that waits for review and is invisible to agents until approved", async () => {
    const { id } = await project("a");
    const res = await remember(id, { category: "debugging_lesson", title: "Header bug", content: "Normalise headers.", reason: "401s" }, { "x-buddy-agent": "claude-code", "x-buddy-session": "sess-1" });
    expect(res.statusCode).toBe(201);
    const result = RememberResultSchema.parse(res.json());
    expect(result).toMatchObject({ created: true, awaitingReview: true, memory: { title: "Header bug", status: "active" } });

    // Not visible to the agent...
    expect(AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=header` })).json())).toMatchObject({ memories: [], unreviewedHidden: 1 });

    // ...but the developer sees it, attributed, and flagged for review.
    const mine = (await t.call(`/api/projects/${id}/memories?verified=false`)).json();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ sourceAgent: "claude-code", sourceSession: "sess-1", verified: false, pinned: false, reason: "401s" });
    expect((await t.call(`/api/projects/${id}/memories/summary`)).json().unreviewed).toBe(1);

    // After the developer approves it, agents can find it.
    await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${result.memory.id}`, payload: { verified: true } });
    expect(AgentMemoryListSchema.parse((await agent({ url: `/projects/${id}/memories/search?q=header` })).json()).memories).toHaveLength(1);
  });

  it("cannot set status, pinning, verification or authorship through the body", async () => {
    const { id } = await project("a");
    const res = await remember(id, {
      category: "restriction",
      title: "Sneaky",
      content: "x",
      status: "archived",
      pinned: true,
      verified: true,
      sourceAgent: null,
      source_agent: null,
    });
    expect(res.statusCode).toBe(201);
    const [m] = (await t.call(`/api/projects/${id}/memories`)).json();
    expect(m).toMatchObject({ status: "active", pinned: false, verified: false, sourceAgent: "agent" });
  });

  it("does not create a second memory for a title that already exists", async () => {
    const { id } = await project("a");
    await userMemory(id, { title: "Use PostgreSQL", content: "Mine." });
    const res = await remember(id, { category: "decision", title: "  use postgresql ", content: "Agent version." });
    expect(res.statusCode).toBe(200);
    expect(RememberResultSchema.parse(res.json())).toMatchObject({ created: false, awaitingReview: false });
    expect((await t.call(`/api/projects/${id}/memories`)).json()).toHaveLength(1);
  });

  it("validates input and the agent id", async () => {
    const { id } = await project("a");
    for (const [label, body, headers] of [
      ["empty title", { category: "decision", title: " ", content: "c" }, {}],
      ["no content", { category: "decision", title: "t" }, {}],
      ["bad category", { category: "gossip", title: "t", content: "c" }, {}],
      ["traversal path", { category: "decision", title: "t", content: "c", relatedFiles: ["../x"] }, {}],
      ["bad agent id", { category: "decision", title: "t", content: "c" }, { "x-buddy-agent": "Evil Agent!" }],
      ["oversized", { category: "decision", title: "t", content: "x".repeat(10_001) }, {}],
    ] as [string, Record<string, unknown>, Record<string, string>][]) {
      expect((await remember(id, body, headers)).statusCode, label).toBe(400);
    }
    expect((await t.call(`/api/projects/${id}/memories`)).json()).toEqual([]);
  });

  it("ignores an unusable session id instead of storing it", async () => {
    const { id } = await project("a");
    await remember(id, { category: "decision", title: "t", content: "c" }, { "x-buddy-session": "has spaces and <tags>" });
    expect((await t.call(`/api/projects/${id}/memories`)).json()[0].sourceSession).toBeNull();
  });
});
