import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, projects } from "@buddy/database";
import { ContextPackSchema, type ContextPack } from "@buddy/shared";
import { ContextService } from "../src/modules/context/builder";
import { MemoryService } from "../src/modules/memory/service";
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
  const id = res.json().id as string;
  await waitForIndexDone(t, id);
  return id;
}

async function remember(projectId: string, body: Record<string, unknown>): Promise<{ id: string; title: string }> {
  const { status, ...rest } = body;
  const res = await t.call({ method: "POST", url: `/api/projects/${projectId}/memories`, payload: { category: "decision", content: "Body text.", ...rest } });
  expect(res.statusCode, res.body).toBe(201);
  const memory = res.json();
  if (status) await t.call({ method: "PATCH", url: `/api/projects/${projectId}/memories/${memory.id}`, payload: { status } });
  return memory;
}

async function pack(projectId: string, request: Record<string, unknown>): Promise<ContextPack> {
  const res = await t.call({ method: "POST", url: `/api/projects/${projectId}/context`, payload: request });
  expect(res.statusCode, res.body).toBe(200);
  return ContextPackSchema.parse(res.json());
}

const titles = (p: ContextPack) => p.items.map((i) => i.title);

const CODE = {
  "src/auth/jwt.ts": "export const sign = () => 1;\n",
  "src/auth/session.ts": "export const session = () => 1;\n",
  "src/payments/refund.ts": "export const refund = () => 1;\n",
  "tests/jwt.test.ts": "it('x', () => {});\n",
  "README.md": "# app\n",
};

describe("selecting memories for a task", () => {
  it("puts relevant restrictions first, then matches, and explains each choice", async () => {
    const id = await project("p", CODE);
    await remember(id, { category: "restriction", title: "Don't replace the JWT authentication", content: "Other services parse the token format." });
    await remember(id, { category: "decision", title: "Authentication uses short-lived tokens", content: "Refresh tokens rotate on use." });
    await remember(id, { category: "decision", title: "Use PostgreSQL", content: "Relational constraints." });
    await remember(id, { category: "convention", title: "Error responses share one shape", content: "Code and message." });

    const p = await pack(id, { task: "Refactor the user authentication system" });
    expect(titles(p)).toEqual(["Don't replace the JWT authentication", "Authentication uses short-lived tokens"]);

    const [restriction, decision] = p.items;
    expect(restriction!.why).toContain("Restriction relevant to this task");
    expect(restriction!.why.some((w) => /^Matches: .*authentication/.test(w))).toBe(true);
    expect(decision!.why.some((w) => /^Matches: .*authentication/.test(w))).toBe(true);
    expect(p.items.every((i) => i.why.length > 0)).toBe(true);
    expect(p.omitted).toBe(0);
    expect(p.indexed).toBe(true);
  });

  it("never includes archived or unreviewed memories, and counts the unreviewed ones", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Authentication architecture", content: "JWT sessions." });
    await remember(id, { title: "Authentication old plan", content: "Dropped.", status: "archived" });
    new MemoryService(t.database.db).create(id, { category: "decision", title: "Authentication rewrite idea", content: "Agent suggestion." }, { agent: "claude-code" });

    const p = await pack(id, { task: "Change authentication" });
    expect(titles(p)).toEqual(["Authentication architecture"]);
    expect(p.unreviewedHidden).toBe(1);
    expect(JSON.stringify(p)).not.toMatch(/old plan|rewrite idea|Agent suggestion/);
  });

  it("includes outdated memories but says so", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Authentication via cookies", content: "Legacy.", status: "outdated" });
    const p = await pack(id, { task: "authentication" });
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ status: "outdated" });
    expect(p.items[0]!.why.join(" ")).toMatch(/outdated/i);
  });

  it("puts memories linked to the files being edited ahead of text matches", async () => {
    const id = await project("p", CODE);
    await remember(id, { category: "debugging_lesson", title: "Cookie expiry bug", content: "Expiry was set in seconds.", relatedFiles: ["src/auth/session.ts"] });
    await remember(id, { title: "Authentication architecture", content: "JWT sessions for authentication." });

    const p = await pack(id, { task: "improve authentication", files: ["src/auth/session.ts"] });
    expect(titles(p)).toEqual(["Cookie expiry bug", "Authentication architecture"]);
    expect(p.items[0]!.why).toContain("Linked to src/auth/session.ts");
  });

  it("works from files alone, with no task text", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Refund rounding", content: "Round half up.", relatedFiles: ["src/payments/refund.ts"] });
    const p = await pack(id, { files: ["src/payments/refund.ts"] });
    expect(titles(p)).toEqual(["Refund rounding"]);
  });

  it("includes pinned notes, but only a few", async () => {
    const id = await project("p", CODE);
    for (let i = 0; i < 9; i++) await remember(id, { title: `Pinned note ${i}`, content: "Always true.", pinned: true });
    const p = await pack(id, { task: "something unrelated to any note" });
    expect(p.items.length).toBeLessThanOrEqual(6);
    expect(p.items.every((i) => i.pinned && i.why.includes("Pinned by the developer"))).toBe(true);
  });

  it("ignores filler words: 'add a new feature' matches nothing by itself", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Feature flags live in config", content: "Add a new flag in config.yml." });
    const p = await pack(id, { task: "Please add a new feature to the app" });
    expect(p.items).toEqual([]);
  });

  it("matches stems and short prefixes ('auth' finds 'authentication')", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Authentication architecture", content: "JWT." });
    expect(titles(await pack(id, { task: "fix auth" }))).toEqual(["Authentication architecture"]);
    expect(titles(await pack(id, { task: "authenticating users" }))).toEqual(["Authentication architecture"]);
  });

  it("is deterministic", async () => {
    const id = await project("p", CODE);
    for (const n of ["Alpha auth", "Beta auth", "Gamma auth"]) await remember(id, { title: n, content: "auth things" });
    const a = await pack(id, { task: "auth work" });
    const b = await pack(id, { task: "auth work" });
    expect({ ...a, generatedAt: "" }).toEqual({ ...b, generatedAt: "" });
  });
});

