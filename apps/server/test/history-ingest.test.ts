import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbCommitFiles, kbCommitParents, kbCommits, kbIdentities, kbMergeConflicts, kbRefEvents, kbRefs, kbSnapshots } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let service: HistoryIngestService;
const roots = new Map<string, string>();
beforeEach(async () => {
  t = await createTestApp();
  roots.clear();
  service = new HistoryIngestService(t.database.db, (id) => roots.get(id)!, { batchSize: 2 });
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
function commit(dir: string, message: string, files: Record<string, string> = {}): string {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD").trim();
}
async function project(dir: string): Promise<string> {
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  const id = res.json().id as string;
  roots.set(id, dir);
  return id;
}
async function collect(id: string) {
  service.start(id);
  await service.idle();
  return latest(id);
}
const db = () => t.database.db;
// two runs can start in the same millisecond: the one stored last is the later one
const latest = (id: string) => db().select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).orderBy(desc(kbSnapshots.startedAt), desc(sql`rowid`)).limit(1).get()!;
const commits = (id: string) => db().select().from(kbCommits).where(eq(kbCommits.projectId, id)).all();
const refs = (id: string) => db().select().from(kbRefs).where(eq(kbRefs.projectId, id)).all();
const events = (id: string) => db().select().from(kbRefEvents).where(eq(kbRefEvents.projectId, id)).orderBy(sql`rowid`).all();

describe("collecting a repository's history", () => {
  it("stores commits, parents, files, people and refs, and records the run", async () => {
    const dir = repo("shop");
    const a = commit(dir, "Start", { "a.ts": "a\n" });
    const b = commit(dir, "Add orders\n\nOrders need a table.", { "orders.ts": "o\n" });
    const c = commit(dir, "Fix orders", { "orders.ts": "o\np\n" });
    const id = await project(dir);

    const snap = await collect(id);
    expect(snap).toMatchObject({ status: "completed", head: c, isShallow: false, commitsAdded: 3, refsSeen: 1, error: null });
    expect(snap.finishedAt).not.toBeNull();
    expect(snap.refsDigest).toMatch(/^[0-9a-f]{64}$/);

    const byShas = new Map(commits(id).map((x) => [x.sha, x]));
    expect([...byShas.keys()].sort()).toEqual([a, b, c].sort());
    expect(byShas.get(b)).toMatchObject({ subject: "Add orders", body: "Orders need a table.", parentCount: 1, isMerge: false, reachable: true, firstSeenSnapshotId: snap.id });
    const ident = db().select().from(kbIdentities).where(eq(kbIdentities.projectId, id)).all();
    expect(ident).toEqual([expect.objectContaining({ name: "Ada Lovelace", email: "ada@example.com" })]);
    expect(byShas.get(b)!.authorIdentityId).toBe(ident[0]!.id);
    expect(db().select().from(kbCommitParents).where(and(eq(kbCommitParents.projectId, id), eq(kbCommitParents.childSha, c))).all()).toEqual([{ projectId: id, childSha: c, parentSha: b, position: 0 }]);
    expect(db().select().from(kbCommitFiles).where(and(eq(kbCommitFiles.projectId, id), eq(kbCommitFiles.sha, c))).all()).toEqual([
      { projectId: id, sha: c, path: "orders.ts", changeKind: "M", oldPath: null, added: 1, removed: 0 },
    ]);
    expect(refs(id)).toEqual([expect.objectContaining({ name: "refs/heads/main", kind: "branch", tipSha: c, deleted: false, firstSeenSnapshotId: snap.id, lastSeenSnapshotId: snap.id })]);
    expect(events(id)).toEqual([expect.objectContaining({ refName: "refs/heads/main", kind: "created", oldSha: null, newSha: c, snapshotId: snap.id })]);
  });

  it("reports how long each stage took, and only the stages that ran", async () => {
    const dir = repo("shop");
    commit(dir, "Start", { "a.ts": "a\n", "README.md": "# Shop\n" });
    commit(dir, "More", { "a.ts": "b\n" });
    const stages: { stage: string; ms: number; count?: number }[] = [];
    await service.shutdown();
    service = new HistoryIngestService(t.database.db, (id) => roots.get(id)!, { batchSize: 2, onStage: (_id, s) => stages.push(s) });
    const id = await project(dir);
    await collect(id);
    expect(stages.map((s) => s.stage)).toEqual(["refs", "commits", "conflicts", "people", "ref events", "co-change", "relations", "milestones", "branch lines", "docs"]);
    expect(stages.every((s) => Number.isFinite(s.ms) && s.ms >= 0)).toBe(true);
    expect(stages.find((s) => s.stage === "commits")!.count).toBe(2);
    expect(stages.find((s) => s.stage === "refs")!.count).toBe(1);

    stages.length = 0;
    await collect(id); // nothing new: derived data isn't rebuilt
    expect(stages.map((s) => s.stage)).toEqual(["refs", "commits", "conflicts", "people", "ref events", "docs"]);
    expect(stages.find((s) => s.stage === "commits")!.count).toBe(0);
  });

  it("adds only what is new on the next run, and tells a fast-forward from a rewrite", async () => {
    const dir = repo("shop");
    const a = commit(dir, "Start", { "a.ts": "a\n" });
    const id = await project(dir);
    await collect(id);

    const quiet = await collect(id);
    expect(quiet).toMatchObject({ status: "completed", commitsAdded: 0 });
    expect(events(id)).toHaveLength(1);

    const b = commit(dir, "Next", { "b.ts": "b\n" });
    const forward = await collect(id);
    expect(forward.commitsAdded).toBe(1);
    expect(events(id).at(-1)).toMatchObject({ kind: "fast_forward", oldSha: a, newSha: b, snapshotId: forward.id });

    git(dir, "commit", "-q", "--amend", "-m", "Next, reworded");
    const b2 = git(dir, "rev-parse", "HEAD").trim();
    const rewrite = await collect(id);
    expect(rewrite.commitsAdded).toBe(1);
    expect(events(id).at(-1)).toMatchObject({ kind: "rewritten", oldSha: b, newSha: b2 });
    const byShas = new Map(commits(id).map((x) => [x.sha, x]));
    expect(byShas.get(b)).toMatchObject({ reachable: false }); // kept, not deleted
    expect(byShas.get(b2)).toMatchObject({ reachable: true });
  });

  it("follows branches, merges and tags, and marks a deleted branch and its commits without removing them", async () => {
    const dir = repo("shop");
    commit(dir, "base", { "a.ts": "a\n" });
    git(dir, "checkout", "-q", "-b", "feature");
    const feature = commit(dir, "feature", { "f.ts": "f\n" });
    git(dir, "checkout", "-q", "main");
    commit(dir, "main", { "m.ts": "m\n" });
    git(dir, "merge", "-q", "--no-ff", "-m", "Merge feature", "feature");
    const merge = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "tag", "-a", "v1", "-m", "release");
    git(dir, "checkout", "-q", "-b", "spike");
    const spike = commit(dir, "spike", { "s.ts": "s\n" });
    git(dir, "checkout", "-q", "main");
    const id = await project(dir);

    const first = await collect(id);
    expect(first.refsSeen).toBe(4);
    expect(commits(id).find((x) => x.sha === merge)).toMatchObject({ isMerge: true, parentCount: 2 });
    expect(refs(id).find((r) => r.name === "refs/tags/v1")).toMatchObject({ kind: "tag", tipSha: merge });

    git(dir, "branch", "-q", "-D", "spike");
    git(dir, "branch", "-q", "-d", "feature");
    const after = await collect(id);
    expect(refs(id).find((r) => r.name === "refs/heads/spike")).toMatchObject({ deleted: true, lastSeenSnapshotId: first.id });
    expect(events(id).filter((e) => e.snapshotId === after.id).map((e) => [e.refName, e.kind]).sort()).toEqual([
      ["refs/heads/feature", "deleted"],
      ["refs/heads/spike", "deleted"],
    ]);
    const byShas = new Map(commits(id).map((x) => [x.sha, x]));
    expect(byShas.get(spike)).toMatchObject({ reachable: false });
    expect(byShas.get(feature)).toMatchObject({ reachable: true }); // still reachable through the merge
  });

  it("never records a secret-looking file name, and blanks credentials in commit messages", async () => {
    const dir = repo("shop");
    const token = `ghp_${"a1B2".repeat(9)}`;
    const c = commit(dir, `Add config\n\nDeploy with ${token}\npassword=hunter2hunter2`, { ".env": "X=1\n", "config/id_rsa": "key\n", "src/a.ts": "a\n", ".env.example": "X=\n" });
    const id = await project(dir);
    await collect(id);
    const files = db().select().from(kbCommitFiles).where(and(eq(kbCommitFiles.projectId, id), eq(kbCommitFiles.sha, c))).all();
    expect(files.map((f) => f.path).sort()).toEqual([".env.example", "src/a.ts"]);
    const stored = commits(id).find((x) => x.sha === c)!;
    expect(`${stored.subject}\n${stored.body}`).not.toContain(token);
    expect(stored.body).not.toContain("hunter2hunter2");
    expect(stored.body).toContain("[redacted]");
  });

  it("removes secret-looking names and credentials that an older Buddy stored", async () => {
    const dir = repo("shop");
    const token = `ghp_${"a1B2".repeat(9)}`;
    const c = commit(dir, "Start", { "src/a.ts": "a\n" });
    const id = await project(dir);
    await collect(id);
    // as an older Buddy left it
    db().insert(kbCommitFiles).values({ projectId: id, sha: c, path: "secrets/.env", changeKind: "A", oldPath: null, added: 1, removed: 0 }).run();
    db().update(kbCommits).set({ body: `uses ${token}` }).where(eq(kbCommits.sha, c)).run();
    db().update(kbSnapshots).set({ derivedVersion: 4 }).where(eq(kbSnapshots.projectId, id)).run();
    await collect(id);
    expect(db().select().from(kbCommitFiles).where(eq(kbCommitFiles.projectId, id)).all().map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(commits(id)[0]!.body).toBe("uses [redacted]");
  });

  it("is not confused by a detached HEAD or by branch names that look like paths", async () => {
    const dir = repo("shop");
    const a = commit(dir, "a", { "a.ts": "a\n" });
    git(dir, "checkout", "-q", "-b", "feature/login/v2");
    const b = commit(dir, "b", { "b.ts": "b\n" });
    git(dir, "checkout", "-q", "--detach", a);
    const id = await project(dir);

    const snap = await collect(id);
    expect(snap).toMatchObject({ status: "completed", head: a, commitsAdded: 2 });
    expect(refs(id).map((r) => [r.name, r.tipSha]).sort()).toEqual([
      ["refs/heads/feature/login/v2", b],
      ["refs/heads/main", a],
    ]);

    git(dir, "checkout", "-q", "feature/login/v2");
    const c = commit(dir, "c", { "c.ts": "c\n" });
    await collect(id);
    expect(events(id).at(-1)).toMatchObject({ refName: "refs/heads/feature/login/v2", kind: "fast_forward", oldSha: b, newSha: c });
  });

  it("says when a clone is shallow", async () => {
    const origin = repo("origin");
    commit(origin, "one", { "a.ts": "a\n" });
    const two = commit(origin, "two", { "b.ts": "b\n" });
    const clone = join(t.workDir, "clone");
    git(t.workDir, "clone", "-q", "--depth", "1", pathToFileURL(origin).href, clone);
    const id = await project(clone);

    const snap = await collect(id);
    expect(snap).toMatchObject({ status: "completed", isShallow: true, commitsAdded: 1 });
    expect(commits(id)).toEqual([expect.objectContaining({ sha: two, parentCount: 0 })]);
    expect(refs(id).map((r) => r.name).sort()).toEqual(["refs/heads/main", "refs/remotes/origin/main"]);
  });

  it("handles a repository with no commits, and records why a folder can't be read", async () => {
    const empty = repo("empty");
    const e = await project(empty);
    expect(await collect(e)).toMatchObject({ status: "completed", head: null, commitsAdded: 0, refsSeen: 0 });

    const plain = join(t.workDir, "plain");
    writeFiles(plain, { "a.txt": "a" });
    const p = await project(plain);
    const failed = await collect(p);
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed.error).toMatch(/not a Git repository/);
  });
});

