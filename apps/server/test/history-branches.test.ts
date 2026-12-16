import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbEdges, kbNodes } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { rebuildMilestones } from "../src/modules/intelligence/milestones";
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

function repo(name: string): string {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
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
function merge(dir: string, branch: string, message = `Merge branch '${branch}'`): string {
  git(dir, "merge", "-q", "--no-ff", "-m", message, branch);
  return git(dir, "rev-parse", "HEAD").trim();
}
async function collected(dir: string): Promise<string> {
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  roots.set(id, dir);
  service.start(id);
  await service.idle();
  return id;
}
interface Line {
  id: string;
  key: string;
  state: "merged" | "open";
  branch: string | null;
  ref: string | null;
  mergeSha: string | null;
  tip: string;
  commits: number;
  divergedAt: string[];
  partial: boolean;
}
function lines(id: string): Line[] {
  return t.database.db
    .select()
    .from(kbNodes)
    .where(and(eq(kbNodes.projectId, id), eq(kbNodes.kind, "branch_line")))
    .all()
    .map((node) => ({ id: node.id, key: node.key, ...(JSON.parse(node.attrs) as Omit<Line, "id" | "key">) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}
const edges = (id: string, kind: "integrates" | "diverged_from" | "part_of", toId?: string) =>
  t.database.db
    .select()
    .from(kbEdges)
    .where(and(eq(kbEdges.projectId, id), eq(kbEdges.kind, kind)))
    .all()
    .filter((e) => toId === undefined || e.toId === toId)
    .map((e) => [e.fromId, e.toId]);

describe("branch lines", () => {
  it("records what each merge integrated, its branch name and where it diverged", async () => {
    const dir = repo("shop");
    const base = commit(dir, "base");
    git(dir, "checkout", "-q", "-b", "login");
    const l1 = commit(dir, "l1");
    const l2 = commit(dir, "l2");
    git(dir, "checkout", "-q", "main");
    commit(dir, "main 1");
    const m = merge(dir, "login");
    const id = await collected(dir);

    const [line] = lines(id);
    expect(lines(id)).toHaveLength(1);
    expect(line).toMatchObject({ key: `merge:${m}`, state: "merged", branch: "login", ref: null, mergeSha: m, tip: l2, commits: 2, divergedAt: [base], partial: false });
    expect(edges(id, "integrates")).toEqual([[m, line!.id]]);
    expect(edges(id, "diverged_from")).toEqual([[line!.id, base]]);
    expect(edges(id, "part_of", line!.id).map(([from]) => from).sort()).toEqual([l1, l2].sort());
  });

  it("reads GitHub's merge message, and leaves the name empty when a message doesn't say", async () => {
    const dir = repo("shop");
    commit(dir, "base");
    for (const [branch, message] of [
      ["login-form", "Merge pull request #12 from ada/login-form"],
      ["misc", "Bring in the misc work"],
    ] as const) {
      git(dir, "checkout", "-q", "-b", branch);
      commit(dir, `${branch} work`);
      git(dir, "checkout", "-q", "main");
      merge(dir, branch, message);
    }
    const id = await collected(dir);
    expect(lines(id).map((l) => l.branch).sort()).toEqual(["login-form", null].sort());
  });

  it("lists current branches that aren't merged yet, once each, with how far ahead they are", async () => {
    const origin = repo("origin");
    const base = commit(origin, "base");
    const clone = join(t.workDir, "clone");
    git(t.workDir, "clone", "-q", pathToFileURL(origin).href, clone);
    git(clone, "config", "user.name", "Ada Lovelace");
    git(clone, "config", "user.email", "ada@example.com");
    git(clone, "checkout", "-q", "-b", "draft");
    commit(clone, "d1");
    const d2 = commit(clone, "d2");
    git(clone, "checkout", "-q", "-b", "done", "main");
    git(clone, "checkout", "-q", "main");
    // a branch whose remote twin points at the same commit
    git(clone, "checkout", "-q", "-b", "shared");
    const s1 = commit(clone, "s1");
    git(clone, "update-ref", "refs/remotes/origin/shared", s1);
    git(clone, "checkout", "-q", "main");
    const id = await collected(clone);

    expect(lines(id).map((l) => [l.key, l.state, l.branch, l.ref, l.tip, l.commits, l.divergedAt])).toEqual([
      ["ref:refs/heads/draft", "open", "draft", "refs/heads/draft", d2, 2, [base]],
      ["ref:refs/heads/shared", "open", "shared", "refs/heads/shared", s1, 1, [base]],
    ]);
  });

  it("survives a milestone rebuild, and keeps its ids when nothing changed", async () => {
    const dir = repo("shop");
    commit(dir, "base");
    git(dir, "checkout", "-q", "-b", "login");
    commit(dir, "l1");
    git(dir, "checkout", "-q", "main");
    const m = merge(dir, "login");
    const id = await collected(dir);
    const before = lines(id)[0]!;

    await rebuildMilestones(t.database.db, id, dir, m);
    expect(edges(id, "part_of", before.id)).toHaveLength(1);

    commit(dir, "more");
    service.start(id);
    await service.idle();
    expect(lines(id)[0]!.id).toBe(before.id);
  });
});
