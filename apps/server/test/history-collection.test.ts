import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { kbCommits, kbMergeConflicts, kbSnapshots } from "@buddy/database";
import type { IntelligenceState } from "@buddy/shared";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

const apps: TestApp[] = [];
const extraDirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
  for (const d of extraDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
async function app(overrides: Parameters<typeof createTestApp>[0] = {}) {
  const a = await createTestApp(overrides);
  apps.push(a);
  return a;
}

function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}
function commit(dir: string, message: string, files: Record<string, string> = {}): string {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD").trim();
}
async function addProject(t: TestApp, dir: string): Promise<string> {
  return (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
}
async function state(t: TestApp, id: string): Promise<IntelligenceState> {
  return (await t.call(`/api/projects/${id}/intelligence`)).json();
}
/** Waits until the latest run has finished, and returns the state then. */
async function settled(t: TestApp, id: string, runs = 1): Promise<IntelligenceState> {
  let s!: IntelligenceState;
  await vi.waitFor(
    async () => {
      s = await state(t, id);
      expect(s.collection.lastRun?.status ?? "none").not.toMatch(/running|none/);
      expect(t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).all().length).toBeGreaterThanOrEqual(runs);
    },
    { timeout: 10_000, interval: 50 },
  );
  return s;
}
const enable = (t: TestApp, id: string, body: object = { enabled: true }) => t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: body });