describe("merge conflicts", () => {
  /** main and side both change f.txt; the merge resolves it. Returns the merge's sha. */
  function conflictedMerge(dir: string): string {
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
    return git(dir, "rev-parse", "HEAD").trim();
  }
  const conflicts = (id: string) => db().select().from(kbMergeConflicts).where(eq(kbMergeConflicts.projectId, id)).all();
  const checked = (id: string, sha: string) => commits(id).find((c) => c.sha === sha)!.mergeConflictsChecked;

  it("records the files a merge had to resolve", async () => {
    const dir = repo("shop");
    const merge = conflictedMerge(dir);
    const id = await project(dir);
    await collect(id);
    expect(conflicts(id)).toEqual([{ projectId: id, sha: merge, path: "f.txt" }]);
    expect(checked(id, merge)).toBe(true);
  });

  it("leaves a merge unchecked when its conflicts can't be read, and reads them on a later run", async () => {
    const dir = repo("shop");
    const merge = conflictedMerge(dir);
    const id = await project(dir);
    const failing = new HistoryIngestService(db(), () => dir, { readMergeConflicts: async () => ({ ok: false, reason: "failed", detail: "boom" }) });
    failing.start(id);
    await failing.idle();
    expect(latest(id)).toMatchObject({ status: "completed" });
    expect(checked(id, merge)).toBe(false);
    expect(conflicts(id)).toEqual([]);

    await collect(id);
    expect(checked(id, merge)).toBe(true);
    expect(conflicts(id)).toHaveLength(1);
  });

  it("doesn't try with a Git older than 2.36", async () => {
    const dir = repo("shop");
    const merge = conflictedMerge(dir);
    const id = await project(dir);
    let tried = false;
    const old = new HistoryIngestService(db(), () => dir, {
      gitVersion: async () => ({ ok: true, value: "git version 2.30.2" }),
      readMergeConflicts: async () => {
        tried = true;
        return { ok: true, value: new Map() };
      },
    });
    old.start(id);
    await old.idle();
    expect(latest(id)).toMatchObject({ status: "completed" });
    expect(tried).toBe(false);
    expect(checked(id, merge)).toBe(false);
  });
});

