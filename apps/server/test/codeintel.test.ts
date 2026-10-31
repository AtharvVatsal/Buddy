import { mkdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CodeSummarySchema, FileDetailSchema, ModuleMapSchema, SymbolSearchResultSchema, type FileDetail } from "@buddy/shared";
import { createTestApp, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

const FILES: Record<string, string> = {
  "package.json": '{ "name": "demo", "private": true }',
  "tsconfig.json": '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
  "src/main.ts": 'import { greet } from "./greet.js";\nimport { fmt } from "@/lib/format";\nimport express from "express";\nimport { gone } from "./missing";\nimport fs from "node:fs";\nexport function run() { return greet(fmt("x")); }\n',
  "src/greet.ts": "export function greet(n: string) { return n; }\nexport class Greeter { hello() {} }\n",
  "src/lib/format.ts": "export const fmt = (s: string) => s;\n",
  "src/greet.test.ts": 'import { greet } from "./greet";\ntest("g", () => greet("a"));\n',
  "src/format.test.ts": 'test("f", () => 1);\n',
  "app/models.py": "class User:\n    def save(self): pass\n",
  "app/main.py": "import os\nfrom . import models\nfrom .models import User\nfrom requests import get\n",
  "app/test_models.py": "def test_user(): pass\n",
  "README.md": "# demo\n",
};

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "demo");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, FILES);
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  id = res.json().id;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
});
afterEach(() => t.close());

const summary = async () => CodeSummarySchema.parse((await t.call(`/api/projects/${id}/codebase`)).json());
const file = async (path: string): Promise<FileDetail> => FileDetailSchema.parse((await t.call(`/api/projects/${id}/codebase/file?path=${encodeURIComponent(path)}`)).json());
const reanalyze = async () => {
  await t.call({ method: "POST", url: `/api/projects/${id}/codebase/analyze` });
  await waitForAnalysisDone(t, id);
};
/** Re-indexes so the file table sees disk changes, then waits for the analysis that follows. */
const refresh = async () => {
  await t.call({ method: "POST", url: `/api/projects/${id}/index` });
  await waitForIndexDone(t, id);
  // the analysis starts when the index finishes; give it a moment to flip to running, then wait for it
  await new Promise((r) => setTimeout(r, 50));
  await waitForAnalysisDone(t, id);
};

