import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BranchLineSchema,
  CommitDetailSchema,
  CommitRefSchema,
  HistoryActivitySchema,
  HistoryFactsSchema,
  FileHistorySchema,
  KnowledgeDocSchema,
  MemoryCommitsSchema,
  MilestoneCandidateSchema,
  ModuleHistorySchema,
  ModuleSummarySchema,
  type IntelligenceState,
} from "@buddy/shared";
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
    for (const url of [
      `/api/projects/${id}/intelligence/file?path=a.ts`,
      `/api/projects/${id}/intelligence/modules`,
      `/api/projects/${id}/intelligence/module?module=src`,
      `/api/projects/${id}/intelligence/docs`,
      `/api/projects/${id}/intelligence/milestones`,
      `/api/projects/${id}/intelligence/branches`,
      `/api/projects/${id}/intelligence/commits/abcdef0`,
      `/api/projects/${id}/intelligence/activity`,
      `/api/projects/${id}/intelligence/facts`,
      `/api/projects/${id}/intelligence/commit-refs?sha=${"a".repeat(40)}`,
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(409);
      expect(res.json().error.message).toBe("Knowledge collection hasn't completed a run for this project yet.");
    }
    expect((await get(`/api/projects/nope/intelligence/modules`)).statusCode).toBe(404);
  });

  it("answers the commit activity over the project's life", async () => {
    const { id } = await collected([{ "a.ts": "1\n" }, { "a.ts": "2\n" }, { "a.ts": "3\n" }]);
    const res = await get(`/api/projects/${id}/intelligence/activity`);
    expect(res.statusCode).toBe(200);
    const a = HistoryActivitySchema.parse(res.json());
    expect(a.unit).toBe("day");
    expect(a.counts.reduce((x, y) => x + y, 0)).toBe(3);
  });

  it("answers the counts Buddy works out from the whole history, which answers cite", async () => {
    const { id } = await collected([{ "a.ts": "1\n" }, { "a.ts": "2\n" }, { "a.ts": "3\n" }]);
    const res = await get(`/api/projects/${id}/intelligence/facts`);
    expect(res.statusCode).toBe(200);
    const f = HistoryFactsSchema.parse(res.json());
    expect(f).toMatchObject({ commits: 3, people: 1, merges: 0, branches: ["main"], tags: 0, latestTag: null });
    expect(f.contributors).toEqual([expect.objectContaining({ name: "Ada Lovelace", commits: 3, bot: false })]);
  });

  it("describes the commits an answer cites, skipping ids it doesn't know, and rejects bad ids", async () => {
    const { id, dir } = await collected([{ "a.ts": "1\n" }, { "a.ts": "2\n" }]);
    const [newest, oldest] = git(dir, "log", "--format=%H").trim().split("\n");
    const res = await get(`/api/projects/${id}/intelligence/commit-refs?sha=${oldest}&sha=${"f".repeat(40)}&sha=${newest}`);
    expect(res.statusCode).toBe(200);
    expect(z.array(CommitRefSchema).parse(res.json()).map((c) => [c.sha, c.subject, c.person])).toEqual([
      [oldest, "commit 0", "Ada Lovelace"],
      [newest, "commit 1", "Ada Lovelace"],
    ]);
    for (const bad of ["", "sha=abc1234", `sha=${"g".repeat(40)}`, Array.from({ length: 101 }, (_, i) => `sha=${i.toString(16).padStart(40, "0")}`).join("&")]) {
      expect((await get(`/api/projects/${id}/intelligence/commit-refs?${bad}`)).statusCode, bad.slice(0, 30)).toBe(400);
    }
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

  it("answers milestone candidates, branch lines and one commit's relationships", async () => {
    const { id, dir } = await collected([{ "a.ts": "1\n" }]);
    const base = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "tag", "v0.1");
    git(dir, "checkout", "-q", "-b", "login");
    commit(dir, "Add login", { "login.ts": "1\n" });
    const login = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "-m", "Merge branch 'login'", "login");
    const merge = git(dir, "rev-parse", "HEAD").trim();
    commit(dir, `fix: login redirect\n\nFixes: ${login.slice(0, 12)}\nCloses #4`, { "login.ts": "2\n" });
    const fix = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "-b", "draft");
    commit(dir, "Draft search", { "search.ts": "1\n" });
    git(dir, "checkout", "-q", "main");
    await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    await vi.waitFor(
      async () => {
        const s: IntelligenceState = (await get(`/api/projects/${id}/intelligence`)).json();
        expect(s.collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 4 });
      },
      { timeout: 10_000, interval: 50 },
    );

    const milestones = z.array(MilestoneCandidateSchema).parse((await get(`/api/projects/${id}/intelligence/milestones`)).json());
    expect(milestones.map((m) => [m.index, m.from.sha, m.to.sha, m.ongoing, m.ends.map((e) => e.kind)])).toEqual([
      [1, base, base, false, ["tag"]],
      [2, merge, fix, true, []],
    ]);
    expect(milestones[1]).toMatchObject({ commits: 3, lineCommits: 2, events: { mergeCount: 1, merges: [{ sha: merge, branch: "login", commits: 1 }] } });

    const lines = z.array(BranchLineSchema).parse((await get(`/api/projects/${id}/intelligence/branches`)).json());
    expect(lines.map((l) => [l.state, l.branch, l.commits])).toEqual([
      ["open", "draft", 1],
      ["merged", "login", 1],
    ]);
    expect(lines[1]).toMatchObject({ merge: { sha: merge }, tip: { sha: login, subject: "Add login" }, divergedAt: [base] });

    const detail = CommitDetailSchema.parse((await get(`/api/projects/${id}/intelligence/commits/${fix.slice(0, 8)}`)).json());
    expect(detail).toMatchObject({
      commit: { sha: fix, subject: "fix: login redirect", parents: [merge], isMerge: false, reachable: true },
      files: [{ path: "login.ts", changeKind: "M", added: 1, removed: 1 }],
      fix: { rules: ["conventional", "keyword", "trailer"], issues: ["#4"], unresolved: [] },
      fixes: [{ sha: login }],
      milestone: { id: milestones[1]!.id, index: 2 },
    });
    const fixed = CommitDetailSchema.parse((await get(`/api/projects/${id}/intelligence/commits/${login}`)).json());
    expect(fixed).toMatchObject({ fix: null, fixedBy: [{ sha: fix }], branchLines: [{ id: lines[1]!.id, state: "merged", branch: "login" }], milestone: { index: 2 } });

    expect((await get(`/api/projects/${id}/intelligence/commits/0000000`)).statusCode).toBe(404);
    for (const bad of ["xyz", "abc", "a".repeat(41)]) expect((await get(`/api/projects/${id}/intelligence/commits/${bad}`)).statusCode, bad).toBe(400);

    const s: IntelligenceState = (await get(`/api/projects/${id}/intelligence`)).json();
    expect(s.collection.coverage).toMatchObject({ defaultBranch: "refs/heads/main", milestones: 2, branchLines: 2, fixes: 1 });
    expect(s.collection.limits).toContain(
      "Milestones are candidates cut by rules (tags, version changes, changelog versions, pauses of 30 days or more), not confirmed releases.",
    );
  });

  it("states that there are no milestones or branch lines without a default branch", async () => {
    const { id, dir } = await collected([{ "a.ts": "1\n" }]);
    git(dir, "checkout", "-q", "--detach");
    git(dir, "branch", "-q", "-m", "main", "feature");
    await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    await vi.waitFor(
      async () => {
        const s: IntelligenceState = (await get(`/api/projects/${id}/intelligence`)).json();
        expect(s.collection.coverage?.defaultBranch).toBeNull();
      },
      { timeout: 10_000, interval: 50 },
    );
    const s: IntelligenceState = (await get(`/api/projects/${id}/intelligence`)).json();
    expect(s.collection.limits).toContain(
      "No default branch was found (no origin/HEAD, and no main, master, trunk or develop branch), so there are no milestone candidates or branch lines.",
    );
    expect((await get(`/api/projects/${id}/intelligence/milestones`)).json()).toEqual([]);
  });
});
