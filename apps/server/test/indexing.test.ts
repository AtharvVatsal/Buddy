import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { files, indexRuns } from "@buddy/database";
import { IndexRunSchema, IndexStatusSchema, IndexSummarySchema, type IndexRun } from "@buddy/shared";
import { createGitRepo, createTestApp, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

async function register(dir: string): Promise<string> {
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}

async function runStatus(id: string): Promise<IndexRun | null> {
  return IndexStatusSchema.parse((await t.call(`/api/projects/${id}/index`)).json()).run;
}

/** Polls until the latest run is no longer running. Pass `after` to ignore an earlier run. */
async function waitForRun(id: string, after?: string, timeoutMs = 20_000): Promise<IndexRun> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const run = await runStatus(id);
    if (run && run.status !== "running" && run.id !== after) return run;
    if (Date.now() > deadline) throw new Error(`index run did not finish: ${JSON.stringify(run)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function reindex(id: string): Promise<IndexRun> {
  const before = await runStatus(id);
  const res = await t.call({ method: "POST", url: `/api/projects/${id}/index` });
  expect(res.statusCode).toBe(202);
  return waitForRun(id, before?.id);
}

const rows = (id: string) => t.database.db.select().from(files).where(eq(files.projectId, id)).all();
const paths = (id: string) => rows(id).map((r) => r.path).sort();
const summary = async (id: string) => IndexSummarySchema.parse((await t.call(`/api/projects/${id}/index/summary`)).json());

describe("indexing a git repository", () => {
  it("respects .gitignore and records metadata, languages and tests", async () => {
    const repo = createGitRepo(t.workDir, "proj", 1); // file1.txt
    writeFiles(repo, {
      ".gitignore": "dist/\n*.log\nnode_modules/\n",
      "src/app.ts": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
      "src/util.py": "def f():\n    return 1\n",
      "README.md": "# Title\n\nText\n",
      "tests/app.test.ts": 'it("x", () => {});\n',
      "dist/bundle.js": "ignored",
      "debug.log": "ignored",
      "node_modules/pkg/index.js": "ignored",
    });
    const id = await register(repo);
    const run = await waitForRun(id);

    expect(IndexRunSchema.parse(run)).toMatchObject({ status: "completed", trigger: "auto", filesTotal: 6, filesAdded: 6, excludedSecrets: 0, truncated: false, error: null });
    expect(paths(id)).toEqual([".gitignore", "README.md", "file1.txt", "src/app.ts", "src/util.py", "tests/app.test.ts"]);

    const s = await summary(id);
    expect(s.fileCount).toBe(6);
    expect(s.indexedAt).not.toBeNull();
    expect(s.testFileCount).toBe(1);
    expect(s.languages).toEqual([
      { language: "TypeScript", files: 2, lines: 4 },
      { language: "Python", files: 1, lines: 2 },
    ]);
    expect(s.topFolders).toEqual([{ name: "src", files: 2 }, { name: "tests", files: 1 }]);
    expect(s.notableFiles).toEqual([{ path: "README.md", label: "Readme" }]);
    // file1.txt 1 + .gitignore 3 + app.ts 3 + util.py 2 + README.md 3 + app.test.ts 1
    expect(s.totalLines).toBe(13);
  });

  it("stores file size, mtime, lines and the test flag per file", async () => {
    const repo = createGitRepo(t.workDir, "meta", 1);
    writeFiles(repo, { "src/a.ts": "one\ntwo\n", "src/a.test.ts": "x" });
    const id = await register(repo);
    await waitForRun(id);
    const a = rows(id).find((r) => r.path === "src/a.ts")!;
    expect(a).toMatchObject({ size: 8, lines: 2, language: "TypeScript", kind: "code", isTest: false });
    expect(a.mtimeMs).toBeGreaterThan(0);
    expect(rows(id).find((r) => r.path === "src/a.test.ts")?.isTest).toBe(true);
  });

  it("indexes the working tree: untracked files count, tracked files deleted from disk do not", async () => {
    const repo = createGitRepo(t.workDir, "wt", 2); // file1.txt, file2.txt tracked
    rmSync(join(repo, "file2.txt"));
    writeFiles(repo, { "new.ts": "x\n" });
    const id = await register(repo);
    await waitForRun(id);
    expect(paths(id)).toEqual(["file1.txt", "new.ts"]);
  });
});

describe("secret handling", () => {
  it("never indexes secret-looking files and reports only a count", async () => {
    const repo = createGitRepo(t.workDir, "secrets", 1);
    writeFiles(repo, {
      ".env": "API_KEY=super-secret",
      ".env.example": "API_KEY=",
      "keys/server.pem": "-----BEGIN PRIVATE KEY-----",
      id_rsa: "private",
      "id_rsa.pub": "public",
      ".ssh/config": "Host x",
      "src/ok.ts": "export {};\n",
    });
    const id = await register(repo);
    const run = await waitForRun(id);

    expect(run.excludedSecrets).toBe(4);
    expect(paths(id)).toEqual([".env.example", "file1.txt", "id_rsa.pub", "src/ok.ts"]);

    // Nothing about the excluded files may appear anywhere Buddy keeps or serves data.
    const everything = JSON.stringify([rows(id), run, await summary(id), t.database.db.select().from(indexRuns).all()]);
    for (const needle of ["super-secret", "server.pem", "BEGIN PRIVATE", '"id_rsa"', ".ssh"]) {
      expect(everything, needle).not.toContain(needle);
    }
  });

  it("purges a file from the index once it becomes secret-looking", async () => {
    const repo = createGitRepo(t.workDir, "became-secret", 1);
    writeFiles(repo, { "notes.txt": "hi\n" });
    const id = await register(repo);
    await waitForRun(id);
    expect(paths(id)).toContain("notes.txt");

    // Simulate an index created by an older Buddy that had no rule for this name.
    t.database.db.insert(files).values({ projectId: id, path: "creds.pem", size: 1, mtimeMs: 1, kind: "other", isTest: false, indexedAt: 1 }).run();
    const run = await reindex(id);
    expect(paths(id)).not.toContain("creds.pem");
    expect(run.filesRemoved).toBeGreaterThanOrEqual(1);
  });
});

describe("file kinds", () => {
  it("detects binary content by extension and by NUL bytes, and counts lines of unknown text", async () => {
    const repo = createGitRepo(t.workDir, "kinds", 1);
    writeFiles(repo, {
      "img/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]),
      blob: Buffer.from([1, 2, 0, 3]),
      notes: "line one\nline two\n",
      "empty.ts": "",
    });
    const id = await register(repo);
    await waitForRun(id);
    const by = Object.fromEntries(rows(id).map((r) => [r.path, r]));
    expect(by["img/logo.png"]).toMatchObject({ kind: "binary", lines: null });
    expect(by["blob"]).toMatchObject({ kind: "binary", lines: null, language: null });
    expect(by["notes"]).toMatchObject({ kind: "other", lines: 2 });
    expect(by["empty.ts"]).toMatchObject({ kind: "code", lines: 0 });
  });

  it("indexes very large files by metadata only", async () => {
    const repo = createGitRepo(t.workDir, "large", 1);
    writeFiles(repo, { "big.js": Buffer.alloc(1024 * 1024 + 1, "a\n") });
    const id = await register(repo);
    await waitForRun(id);
    expect(rows(id).find((r) => r.path === "big.js")).toMatchObject({ lines: null, language: "JavaScript", size: 1024 * 1024 + 1 });
  });
});

describe("a folder that is not a git repository", () => {
  it("walks it, skipping vendored and build folders", async () => {
    const dir = join(t.workDir, "plain");
    writeFiles(dir, {
      "README.md": "hi\n",
      "src/a.js": "x\n",
      "node_modules/x/index.js": "x",
      "dist/out.js": "x",
      "build/b.js": "x",
      ".git/config": "x",
    });
    const id = await register(dir);
    const run = await waitForRun(id);
    expect(run.status).toBe("completed");
    expect(paths(id)).toEqual(["README.md", "src/a.js"]);
  });

  it.skipIf(process.platform === "win32")("never follows symlinks", async () => {
    const { symlinkSync } = await import("node:fs");
    const outside = join(t.workDir, "outside");
    writeFiles(outside, { "leak.txt": "outside the project" });
    const dir = join(t.workDir, "linked");
    writeFiles(dir, { "a.txt": "x\n" });
    symlinkSync(outside, join(dir, "escape"));
    symlinkSync(join(outside, "leak.txt"), join(dir, "leak-link.txt"));
    const id = await register(dir);
    const run = await waitForRun(id);
    expect(paths(id)).toEqual(["a.txt"]);
    expect(run.excludedOther).toBeGreaterThanOrEqual(2);
  });
});

describe("incremental re-indexing", () => {
  it("skips unchanged files and detects added, modified, touched and deleted ones", async () => {
    const repo = createGitRepo(t.workDir, "inc", 1); // file1.txt
    writeFiles(repo, { "a.ts": "one\n", "b.ts": "two\n", "d.ts": "gone soon\n" });
    const id = await register(repo);
    const first = await waitForRun(id);
    expect(first).toMatchObject({ filesAdded: 4, filesUnchanged: 0 });

    const idle = await reindex(id);
    expect(idle).toMatchObject({ trigger: "manual", filesAdded: 0, filesUpdated: 0, filesRemoved: 0, filesUnchanged: 4 });

    writeFileSync(join(repo, "a.ts"), "one\ntwo\nthree\n"); // size changes
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(repo, "b.ts"), future, future); // same size, newer mtime
    rmSync(join(repo, "d.ts"));
    writeFiles(repo, { "c.ts": "new\n" });

    const run = await reindex(id);
    expect(run).toMatchObject({ status: "completed", filesAdded: 1, filesUpdated: 2, filesRemoved: 1, filesUnchanged: 1 });
    expect(paths(id)).toEqual(["a.ts", "b.ts", "c.ts", "file1.txt"]);
    expect(rows(id).find((r) => r.path === "a.ts")?.lines).toBe(3);
  });

  it("drops files that became ignored", async () => {
    const repo = createGitRepo(t.workDir, "newly-ignored", 1);
    writeFiles(repo, { "keep.ts": "x\n", "scratch.ts": "x\n" });
    const id = await register(repo);
    await waitForRun(id);
    expect(paths(id)).toContain("scratch.ts");

    writeFiles(repo, { ".gitignore": "scratch.ts\n" });
    const run = await reindex(id);
    expect(paths(id)).not.toContain("scratch.ts");
    expect(run.filesRemoved).toBe(1);
  });
});

describe("index run lifecycle through the API", () => {
  it("starts automatically when a project is registered", async () => {
    const repo = createGitRepo(t.workDir, "auto", 1);
    const id = await register(repo);
    const initial = await runStatus(id);
    expect(initial).toMatchObject({ trigger: "auto" });
    const done = await waitForRun(id);
    expect(done).toMatchObject({ status: "completed", phase: null });
    expect(done.finishedAt).not.toBeNull();
  });

  it("returns the run in progress instead of starting a second one", async () => {
    const repo = createGitRepo(t.workDir, "dup", 1);
    const id = await register(repo);
    await waitForRun(id);
    const [a, b] = await Promise.all([
      t.call({ method: "POST", url: `/api/projects/${id}/index` }),
      t.call({ method: "POST", url: `/api/projects/${id}/index` }),
    ]);
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(202);
    expect(b.json().id).toBe(a.json().id);
    await waitForRun(id, undefined);
  });

  it("answers 404 for unknown projects", async () => {
    expect((await t.call("/api/projects/nope/index")).statusCode).toBe(404);
    expect((await t.call({ method: "POST", url: "/api/projects/nope/index" })).statusCode).toBe(404);
    expect((await t.call("/api/projects/nope/index/summary")).statusCode).toBe(404);
  });

  it("removes all index data with the project, even mid-run", async () => {
    const repo = createGitRepo(t.workDir, "cascade", 1);
    writeFiles(repo, Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`src/f${i}.ts`, `export const n = ${i};\n`])));
    const id = await register(repo);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}` })).statusCode).toBe(204);
    await new Promise((r) => setTimeout(r, 300)); // give an uncancelled job time to (wrongly) write
    expect(rows(id)).toEqual([]);
    expect(t.database.db.select().from(indexRuns).where(eq(indexRuns.projectId, id)).all()).toEqual([]);
  });

  it("fails the run, and keeps the previous index, when the folder disappears", async () => {
    const dir = join(t.workDir, "vanishing");
    writeFiles(dir, { "a.txt": "x\n", "b.txt": "y\n" });
    const id = await register(dir);
    await waitForRun(id);
    expect(rows(id)).toHaveLength(2);

    rmSync(dir, { recursive: true, force: true });
    const run = await reindex(id);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/could not be found/i);
    expect(rows(id)).toHaveLength(2);
    expect((await summary(id)).fileCount).toBe(2);
  });

  it("reports an empty summary for a project with nothing indexed", async () => {
    const dir = join(t.workDir, "empty");
    mkdirSync(dir);
    const id = await register(dir);
    await waitForRun(id);
    expect(await summary(id)).toMatchObject({ fileCount: 0, totalBytes: 0, totalLines: 0, languages: [], topFolders: [], notableFiles: [] });
  });
});