describe("restrictions", () => {
  it("includes all restrictions when there are only a few", async () => {
    const id = await project("p", CODE);
    await remember(id, { category: "restriction", title: "Never edit generated code", content: "It is overwritten." });
    await remember(id, { category: "restriction", title: "Ask before changing the schema", content: "Finance reads it." });
    const p = await pack(id, { task: "write documentation" });
    expect(titles(p).sort()).toEqual(["Ask before changing the schema", "Never edit generated code"]);
    expect(p.otherRestrictions).toBe(0);
  });

  it("with many restrictions, includes the relevant and pinned ones and counts the rest", async () => {
    const id = await project("p", CODE);
    await remember(id, { category: "restriction", title: "Don't replace JWT authentication", content: "Format is shared." });
    await remember(id, { category: "restriction", title: "Keep the billing schema stable", content: "Finance reads it.", pinned: true });
    await remember(id, { category: "restriction", title: "No new logging libraries", content: "Use the shared logger." });
    await remember(id, { category: "restriction", title: "Never edit generated clients", content: "Overwritten." });
    await remember(id, { category: "restriction", title: "Keep the CLI flags", content: "Scripts depend on them." });

    const p = await pack(id, { task: "refactor authentication" });
    expect(titles(p)).toEqual(["Don't replace JWT authentication", "Keep the billing schema stable"]);
    expect(p.otherRestrictions).toBe(3);
  });
});

describe("size limits", () => {
  it("stops at maxItems and reports what was left out", async () => {
    const id = await project("p", CODE);
    for (let i = 0; i < 8; i++) await remember(id, { title: `Caching rule ${i}`, content: "caching details" });
    const p = await pack(id, { task: "caching", maxItems: 3 });
    expect(p.items).toHaveLength(3);
    expect(p.omitted).toBeGreaterThan(0);
  });

  it("stops at the character budget and keeps the most important items", async () => {
    const id = await project("p", CODE);
    await remember(id, { category: "restriction", title: "Caching restriction", content: "x".repeat(600) });
    for (let i = 0; i < 5; i++) await remember(id, { title: `Caching note ${i}`, content: "y".repeat(600) });
    const p = await pack(id, { task: "caching", maxChars: 1500 });
    expect(p.items[0]!.title).toBe("Caching restriction");
    expect(p.approxChars).toBeLessThanOrEqual(1500);
    expect(p.omitted).toBeGreaterThan(0);
  });

  it("shortens long content and says so", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Caching essay", content: `${"Sentence about caching. ".repeat(100)}`, category: "convention" });
    await remember(id, { title: "Caching rule", content: "z".repeat(3000), category: "restriction" });
    const p = await pack(id, { task: "caching" });
    const essay = p.items.find((i) => i.title === "Caching essay")!;
    const rule = p.items.find((i) => i.title === "Caching rule")!;
    expect(essay.contentTruncated).toBe(true);
    expect(essay.content.endsWith("…")).toBe(true);
    expect(essay.content.length).toBeLessThanOrEqual(701);
    expect(rule.content.length).toBeLessThanOrEqual(1201); // restrictions get more room
    expect((await pack(id, { task: "caching", maxItems: 1 })).items[0]!.contentTruncated).toBe(true);
  });

  it("returns a small pack for a realistic project", async () => {
    const id = await project("p", CODE);
    for (let i = 0; i < 60; i++) await remember(id, { category: i % 3 === 0 ? "restriction" : "decision", title: `Auth rule ${i}`, content: "authentication ".repeat(80) });
    const p = await pack(id, { task: "authentication" });
    expect(p.items.length).toBeLessThanOrEqual(12);
    expect(p.approxChars).toBeLessThanOrEqual(6000);
  });
});

