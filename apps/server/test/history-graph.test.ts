import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbSnapshots } from "@buddy/database";
import { defaultBranch, listRefs } from "../src/modules/intelligence/git-history";
import { loadGraph } from "../src/modules/intelligence/history-graph";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let service: HistoryIngestService;
const roots = new Map<string, string>();
beforeEach(async () => {
  t = await createTestApp();
  roots.clear();
  service = new HistoryIngestService(t.database.db, (id) => roots.get(id)!);
});
afterEach(async () => {
  await service.shutdown();
  await t.close();
});

function repo(name: string, branch = "main"): string {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", branch);
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}
let n = 0;
function commit(dir: string, message: string): string {
  writeFiles(dir, { [`f${++n}.txt`]: `${n}\n` });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD").trim();
}
function merge(dir: string, branch: string): string {
  git(dir, "merge", "-q", "--no-ff", "-m", `Merge branch '${branch}'`, branch);
  return git(dir, "rev-parse", "HEAD").trim();
}
async function collected(dir: string): Promise<string> {
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  roots.set(id, dir);
  service.start(id);
  await service.idle();
  return id;
}
async function branchOf(dir: string) {
  const refs = await listRefs(dir);
  if (!refs.ok) throw new Error(refs.detail);
  const r = await defaultBranch(dir, refs.value);
  if (!r.ok) throw new Error(r.detail);
  return r.value;
}

describe("the default branch", () => {
  it("follows origin/HEAD to the local branch of the same name", async () => {
    const origin = repo("origin", "trunk-line");
    commit(origin, "one");
    const clone = join(t.workDir, "clone");
    git(t.workDir, "clone", "-q", pathToFileURL(origin).href, clone);
    git(clone, "checkout", "-q", "-b", "elsewhere");
    expect(await branchOf(clone)).toBe("refs/heads/trunk-line");
  });

  it("uses a conventional name when there is no origin/HEAD, else the checked-out branch, else none", async () => {
    const a = repo("a", "work");
    commit(a, "one");
    git(a, "branch", "master");
    expect(await branchOf(a)).toBe("refs/heads/master");

    const b = repo("b", "work");
    commit(b, "one");
    expect(await branchOf(b)).toBe("refs/heads/work");

    git(b, "checkout", "-q", "--detach");
    git(b, "branch", "-q", "-m", "work", "feature");
    expect(await branchOf(b)).toBeNull();
  });

  it("is recorded on the run", async () => {
    const dir = repo("shop");
    commit(dir, "one");
    const id = await collected(dir);
    expect(t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).get()).toMatchObject({ defaultBranch: "refs/heads/main" });
  });
});

describe("the default line", () => {
  it("lists the first-parent commits, oldest first, and what each merge brought in and where it diverged", async () => {
    const dir = repo("shop");
    const base = commit(dir, "base");
    git(dir, "checkout", "-q", "-b", "feature");
    const f1 = commit(dir, "f1");
    const f2 = commit(dir, "f2");
    git(dir, "checkout", "-q", "main");
    const m1 = commit(dir, "main 1");
    const merged = merge(dir, "feature");
    // the same branch again, later: only its new commits come in
    git(dir, "checkout", "-q", "feature");
    const f3 = commit(dir, "f3");
    git(dir, "checkout", "-q", "main");
    const merged2 = merge(dir, "feature");
    const id = await collected(dir);

    const line = loadGraph(t.database.db, id).defaultLine(git(dir, "rev-parse", "main").trim());
    expect(line.map((c) => c.sha)).toEqual([base, m1, merged, merged2]);
    expect(line[2]).toMatchObject({ sha: merged, brought: [f2, f1], divergedAt: [base] });
    expect(line[3]).toMatchObject({ sha: merged2, brought: [f3], divergedAt: [f2] });
    expect(line[0]).toMatchObject({ brought: [], divergedAt: [] });
  });

  it("counts commits of a branch merged into a branch that was then merged", async () => {
    const dir = repo("shop");
    const base = commit(dir, "base");
    git(dir, "checkout", "-q", "-b", "outer");
    const o1 = commit(dir, "o1");
    git(dir, "checkout", "-q", "-b", "inner");
    const i1 = commit(dir, "i1");
    git(dir, "checkout", "-q", "outer");
    const innerMerge = merge(dir, "inner");
    git(dir, "checkout", "-q", "main");
    commit(dir, "main 1");
    const outerMerge = merge(dir, "outer");
    const id = await collected(dir);

    const line = loadGraph(t.database.db, id).defaultLine(outerMerge);
    expect(new Set(line.at(-1)!.brought)).toEqual(new Set([innerMerge, i1, o1]));
    expect(line.at(-1)!.divergedAt).toEqual([base]);
  });

  it("stops where a shallow clone's history ends", async () => {
    const origin = repo("origin");
    commit(origin, "one");
    commit(origin, "two");
    const three = commit(origin, "three");
    const clone = join(t.workDir, "clone");
    git(t.workDir, "clone", "-q", "--depth", "2", pathToFileURL(origin).href, clone);
    const id = await collected(clone);
    expect(loadGraph(t.database.db, id).defaultLine(three).map((c) => c.sha)).toHaveLength(2);
  });

  it("is empty for a commit it doesn't know", async () => {
    const dir = repo("shop");
    commit(dir, "one");
    const id = await collected(dir);
    expect(loadGraph(t.database.db, id).defaultLine("0".repeat(40))).toEqual([]);
  });
});