describe("analysis after indexing", () => {
  it("starts by itself once the index is built, and counts what it read", async () => {
    const s = await summary();
    expect(s.analysis).toMatchObject({ status: "completed", phase: null, error: null, filesTotal: 8, filesFailed: 0 });
    expect(s.languages).toEqual([
      { language: "TypeScript", files: 5 },
      { language: "Python", files: 3 },
    ]);
    expect(s.symbols).toBeGreaterThan(5);
    expect(s.unsupportedCodeFiles).toBe(0);
  });

  it("resolves imports to project files, names external packages, and keeps broken ones apart", async () => {
    const main = await file("src/main.ts");
    const by = (spec: string) => main.imports.find((i) => i.specifier === spec)!;
    expect(by("./greet.js")).toMatchObject({ to: "src/greet.ts", package: null, kind: "import" });
    expect(by("@/lib/format")).toMatchObject({ to: "src/lib/format.ts" });
    expect(by("express")).toMatchObject({ to: null, package: "express" });
    expect(by("node:fs")).toMatchObject({ to: null, package: "node:fs" });
    expect(by("./missing")).toMatchObject({ to: null, package: null });

    const s = await summary();
    expect(s.imports.unresolved).toBe(1);
    expect(s.imports.internal).toBe(5); // main.ts ×2, greet.test.ts, and main.py ×2
    expect(s.externalPackages.map((p) => p.name)).toEqual(expect.arrayContaining(["express", "node:fs", "os", "requests"]));
  });

  it("reads Python, including the submodule a `from . import x` may mean", async () => {
    const main = await file("app/main.py");
    expect(main.imports.filter((i) => i.to === "app/models.py").length).toBeGreaterThanOrEqual(2);
    expect(main.imports.find((i) => i.specifier === "requests")).toMatchObject({ package: "requests" });
    expect(main.imports.some((i) => i.specifier === ".models.User")).toBe(false); // a guess that matched no file vanishes
    expect((await file("app/models.py")).symbols.map((x) => x.name)).toEqual(["User", "save"]);
  });

  it("lists who uses a file (detected) and which tests belong to it (detected first, then inferred)", async () => {
    const greet = await file("src/greet.ts");
    expect(greet.usedBy.map((u) => [u.path, u.origin])).toEqual([
      ["src/greet.test.ts", "detected"],
      ["src/main.ts", "detected"],
    ]);
    expect(greet.relatedTests).toEqual([{ path: "src/greet.test.ts", origin: "detected", reason: "this test imports the file", isTest: true }]);

    const format = await file("src/lib/format.ts");
    expect(format.relatedTests).toEqual([expect.objectContaining({ path: "src/format.test.ts", origin: "inferred", isTest: true })]);
    expect((await file("src/format.test.ts")).relatedTests).toEqual([expect.objectContaining({ path: "src/lib/format.ts", origin: "inferred", isTest: false })]);
    expect((await file("app/models.py")).relatedTests).toEqual([expect.objectContaining({ path: "app/test_models.py", origin: "inferred" })]);
    expect((await summary()).inferredLinks).toBe(2); // the test that imports its source is detected, not inferred
  });

  it("says what it did with files it can't read into the graph", async () => {
    expect((await file("README.md")).state).toBe("unsupported");
    expect((await file("src/greet.ts")).state).toBe("parsed");
  });
});

describe("module map", () => {
  it("groups files into modules and shows which depend on which", async () => {
    const map = ModuleMapSchema.parse((await t.call(`/api/projects/${id}/codebase/modules`)).json());
    expect(map.modules.map((m) => m.name)).toEqual(expect.arrayContaining(["src", "src/lib", "app", "(root)"]));
    const src = map.modules.find((m) => m.name === "src")!;
    expect(src).toMatchObject({ files: 4, testFiles: 2 });
    expect(src.packages.map((p) => p.name)).toEqual(["express"]); // node: built-ins are not "packages"
    expect(src.dependsOn).toEqual([{ module: "src/lib", imports: 1 }]);
    expect(map.modules.find((m) => m.name === "src/lib")!.usedBy).toEqual([{ module: "src", imports: 1 }]);
    expect(map.truncated).toBe(false);
  });
});

describe("symbol search", () => {
  it("finds symbols by part of the name, exact matches first", async () => {
    const res = SymbolSearchResultSchema.parse((await t.call(`/api/projects/${id}/codebase/symbols?q=greet`)).json());
    expect(res.symbols.map((s) => `${s.path}:${s.name}`)).toEqual(["src/greet.ts:greet", "src/greet.ts:Greeter"]);
    expect(res.symbols[0]).toMatchObject({ kind: "function", exported: true, line: 1 });
    expect((await t.call(`/api/projects/${id}/codebase/symbols?q=zzzz`)).json().symbols).toEqual([]);
  });

  it("treats % and _ as plain characters", async () => {
    expect((await t.call(`/api/projects/${id}/codebase/symbols?q=${encodeURIComponent("%")}`)).json().symbols).toEqual([]);
    expect((await t.call(`/api/projects/${id}/codebase/symbols?q=${encodeURIComponent("_")}`)).json().symbols).toEqual([]);
  });
});

