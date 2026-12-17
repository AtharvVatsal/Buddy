import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ComponentProfileSchema, FolderListingSchema } from "@buddy/shared";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

const SHOP: Record<string, string> = {
  "api/server.ts": 'import { db } from "../store/db";\nexport function createServer() { return db; }\n',
  "api/routes.ts": 'import { saveOrder } from "../store/orders";\nexport const routes = () => saveOrder();\n',
  "api/server.test.ts": 'import { createServer } from "./server";\ntest("s", () => createServer());\n',
  "web/main.ts": 'import { db } from "../store/db";\nexport const render = () => db;\n',
  "store/db.ts": 'import Database from "better-sqlite3";\nimport { log } from "../lib/log";\nexport const db = new Database(log());\n',
  "store/orders.ts": 'import { db } from "./db";\nexport function saveOrder() { return db; }\n',
  "store/migrate.ts": 'import { db } from "./db";\nexport function migrate() {\n  return db;\n}\n',
  "store/db.test.ts": 'import { db } from "./db";\ntest("db", () => db);\n',
  "tests/orders.test.ts": 'import { saveOrder } from "../store/orders";\ntest("o", () => saveOrder());\n',
  "lib/log.ts": "export function log() { return 1; }\n",
  "README.md": "# Shop\n",
};

let t: TestApp;
let id: string;
let dir: string;
let history: HistoryIngestService | null = null;

async function setUp(extra: Record<string, string> = {}) {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  writeFiles(dir, { ...SHOP, ...extra });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "First version");
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
}

afterEach(async () => {
  await history?.shutdown();
  history = null;
  await t.close();
});

const profile = (path: string) => t.call(`/api/projects/${id}/architecture/profile?path=${encodeURIComponent(path)}`);
const folder = (path: string) => t.call(`/api/projects/${id}/codebase/folder?path=${encodeURIComponent(path)}`);

describe("a component's profile", () => {
  it("profiles a folder from the index, the analysis, History and Memory", async () => {
    await setUp();
    const note = (await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Orders live in SQLite", content: "One file, no server.", relatedFiles: ["store/db.ts"] } })).json();
    await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "convention", title: "Log everything", content: "Through lib/log.", relatedFiles: ["lib/log.ts"] } });
    const res = await profile("store");
    expect(res.statusCode).toBe(200);
    expect(ComponentProfileSchema.parse(res.json())).toEqual({
      path: "store",
      kind: "folder",
      codeFiles: 3,
      lines: 3 + 2 + 4,
      languages: ["TypeScript"],
      keyFiles: [
        { path: "store/db.ts", importedBy: 2 },
        { path: "store/orders.ts", importedBy: 1 },
      ],
      entryPoints: [{ path: "store/migrate.ts", reason: "nothing in the project imports it" }],
      exports: ["db", "saveOrder"],
      packages: [{ name: "better-sqlite3", files: 1 }],
      tests: { inside: 1, linked: 1, paths: ["store/db.test.ts", "tests/orders.test.ts"] },
      recent: { collected: false, commits30d: 0, lastAt: null },
      notes: [{ id: note.id, title: "Orders live in SQLite", category: "decision", status: "active", reviewed: true }],
      more: { keyFiles: 0, entryPoints: 0, exports: 0, packages: 0, tests: 0, notes: 0 },
    });
  });

  it("profiles a single file the same way", async () => {
    await setUp();
    const p = ComponentProfileSchema.parse((await profile("store/orders.ts")).json());
    expect(p).toMatchObject({ path: "store/orders.ts", kind: "file", codeFiles: 1, lines: 2, keyFiles: [{ path: "store/orders.ts", importedBy: 1 }], exports: ["saveOrder"], tests: { inside: 0, linked: 1, paths: ["tests/orders.test.ts"] } });
  });

  it("says History hasn't been collected rather than showing zero, then counts the last 30 days", async () => {
    await setUp();
    expect(ComponentProfileSchema.parse((await profile("store")).json()).recent).toEqual({ collected: false, commits30d: 0, lastAt: null });
    writeFiles(dir, { "store/db.ts": 'import Database from "better-sqlite3";\nexport const db = new Database("shop.db");\n' });
    git(dir, "commit", "-q", "-am", "Open the shop database");
    writeFiles(dir, { "api/routes.ts": "export const routes = () => 1;\n" });
    git(dir, "commit", "-q", "-am", "Simpler routes");
    history = new HistoryIngestService(t.database.db, () => dir);
    history.start(id);
    await history.idle();
    const lastStoreCommit = Number(git(dir, "log", "-1", "--format=%ct", "--", "store").trim()) * 1000;
    expect(ComponentProfileSchema.parse((await profile("store")).json()).recent).toEqual({ collected: true, commits30d: 2, lastAt: new Date(lastStoreCommit).toISOString() });
  });

  it("caps every list and says how many more", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `export const name${String(i).padStart(2, "0")} = ${i};`).join("\n");
    await setUp({ "store/names.ts": `${names}\n`, "lib/use.ts": 'import { name00 } from "../store/names";\nexport const u = name00;\n' });
    const p = ComponentProfileSchema.parse((await profile("store")).json());
    expect(p.exports).toHaveLength(12);
    expect(p.exports.slice(0, 2)).toEqual(["db", "name00"]);
    // db, the twenty names and saveOrder, from the three key files
    expect(p.more.exports).toBe(22 - 12);
  });

  it("refuses a path that isn't in the index", async () => {
    await setUp();
    for (const path of ["nope", "../x", "/etc", "store/"]) {
      const res = await profile(path);
      if (path === "store/") {
        expect(res.statusCode).toBe(200);
        continue;
      }
      expect(res.statusCode, path).toBe(404);
      expect(res.json().error.message, path).toBe(`"${path}" isn't in this project's index.`);
    }
    expect((await t.call(`/api/projects/${id}/architecture/profile`)).statusCode).toBe(400);
  });
});

describe("a folder's files", () => {
  it("lists only the files under the folder, in path order", async () => {
    await setUp({ "my files#1/ü/a.ts": "export const a = 1;\n" });
    const res = await folder("store");
    expect(res.statusCode).toBe(200);
    expect(FolderListingSchema.parse(res.json())).toEqual({
      path: "store",
      total: 4,
      truncated: false,
      files: [
        { path: "store/db.test.ts", language: "TypeScript", lines: 2, size: expect.any(Number), isTest: true },
        { path: "store/db.ts", language: "TypeScript", lines: 3, size: expect.any(Number), isTest: false },
        { path: "store/migrate.ts", language: "TypeScript", lines: 4, size: expect.any(Number), isTest: false },
        { path: "store/orders.ts", language: "TypeScript", lines: 2, size: expect.any(Number), isTest: false },
      ],
    });
    expect(FolderListingSchema.parse((await folder("my files#1/ü")).json()).files.map((f) => f.path)).toEqual(["my files#1/ü/a.ts"]);
  });

  it("refuses a path that isn't a folder in the index", async () => {
    await setUp();
    for (const path of ["nope", "../store", "/etc", "store/db.ts"]) {
      const res = await folder(path);
      expect(res.statusCode, path).toBe(404);
      expect(res.json().error.message, path).toBe(`"${path}" isn't a folder in this project's index.`);
    }
  });
});