describe("interruptions and overlapping runs", () => {
  it("picks up where an interrupted run stopped, without duplicating anything", async () => {
    const dir = repo("shop");
    for (let n = 0; n < 5; n++) commit(dir, `commit ${n}`, { [`f${n}.ts`]: `${n}\n` });
    const id = await project(dir);
    await collect(id);
    // as if the run had stopped after storing only some commits
    const all = commits(id);
    for (const c of all.slice(0, 3)) db().delete(kbCommits).where(eq(kbCommits.id, c.id)).run();
    db().insert(kbSnapshots).values({ id: "stuck", projectId: id, status: "running", startedAt: Date.now() }).run();

    service.recoverInterrupted();
    expect(db().select().from(kbSnapshots).where(eq(kbSnapshots.id, "stuck")).get()).toMatchObject({ status: "interrupted" });

    const resumed = await collect(id);
    expect(resumed.commitsAdded).toBe(3);
    expect(commits(id)).toHaveLength(5);
  });

  it("runs once at a time per project, and runs again afterwards if asked during a run", async () => {
    const dir = repo("shop");
    commit(dir, "one", { "a.ts": "a\n" });
    const id = await project(dir);
    const first = service.start(id);
    expect(service.isRunning(id)).toBe(true);
    expect(service.start(id)).toBe(first); // the running one, plus a follow-up run
    await service.idle();
    const snaps = db().select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).all();
    expect(snaps.map((s) => s.status)).toEqual(["completed", "completed"]);
  });

  it("leaves nothing behind when the project is removed during a run", async () => {
    const dir = repo("shop");
    for (let n = 0; n < 6; n++) commit(dir, `commit ${n}`, { [`f${n}.ts`]: `${n}\n` });
    const id = await project(dir);
    service.start(id);
    service.cancel(id);
    await t.call({ method: "DELETE", url: `/api/projects/${id}` });
    await service.idle();
    expect(commits(id)).toEqual([]);
    expect(db().select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).all()).toEqual([]);
  });

  it("reads a history of hundreds of commits in batches, answering other requests meanwhile", async () => {
    const dir = repo("big");
    // fast-import builds 300 commits in one go
    const lines: string[] = [];
    for (let n = 1; n <= 300; n++) {
      const data = `${n}\n`;
      const msg = `commit ${n}`;
      lines.push("commit refs/heads/main", `mark :${n}`, `committer Ada Lovelace <ada@example.com> ${1_700_000_000 + n} +0000`, `data ${Buffer.byteLength(msg)}`, msg);
      if (n > 1) lines.push(`from :${n - 1}`);
      lines.push(`M 100644 inline f${n % 20}.txt`, `data ${Buffer.byteLength(data)}`, data, "");
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: lines.join("\n") });
    const id = await project(dir);
    const big = new HistoryIngestService(db(), () => dir, { batchSize: 64 });
    big.start(id);
    // the run gives way between batches: other requests are answered while it is still going
    const health = await t.call("/api/health");
    expect(health.statusCode).toBe(200);
    expect(big.isRunning(id)).toBe(true);
    await big.idle();
    expect(latest(id)).toMatchObject({ status: "completed", commitsAdded: 300 });
    expect(commits(id)).toHaveLength(300);
  });
});
