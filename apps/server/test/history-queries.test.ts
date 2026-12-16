import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { KnowledgeQueries } from "../src/modules/intelligence/queries";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let service: HistoryIngestService;
let queries: KnowledgeQueries;
const roots = new Map<string, string>();
beforeEach(async () => {
  t = await createTestApp();
  roots.clear();
  service = new HistoryIngestService(t.database.db, (id) => roots.get(id)!);
  queries = new KnowledgeQueries(t.database.db);
});
afterEach(async () => {
  await service.shutdown();
  await t.close();
});

function repo(name: string): string {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}
/** Commits as `who` ("Name <email>"), at `at` seconds since the epoch when given. */
function commit(dir: string, message: string, files: Record<string, string>, opts: { who?: string; at?: number; remove?: string[] } = {}): string {
  writeFiles(dir, files);
  for (const f of opts.remove ?? []) git(dir, "rm", "-q", "--", f);
  git(dir, "add", "-A");
  const args = ["commit", "-q", "--allow-empty", "-m", message];
  if (opts.who) args.push(`--author=${opts.who}`);
  const env: Record<string, string> = opts.at ? { GIT_AUTHOR_DATE: `${opts.at} +0000`, GIT_COMMITTER_DATE: `${opts.at} +0000` } : {};
  gitEnv(dir, args, env);
  return git(dir, "rev-parse", "HEAD").trim();
}
function gitEnv(dir: string, args: string[], env: Record<string, string>) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    git(dir, ...args);
  } finally {
    for (const k of Object.keys(env)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}
async function project(dir: string): Promise<string> {
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  roots.set(id, dir);
  return id;
}
async function collect(id: string) {
  service.start(id);
  await service.idle();
}

describe("a file's history", () => {
  it("tells first and last commit, churn, people (resolved through .mailmap) and files that change with it", async () => {
    const dir = repo("shop");
    const first = commit(dir, "Add cart", { "src/cart.ts": "a\nb\n", "src/price.ts": "p\n" }, { who: "Ada <ada@old.example>", at: 1_700_000_000 });
    commit(dir, "Tune cart", { "src/cart.ts": "a\nc\nd\n", "src/price.ts": "q\n" }, { at: 1_700_000_100 });
    const last = commit(dir, "Fix cart", { "src/cart.ts": "a\nd\n", ".mailmap": "Ada Lovelace <ada@example.com> <ada@old.example>\n" }, { who: "Bea Baker <bea@example.com>", at: 1_700_000_200 });
    const id = await project(dir);
    await collect(id);

    const h = queries.fileHistory(id, "src/cart.ts");
    expect(h).toMatchObject({
      path: "src/cart.ts",
      commits: 3,
      firstCommit: { sha: first, subject: "Add cart", authoredAt: new Date(1_700_000_000_000).toISOString(), person: "Ada Lovelace" },
      lastCommit: { sha: last, subject: "Fix cart", person: "Bea Baker" },
      linesAdded: 2 + 2 + 0,
      linesRemoved: 0 + 1 + 1,
      renamedFrom: [],
      changesWith: [{ path: "src/price.ts", commits: 2 }],
    });
    expect(h.people.map((p) => [p.name, p.commits, p.bot])).toEqual([
      ["Ada Lovelace", 2, false],
      ["Bea Baker", 1, false],
    ]);
  });

  it("follows a rename by listing the old names, and keeps the old path's own history", async () => {
    const dir = repo("shop");
    commit(dir, "Add", { "old/name.ts": "line one\nline two\nline three\n" });
    commit(dir, "Edit", { "old/name.ts": "line one\nline two\nline three\nline four\n" });
    mkdirSync(join(dir, "new"));
    git(dir, "mv", "old/name.ts", "new/name.ts");
    commit(dir, "Move", {});
    const id = await project(dir);
    await collect(id);
    expect(queries.fileHistory(id, "new/name.ts")).toMatchObject({ commits: 1, renamedFrom: ["old/name.ts"] });
    expect(queries.fileHistory(id, "old/name.ts")).toMatchObject({ commits: 2 });
  });

  it("gives an empty answer for a file with no commits", async () => {
    const dir = repo("shop");
    commit(dir, "Add", { "a.ts": "a\n" });
    const id = await project(dir);
    await collect(id);
    expect(queries.fileHistory(id, "never/committed.ts")).toEqual({
      path: "never/committed.ts",
      commits: 0,
      firstCommit: null,
      lastCommit: null,
      linesAdded: 0,
      linesRemoved: 0,
      renamedFrom: [],
      people: [],
      changesWith: [],
    });
  });

  it("leaves out commits no branch reaches any more", async () => {
    const dir = repo("shop");
    commit(dir, "Add", { "a.ts": "a\n" });
    commit(dir, "Edit", { "a.ts": "b\n" });
    const id = await project(dir);
    await collect(id);
    git(dir, "reset", "-q", "--hard", "HEAD~1");
    await collect(id);
    expect(queries.fileHistory(id, "a.ts")).toMatchObject({ commits: 1, lastCommit: { subject: "Add" } });
  });
});

describe("modules", () => {
  it("summarises modules with the same rule as the module map", async () => {
    const dir = repo("mono");
    commit(dir, "web", { "apps/web/src/a.ts": "1\n", "apps/web/src/b.ts": "1\n" }, { at: 1_700_000_000 });
    commit(dir, "web again", { "apps/web/src/a.ts": "2\n", "packages/shared/x.ts": "x\n" }, { at: 1_700_000_100, who: "Bea Baker <bea@example.com>" });
    commit(dir, "readme", { "README.md": "# Mono\n" }, { at: 1_700_000_200 });
    const id = await project(dir);
    await collect(id);

    expect(queries.modules(id)).toEqual([
      { module: "apps/web", files: 2, commits: 2, linesAdded: 3, linesRemoved: 1, lastChangedAt: new Date(1_700_000_100_000).toISOString(), people: 2 },
      { module: "(root)", files: 1, commits: 1, linesAdded: 1, linesRemoved: 0, lastChangedAt: new Date(1_700_000_200_000).toISOString(), people: 1 },
      { module: "packages/shared", files: 1, commits: 1, linesAdded: 1, linesRemoved: 0, lastChangedAt: new Date(1_700_000_100_000).toISOString(), people: 1 },
    ]);
    const web = queries.moduleHistory(id, "apps/web");
    expect(web).toMatchObject({ module: "apps/web", commits: 2, firstCommit: { subject: "web" }, lastCommit: { subject: "web again" } });
    expect(web.files).toEqual([
      { path: "apps/web/src/a.ts", commits: 2 },
      { path: "apps/web/src/b.ts", commits: 1 },
    ]);
    expect(queries.moduleHistory(id, "(root)")).toMatchObject({ commits: 1, files: [{ path: "README.md", commits: 1 }] });
    expect(queries.moduleHistory(id, "apps")).toMatchObject({ commits: 0, files: [] }); // a container folder isn't a module
  });
});

describe("notes linked to commits", () => {
  it("links a note to the commits that touched its files, before and after it was written", async () => {
    const dir = repo("shop");
    const now = Math.floor(Date.now() / 1000);
    commit(dir, "Add auth", { "src/auth.ts": "a\n" }, { at: now - 3600 });
    commit(dir, "Unrelated", { "src/other.ts": "o\n" }, { at: now - 1800 });
    const id = await project(dir);
    const note = (
      await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Sessions in cookies", content: "Auth keeps sessions in cookies.", relatedFiles: ["src/auth.ts"] } })
    ).json();
    commit(dir, "Change auth", { "src/auth.ts": "b\n" }, { at: now + 3600 });
    await collect(id);

    const linked = queries.memoryCommits(id, note.id);
    expect(linked).toMatchObject({ files: ["src/auth.ts"], afterCount: 1 });
    expect(linked.before.map((c) => c.subject)).toEqual(["Add auth"]);
    expect(linked.after.map((c) => c.subject)).toEqual(["Change auth"]);
  });

  it("gives an empty answer for a note whose files were never committed, and refuses another project's note", async () => {
    const dir = repo("shop");
    commit(dir, "Add", { "a.ts": "a\n" });
    const id = await project(dir);
    const other = await project(repo("other"));
    const note = (await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "convention", title: "Drafts", content: "Drafts live in drafts/.", relatedFiles: ["drafts/x.ts"] } })).json();
    await collect(id);
    expect(queries.memoryCommits(id, note.id)).toEqual({ files: ["drafts/x.ts"], before: [], after: [], afterCount: 0 });
    expect(() => queries.memoryCommits(other, note.id)).toThrow(/not found/i);
  });
});

describe("isolation", () => {
  it("never mixes up projects", async () => {
    const a = repo("a");
    const b = repo("b");
    commit(a, "in a", { "same.ts": "a\n" });
    commit(b, "in b", { "same.ts": "b\n" });
    commit(b, "in b again", { "same.ts": "c\n" });
    const ia = await project(a);
    const ib = await project(b);
    await collect(ia);
    await collect(ib);
    expect(queries.fileHistory(ia, "same.ts")).toMatchObject({ commits: 1, lastCommit: { subject: "in a" } });
    expect(queries.fileHistory(ib, "same.ts")).toMatchObject({ commits: 2, lastCommit: { subject: "in b again" } });
  });
});
