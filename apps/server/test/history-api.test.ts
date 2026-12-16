import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileHistorySchema, KnowledgeDocSchema, MemoryCommitsSchema, ModuleHistorySchema, ModuleSummarySchema, type IntelligenceState } from "@buddy/shared";
import { z } from "zod";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
afterEach(async () => {
  await t.close();
});

function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}
function commit(dir: string, message: string, files: Record<string, string>) {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}
/** A project with collection switched on and its first run finished. */
async function collected(files: Record<string, string>[]): Promise<{ id: string; dir: string }> {
  t = await createTestApp();
  const dir = repo(join(t.workDir, "shop"));
  files.forEach((f, i) => commit(dir, `commit ${i}`, f));
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
  await vi.waitFor(
    async () => {
      const s: IntelligenceState = (await t.call(`/api/projects/${id}/intelligence`)).json();
      expect(s.collection.lastRun?.status).toBe("completed");
    },
    { timeout: 10_000, interval: 50 },
  );
  return { id, dir };
}
const get = (url: string) => t.call(url);

describe("history over HTTP", () => {
  it("answers file, module, docs and note history, matching the shared schemas", async () => {
    const { id } = await collected([
      { "apps/web/a.ts": "1\n", "apps/web/b.ts": "1\n", "README.md": "# Shop\n", "docs/adr/0001-x.md": "# Use X\n\nStatus: Accepted\n" },
      { "apps/web/a.ts": "2\n", "apps/web/b.ts": "2\n" },
    ]);

    const file = await get(`/api/projects/${id}/intelligence/file?path=apps/web/a.ts`);
    expect(file.statusCode).toBe(200);
    expect(FileHistorySchema.parse(file.json())).toMatchObject({ commits: 2, changesWith: [{ path: "apps/web/b.ts", commits: 2 }] });

    const modules = await get(`/api/projects/${id}/intelligence/modules`);
    expect(z.array(ModuleSummarySchema).parse(modules.json()).map((m) => m.module)).toEqual(["apps/web", "(root)", "docs"]);

    const mod = await get(`/api/projects/${id}/intelligence/module?module=apps/web`);
    expect(ModuleHistorySchema.parse(mod.json())).toMatchObject({ module: "apps/web", commits: 2 });
    const root = await get(`/api/projects/${id}/intelligence/module?module=${encodeURIComponent("(root)")}`);
    expect(ModuleHistorySchema.parse(root.json())).toMatchObject({ files: [{ path: "README.md", commits: 1 }] });

    const docs = await get(`/api/projects/${id}/intelligence/docs`);
    expect(z.array(KnowledgeDocSchema).parse(docs.json())).toEqual([
      expect.objectContaining({ path: "README.md", kind: "readme", title: "Shop", adrStatus: null, lastCommit: expect.objectContaining({ subject: "commit 0" }) }),
      expect.objectContaining({ path: "docs/adr/0001-x.md", kind: "adr", title: "Use X", adrStatus: "Accepted" }),
    ]);

    const note = (await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Web owns a.ts", content: "a.ts belongs to the web app.", relatedFiles: ["apps/web/a.ts"] } })).json();
    const linked = await get(`/api/projects/${id}/intelligence/memories/${note.id}/commits`);
    expect(MemoryCommitsSchema.parse(linked.json())).toMatchObject({ files: ["apps/web/a.ts"], afterCount: 0 });
    expect(linked.json().before).toHaveLength(2);
  });

  it("accepts paths with spaces and unicode, and rejects traversal and absolute paths with 400", async () => {
    const { id } = await collected([{ "docs/my notes – café.md": "# Notes\n" }]);
    const ok = await get(`/api/projects/${id}/intelligence/file?path=${encodeURIComponent("docs/my notes – café.md")}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ path: "docs/my notes – café.md", commits: 1 });

    for (const bad of ["../etc/passwd", "docs/../../x", "/etc/passwd", "C:/Windows/win.ini", "docs\\..\\x", ""]) {
      const res = await get(`/api/projects/${id}/intelligence/file?path=${encodeURIComponent(bad)}`);
      expect(res.statusCode, bad).toBe(400);
    }
    expect((await get(`/api/projects/${id}/intelligence/file`)).statusCode).toBe(400);
    expect((await get(`/api/projects/${id}/intelligence/module?module=${encodeURIComponent("../x")}`)).statusCode).toBe(400);
  });

  it("says when there is nothing collected yet (409) and when the project is unknown (404)", async () => {
    t = await createTestApp();
    const dir = repo(join(t.workDir, "fresh"));
    commit(dir, "one", { "a.ts": "a\n" });
    const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
    for (const url of [`/api/projects/${id}/intelligence/file?path=a.ts`, `/api/projects/${id}/intelligence/modules`, `/api/projects/${id}/intelligence/module?module=src`, `/api/projects/${id}/intelligence/docs`]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(409);
      expect(res.json().error.message).toBe("Knowledge collection hasn't completed a run for this project yet.");
    }
    expect((await get(`/api/projects/nope/intelligence/modules`)).statusCode).toBe(404);
  });

  it("answers 404 for a note from another project", async () => {
    const { id } = await collected([{ "a.ts": "a\n" }]);
    const otherDir = repo(join(t.workDir, "other"));
    const other = (await t.call({ method: "POST", url: "/api/projects", payload: { path: otherDir } })).json().id as string;
    const note = (await t.call({ method: "POST", url: `/api/projects/${other}/memories`, payload: { category: "convention", title: "Other", content: "A note elsewhere." } })).json();
    expect((await get(`/api/projects/${id}/intelligence/memories/${note.id}/commits`)).statusCode).toBe(404);
  });

  it("reports the doc count and the co-change limit in the status", async () => {
    const { id } = await collected([{ "README.md": "# Shop\n", "a.ts": "a\n" }]);
    const s: IntelligenceState = (await get(`/api/projects/${id}/intelligence`)).json();
    expect(s.collection.coverage).toMatchObject({ docs: 1 });
    expect(s.collection.limits).toContain(
      "Files that change together are counted from commits touching at most 50 files, and only pairs seen in at least 2 commits; renamed files aren't followed.",
    );
  });
});
