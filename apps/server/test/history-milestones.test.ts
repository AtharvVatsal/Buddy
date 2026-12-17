import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbEdges, kbNodes } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;
let service: HistoryIngestService;
beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  service = new HistoryIngestService(t.database.db, () => dir);
});
afterEach(async () => {
  await service.shutdown();
  await t.close();
});

const DAY = 86_400;
const T0 = 1_750_000_000;
let n = 0;
/** One commit; `at` in seconds since the epoch (default: a minute after the previous one). */
let clock = T0;
function commit(message: string, files: Record<string, string> = {}, at?: number): string {
  clock = at ?? clock + 60;
  writeFiles(dir, { [`src/f${++n}.ts`]: `${n}\n`, ...files });
  git(dir, "add", "-A");
  dated(["commit", "-q", "-m", message]);
  return git(dir, "rev-parse", "HEAD").trim();
}
function dated(args: string[]) {
  const env = { GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` };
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
function mergeBranch(branch: string): string {
  clock += 60;
  dated(["merge", "-q", "--no-ff", "-m", `Merge branch '${branch}'`, branch]);
  return git(dir, "rev-parse", "HEAD").trim();
}
async function collect() {
  service.start(id);
  await service.idle();
}
interface Milestone {
  index: number;
  from: string;
  to: string;
  commits: number;
  lineCommits: number;
  ongoing: boolean;
  ends: { kind: string; name?: string; version?: string; days?: number; label: string }[];
  events: { merges: { sha: string; branch: string | null; commits: number }[]; mergeCount: number; newModules: { sha: string; module: string }[]; newModuleCount: number };
  modules: { module: string; commits: number }[];
  people: { name: string; commits: number }[];
}
function milestones(): (Milestone & { id: string; key: string })[] {
  return t.database.db
    .select()
    .from(kbNodes)
    .where(and(eq(kbNodes.projectId, id), eq(kbNodes.kind, "milestone")))
    .all()
    .map((node) => ({ id: node.id, key: node.key, ...(JSON.parse(node.attrs) as Milestone) }))
    .sort((a, b) => a.index - b.index);
}
const partOf = (milestoneId: string) =>
  t.database.db
    .select()
    .from(kbEdges)
    .where(and(eq(kbEdges.projectId, id), eq(kbEdges.kind, "part_of"), eq(kbEdges.toId, milestoneId)))
    .all()
    .map((e) => e.fromId);

describe("milestone candidates", () => {
  it("makes one ongoing candidate of a short burst of work without tags or versions", async () => {
    const a = commit("one");
    commit("two");
    const c = commit("three");
    await collect();
    const [m] = milestones();
    expect(milestones()).toHaveLength(1);
    expect(m).toMatchObject({ index: 1, from: a, to: c, commits: 3, lineCommits: 3, ongoing: true, ends: [] });
    expect(m!.key).toBe(`${a}..${c}`);
    expect(m!.people).toEqual([{ name: "Ada Lovelace", commits: 3 }]);
    expect(new Set(partOf(m!.id)).size).toBe(3);
  });

  it("ends a candidate at a tag, a version change or a new changelog version", async () => {
    commit("a", { "package.json": JSON.stringify({ name: "shop", version: "0.1.0" }) });
    const b = commit("b");
    git(dir, "tag", "v0.1");
    commit("c");
    const d = commit("release", { "package.json": JSON.stringify({ name: "shop", version: "0.2.0" }) });
    const e = commit("notes", { "CHANGELOG.md": "# Changelog\n\n## 0.3.0\n" });
    commit("f");
    await collect();

    const ms = milestones();
    expect(ms.map((m) => [m.to, m.ongoing])).toEqual([
      [b, false],
      [d, false],
      [e, false],
      [ms[3]!.to, true],
    ]);
    // the first commit's version (0.1.0) is where the project started, not an end
    expect(ms[0]!.ends).toEqual([{ kind: "tag", name: "v0.1", label: "observed" }]);
    expect(ms[1]!.ends).toEqual([{ kind: "version", version: "0.2.0", path: "package.json", label: "documented" }]);
    expect(ms[2]!.ends).toEqual([{ kind: "changelog", version: "0.3.0", path: "CHANGELOG.md", label: "documented" }]);
  });

  it("ends a candidate at a pause of 30 days or more, not a shorter one", async () => {
    commit("a", {}, T0);
    const b = commit("b", {}, T0 + 29 * DAY);
    const c = commit("c", {}, T0 + 29 * DAY + 31 * DAY);
    await collect();
    const ms = milestones();
    expect(ms.map((m) => [m.from, m.to])).toEqual([
      [ms[0]!.from, b],
      [c, c],
    ]);
    expect(ms[0]!.ends).toEqual([{ kind: "pause", days: 31, label: "observed" }]);
  });

  it("treats merges as events, not ends, and counts what they brought in", async () => {
    commit("base");
    for (const name of ["login", "cart", "search", "orders", "admin"]) {
      git(dir, "checkout", "-q", "-b", name);
      commit(`${name} 1`);
      commit(`${name} 2`);
      git(dir, "checkout", "-q", "main");
      mergeBranch(name);
    }
    await collect();
    const ms = milestones();
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ commits: 1 + 5 * 3, lineCommits: 6 });
    expect(ms[0]!.events.mergeCount).toBe(5);
    expect(ms[0]!.events.merges.map((m) => [m.branch, m.commits])).toEqual([
      ["login", 2],
      ["cart", 2],
      ["search", 2],
      ["orders", 2],
      ["admin", 2],
    ]);
    expect(partOf(ms[0]!.id)).toHaveLength(16);
  });

  it("counts a tag on a merged branch's commit at the merge that brought it in", async () => {
    commit("base");
    git(dir, "checkout", "-q", "-b", "release");
    commit("prepare");
    git(dir, "tag", "v1.0");
    git(dir, "checkout", "-q", "main");
    const merge = mergeBranch("release");
    commit("after");
    await collect();
    const ms = milestones();
    expect(ms[0]).toMatchObject({ to: merge, ends: [{ kind: "tag", name: "v1.0", label: "observed" }] });
  });

  it("records the first appearance of a new module as an event", async () => {
    commit("start");
    const web = commit("web app", { "apps/web/src/main.ts": "x\n" });
    commit("more web", { "apps/web/src/other.ts": "y\n" });
    await collect();
    expect(milestones()[0]!.events).toMatchObject({ newModules: [{ sha: web, module: "apps/web" }], newModuleCount: 1 });
    expect(milestones()[0]!.modules[0]).toEqual({ module: "src", commits: 3 });
  });

  it("rebuilds when a tag is added without new commits, and keeps the ids of unchanged candidates", async () => {
    commit("a");
    const b = commit("b");
    commit("c");
    await collect();
    expect(milestones()).toHaveLength(1);

    git(dir, "tag", "v1", b);
    await collect();
    const first = milestones();
    expect(first).toHaveLength(2);

    commit("d");
    await collect();
    const second = milestones();
    expect(second[0]!.id).toBe(first[0]!.id); // the closed candidate is unchanged
    expect(second[1]!.id).not.toBe(first[1]!.id); // the ongoing one grew
  });

  it("moves each commit's link to the candidate that holds it when a rebuild splits a candidate", async () => {
    const a = commit("a");
    const b = commit("b");
    const c = commit("c");
    await collect();
    git(dir, "tag", "v1", b);
    await collect();
    const [closed, ongoing] = milestones();
    const partOf = t.database.db
      .select({ from: kbEdges.fromId, to: kbEdges.toId })
      .from(kbEdges)
      .where(and(eq(kbEdges.projectId, id), eq(kbEdges.kind, "part_of")))
      .all()
      .filter((e) => [closed!.id, ongoing!.id].includes(e.to) || [a, b, c].includes(e.from));
    expect(partOf.sort((x, y) => (x.from < y.from ? -1 : 1))).toEqual(
      [
        { from: a, to: closed!.id },
        { from: b, to: closed!.id },
        { from: c, to: ongoing!.id },
      ].sort((x, y) => (x.from < y.from ? -1 : 1)),
    );
  });

  it("makes no candidates when there is no default branch", async () => {
    commit("a");
    git(dir, "checkout", "-q", "--detach");
    git(dir, "branch", "-q", "-m", "main", "feature");
    await collect();
    expect(milestones()).toEqual([]);
  });
});