describe("related files from the index", () => {
  it("suggests files named by the task, files the memories mention, and tests for the files being edited", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Token signing", content: "Sign with HS256.", relatedFiles: ["src/auth/jwt.ts", "src/gone.ts"] });

    const p = await pack(id, { task: "change token signing in auth", files: ["src/auth/jwt.ts"] });
    const paths = p.relatedFiles.map((f) => f.path);
    expect(paths).toContain("tests/jwt.test.ts");
    expect(p.relatedFiles.find((f) => f.path === "tests/jwt.test.ts")).toMatchObject({ isTest: true });
    expect(paths).toContain("src/auth/session.ts"); // path contains "auth"
    expect(paths).not.toContain("src/auth/jwt.ts"); // the agent already knows this one
    expect(paths).not.toContain("src/gone.ts"); // not in the index
    expect(p.relatedFiles.length).toBeLessThanOrEqual(8);
    expect(p.relatedFiles.every((f) => f.why.length > 0)).toBe(true);
  });

  it("flags memories whose files have disappeared", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Session layout", content: "Sessions.", relatedFiles: ["src/auth/removed.ts"] });
    const p = await pack(id, { task: "sessions" });
    expect(p.items[0]!.missingFiles).toEqual(["src/auth/removed.ts"]);
    expect(p.items[0]!.why.join(" ")).toMatch(/no longer in the project/);
  });

  it("reports that a never-indexed project is unindexed, and doesn't pretend to know files", () => {
    const db = openDatabase(":memory:");
    try {
      db.db.insert(projects).values({ id: "p", name: "p", rootPath: "/p", createdAt: 1, updatedAt: 1 }).run();
      const memory = new MemoryService(db.db);
      memory.create("p", { category: "decision", title: "Auth design", content: "JWT.", relatedFiles: ["src/x.ts"] });
      const result = new ContextService(db.db, memory).build("p", { task: "auth" });
      expect(result).toMatchObject({ indexed: false, relatedFiles: [] });
      expect(result.items[0]!.missingFiles).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("requests and isolation", () => {
  it("rejects empty or oversized requests with a readable message", async () => {
    const id = await project("p", CODE);
    for (const [label, body] of [
      ["nothing", {}],
      ["blank task", { task: "   " }],
      ["huge task", { task: "x".repeat(2001) }],
      ["bad path", { task: "t", files: ["../secret"] }],
      ["absolute path", { files: ["/etc/passwd"] }],
      ["too many files", { files: Array.from({ length: 21 }, (_, i) => `f${i}.ts`) }],
      ["maxItems 0", { task: "t", maxItems: 0 }],
      ["maxItems 31", { task: "t", maxItems: 31 }],
      ["maxChars 10", { task: "t", maxChars: 10 }],
    ] as [string, object][]) {
      const res = await t.call({ method: "POST", url: `/api/projects/${id}/context`, payload: body });
      expect(res.statusCode, label).toBe(400);
      expect(res.json().error.message.length, label).toBeGreaterThan(5);
    }
  });

  it("never mixes in another project's memories", async () => {
    const a = await project("a", CODE);
    const b = await project("b", CODE);
    await remember(a, { category: "restriction", title: "Walrus authentication rule", content: "Only for A." });
    expect((await pack(b, { task: "walrus authentication" })).items).toEqual([]);
    expect(titles(await pack(a, { task: "walrus authentication" }))).toEqual(["Walrus authentication rule"]);
  });

  it("answers 404 for an unknown project", async () => {
    expect((await t.call({ method: "POST", url: "/api/projects/nope/context", payload: { task: "x" } })).statusCode).toBe(404);
  });

  it("handles awkward task text without errors", async () => {
    const id = await project("p", CODE);
    await remember(id, { title: "Anything", content: "text" });
    for (const task of ['AND OR NOT "', "NEAR(", "-x col:y (", "'; drop table memories;--", "日本語のタスク", "***", "\u0000"]) {
      const res = await t.call({ method: "POST", url: `/api/projects/${id}/context`, payload: { task } });
      expect(res.statusCode, task).toBe(200);
    }
  });
});