describe("keeping up with changes", () => {
  it("re-reads only files that changed", async () => {
    const before = (await summary()).analysis!;
    await reanalyze();
    expect((await summary()).analysis).toMatchObject({ filesTotal: before.filesTotal, filesParsed: 0, filesUnchanged: before.filesTotal });

    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) { return n; }\nexport function farewell() {}\n");
    await refresh();
    expect((await summary()).analysis).toMatchObject({ filesParsed: 1, filesUnchanged: before.filesTotal - 1 });
    expect((await file("src/greet.ts")).symbols.map((s) => s.name)).toEqual(["greet", "farewell"]);
  });

  it("resolves an import that was broken as soon as the file appears", async () => {
    expect((await file("src/main.ts")).imports.find((i) => i.specifier === "./missing")!.to).toBeNull();
    writeFiles(dir, { "src/missing.ts": "export const gone = 1;\n" });
    await refresh();
    expect((await file("src/main.ts")).imports.find((i) => i.specifier === "./missing")!.to).toBe("src/missing.ts");
    expect((await summary()).imports.unresolved).toBe(0);
  });

  it("forgets a deleted file everywhere, and imports of it become unresolved", async () => {
    unlinkSync(join(dir, "src", "lib", "format.ts"));
    await refresh();
    expect((await t.call(`/api/projects/${id}/codebase/file?path=src/lib/format.ts`)).statusCode).toBe(404);
    expect((await file("src/main.ts")).imports.find((i) => i.specifier === "@/lib/format")!.to).toBeNull();
    expect((await t.call(`/api/projects/${id}/codebase/symbols?q=fmt`)).json().symbols).toEqual([]);
    expect((await summary()).inferredLinks).toBe(1);
  });

  it("flags syntax errors and skips huge files, without failing the run", async () => {
    writeFiles(dir, { "src/broken.ts": 'import a from "./greet";\nexport function broken( {\n', "src/huge.ts": "export const x = 1;\n".repeat(80_000) });
    await refresh();
    const s = await summary();
    expect(s.analysis!.status).toBe("completed");
    expect(s.skipped).toMatchObject({ syntaxErrors: 1, tooLarge: 1 });
    expect((await file("src/broken.ts")).state).toBe("syntax_errors");
    expect((await file("src/broken.ts")).imports.map((i) => i.to)).toEqual(["src/greet.ts"]);
    expect((await file("src/huge.ts")).state).toBe("too_large");
  });

  it("notices a file whose timestamp changed even if its size did not", async () => {
    const path = join(dir, "src", "lib", "format.ts");
    writeFileSync(path, "export const xmt = (s: string) => s;\n"); // same length as the original line
    const future = new Date(Date.now() + 60_000);
    utimesSync(path, future, future);
    await refresh();
    expect((await file("src/lib/format.ts")).symbols.map((s) => s.name)).toEqual(["xmt"]);
  });
});

describe("the HTTP surface", () => {
  it("answers 404 for unknown projects and files, 400 for bad queries", async () => {
    for (const url of ["/codebase", "/codebase/modules", "/codebase/file?path=a.ts", "/codebase/symbols?q=a"]) {
      expect((await t.call(`/api/projects/nope${url}`)).statusCode, url).toBe(404);
    }
    expect((await t.call({ method: "POST", url: "/api/projects/nope/codebase/analyze" })).statusCode).toBe(404);
    expect((await t.call(`/api/projects/${id}/codebase/file`)).statusCode).toBe(400);
    expect((await t.call(`/api/projects/${id}/codebase/file?path=../../etc/passwd`)).statusCode).toBe(404);
    expect((await t.call(`/api/projects/${id}/codebase/symbols`)).statusCode).toBe(400);
  });

  it("starts an analysis on request and returns its status", async () => {
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/codebase/analyze` });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ startedAt: expect.any(String) });
    await waitForAnalysisDone(t, id);
  });

  it("deletes its data with the project", async () => {
    const rows = (table: string) => t.database.db.get<{ n: number }>(sql.raw(`select count(*) as n from ${table}`))!.n;
    const tables = ["file_symbols", "file_imports", "file_links", "file_analysis", "analysis_runs"];
    for (const table of tables) expect(rows(table), table).toBeGreaterThan(0);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}` })).statusCode).toBe(204);
    for (const table of tables) expect(rows(table), table).toBe(0);
  });
});