describe("when the history is collected", () => {
  it("collects as soon as it is switched on, and reports the run and what it covers", async () => {
    const t = await app();
    const dir = repo(join(t.workDir, "shop"));
    commit(dir, "Start", { "a.ts": "a\n" });
    const head = commit(dir, "Next", { "b.ts": "b\n" });
    git(dir, "tag", "v1");
    const id = await addProject(t, dir);

    const before = await state(t, id);
    expect(before.collection).toEqual({ lastRun: null, coverage: null, limits: [] });

    expect((await enable(t, id)).statusCode).toBe(200);
    const s = await settled(t, id);
    expect(s.collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 2, error: null });
    expect(s.collection.lastRun!.finishedAt).not.toBeNull();
    expect(s.collection.coverage).toMatchObject({ commits: 2, unreachableCommits: 0, merges: 0, mergesUnchecked: 0, people: 1, bots: 0, branches: 1, remoteBranches: 0, tags: 1, shallow: false, head });
    expect(s.collection.limits).toEqual([
      "Only commits that a branch or tag reaches are read: stashes, and commits dropped before Buddy first looked, aren't included.",
      "Merge commits are recorded without file changes of their own.",
      "Files with secret-looking names (.env, keys, certificates) are never recorded, and keys, tokens and passwords in commit messages are blanked.",
      "Files that change together are counted from commits touching at most 50 files, and only pairs seen in at least 2 commits; renamed files aren't followed.",
      "Milestones are candidates cut by rules (tags, version changes, changelog versions, pauses of 30 days or more), not confirmed releases.",
      "Fixes and reverts are only what commit messages state (fix: subjects, fixes/closes/resolves #n, Fixes: trailers, Git's revert message).",
    ]);
  });

  it("states the limits of a shallow clone and of remote branches", async () => {
    const t = await app();
    const origin = repo(join(t.workDir, "origin"));
    commit(origin, "one");
    commit(origin, "two");
    const clone = join(t.workDir, "clone");
    git(t.workDir, "clone", "-q", "--depth", "1", pathToFileURL(origin).href, clone);
    const id = await addProject(t, clone);
    await enable(t, id);
    const s = await settled(t, id);
    expect(s.collection.coverage).toMatchObject({ commits: 1, shallow: true, remoteBranches: 1 });
    expect(s.collection.limits).toEqual(
      expect.arrayContaining([
        "This is a shallow clone: commits older than the ones it contains aren't available.",
        "Remote branches are as of the last fetch: Buddy never fetches.",
      ]),
    );
  });

  it("does not collect while paused, and collects when unpaused", async () => {
    const t = await app();
    const dir = repo(join(t.workDir, "shop"));
    commit(dir, "Start");
    const id = await addProject(t, dir);
    await enable(t, id, { enabled: true, collectionPaused: true });
    await new Promise((r) => setTimeout(r, 300));
    expect((await state(t, id)).collection.lastRun).toBeNull();

    await enable(t, id, { collectionPaused: false });
    expect((await settled(t, id)).collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 1 });
  });

  it("collects on demand only when collection is on and not paused", async () => {
    const t = await app();
    const dir = repo(join(t.workDir, "shop"));
    commit(dir, "Start");
    const id = await addProject(t, dir);

    const off = await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    expect(off.statusCode).toBe(409);
    expect(off.json().error.message).toMatch(/Turn knowledge collection on/);

    await enable(t, id);
    await settled(t, id);
    commit(dir, "More");
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    expect(res.statusCode).toBe(202);
    const s = await settled(t, id, 2);
    expect(s.collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 1 });
    expect(s.collection.coverage!.commits).toBe(2);

    await enable(t, id, { collectionPaused: true });
    const paused = await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    expect(paused.statusCode).toBe(409);
    expect(paused.json().error.message).toMatch(/paused/);

    expect((await t.call({ method: "POST", url: `/api/projects/does-not-exist/intelligence/collect` })).statusCode).toBe(404);
  });

  it("records merge conflicts, and says for how many merges they couldn't be read", async () => {
    const t = await app();
    const dir = repo(join(t.workDir, "shop"));
    commit(dir, "base", { "f.txt": "a\n" });
    git(dir, "checkout", "-q", "-b", "side");
    commit(dir, "side", { "f.txt": "side\n" });
    git(dir, "checkout", "-q", "main");
    commit(dir, "main", { "f.txt": "main\n" });
    try {
      git(dir, "merge", "-q", "--no-edit", "side");
    } catch {
      // the conflict is the point
    }
    writeFiles(dir, { "f.txt": "both\n" });
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-edit");
    const id = await addProject(t, dir);
    await enable(t, id);

    const s = await settled(t, id);
    expect(s.collection.coverage).toMatchObject({ merges: 1, mergesUnchecked: 0 });
    expect(t.database.db.select().from(kbMergeConflicts).where(eq(kbMergeConflicts.projectId, id)).all().map((c) => c.path)).toEqual(["f.txt"]);

    // as if Git had been too old to read them
    t.database.db.update(kbCommits).set({ mergeConflictsChecked: false }).where(eq(kbCommits.projectId, id)).run();
    const after = await state(t, id);
    expect(after.collection.coverage).toMatchObject({ merges: 1, mergesUnchecked: 1 });
    expect(after.collection.limits).toContain("For 1 merge, the files it had to resolve couldn't be read: that needs Git 2.36 or newer.");
  });

  it("says why a folder that isn't a Git repository can't be collected", async () => {
    const t = await app();
    const dir = join(t.workDir, "plain");
    writeFiles(dir, { "a.txt": "a" });
    const id = await addProject(t, dir);
    await enable(t, id);
    const s = await settled(t, id);
    expect(s.collection.lastRun).toMatchObject({ status: "failed", error: "This folder is not a Git repository." });
    expect(s.collection.coverage).toBeNull();
  });

  it("removes the project's history with the project, even during a run", async () => {
    const t = await app();
    const dir = repo(join(t.workDir, "shop"));
    for (let n = 0; n < 5; n++) commit(dir, `c${n}`, { [`f${n}.ts`]: `${n}\n` });
    const id = await addProject(t, dir);
    await enable(t, id);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}` })).statusCode).toBe(204);
    await new Promise((r) => setTimeout(r, 500));
    expect(t.database.db.select().from(kbCommits).where(eq(kbCommits.projectId, id)).all()).toEqual([]);
    expect(t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).all()).toEqual([]);
  });

  it("catches up when Buddy starts", async () => {
    const shared = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-restart-")));
    extraDirs.push(shared);
    const dbFile = join(shared, "buddy.db");
    const dir = repo(join(shared, "shop"));
    commit(dir, "Start");

    const first = await app({ dbFile });
    const id = await addProject(first, dir);
    await enable(first, id);
    await settled(first, id);
    await first.close();
    apps.splice(apps.indexOf(first), 1);

    commit(dir, "While Buddy was closed");
    const second = await app({ dbFile });
    const s = await settled(second, id, 2);
    expect(s.collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 1 });
    expect(s.collection.coverage!.commits).toBe(2);
  });
});
