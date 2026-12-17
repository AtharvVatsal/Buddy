import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbEdges, kbNodes, kbSnapshots } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { classifyMessage, rebuildRelations } from "../src/modules/intelligence/relations";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

describe("what a commit message says it fixes or reverts", () => {
  it("knows conventional fix commits, issue keywords, Fixes: trailers and reverts", () => {
    expect(classifyMessage("fix(cart): round prices", "")).toEqual({ rules: ["conventional"], issues: [], fixes: [], reverts: null });
    expect(classifyMessage("fix!: drop the old API", "")).toMatchObject({ rules: ["conventional"] });
    expect(classifyMessage("Handle empty carts", "Fixes #12 and closes acme/shop#7.\nResolves #12.")).toEqual({ rules: ["keyword"], issues: ["#12", "acme/shop#7"], fixes: [], reverts: null });
    expect(classifyMessage("Correct the rounding", "Fixes: 1a2b3c4d5e6f (\"Add prices\")")).toEqual({ rules: ["trailer"], issues: [], fixes: ["1a2b3c4d5e6f"], reverts: null });
    expect(classifyMessage('Revert "Add prices"', "This reverts commit 0123456789abcdef0123456789abcdef01234567.")).toEqual({
      rules: ["revert"],
      issues: [],
      fixes: [],
      reverts: "0123456789abcdef0123456789abcdef01234567",
    });
    expect(classifyMessage("fix: typo", "Fixes #3")).toMatchObject({ rules: ["conventional", "keyword"], issues: ["#3"] });
  });

  it("is not fooled by words that only look like fixes", () => {
    for (const [subject, body] of [
      ["Add a prefix option", ""],
      ["Fixture data for tests", ""],
      ["Explain how fixes are reviewed", "We fix things carefully."],
      ["Refactor: suffix handling", "issue #4 is related"],
      ["Mention that fix: is a prefix", ""],
    ]) {
      expect(classifyMessage(subject!, body!), subject).toEqual({ rules: [], issues: [], fixes: [], reverts: null });
    }
  });
});

describe("fix and revert relationships in a repository", () => {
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

  let n = 0;
  function commit(message: string): string {
    writeFiles(dir, { [`f${++n}.txt`]: `${n}\n` });
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
    return git(dir, "rev-parse", "HEAD").trim();
  }
  function revert(sha: string): string {
    git(dir, "revert", "--no-edit", sha);
    return git(dir, "rev-parse", "HEAD").trim();
  }
  async function collect() {
    service.start(id);
    await service.idle();
  }
  const fixNodes = () => t.database.db.select().from(kbNodes).where(and(eq(kbNodes.projectId, id), eq(kbNodes.kind, "fix"))).all();
  const edges = (kind: "fixes" | "reverts") =>
    t.database.db
      .select()
      .from(kbEdges)
      .where(and(eq(kbEdges.projectId, id), eq(kbEdges.kind, kind)))
      .all()
      .map((e) => [e.fromId, e.toId]);

  it("records fix commits with how they were recognised, and links what they name", async () => {
    const add = commit("Add prices");
    const fix = commit(`Correct the rounding\n\nFixes: ${add.slice(0, 10)} ("Add prices")\nCloses #9`);
    const plain = commit("Add a cart");
    const undo = revert(plain);
    const redo = revert(undo);
    await collect();

    const byKey = new Map(fixNodes().map((node) => [node.key, node]));
    expect([...byKey.keys()].sort()).toEqual([fix, undo, redo].sort());
    expect(byKey.get(fix)).toMatchObject({ origin: "observed" });
    expect(JSON.parse(byKey.get(fix)!.attrs)).toEqual({ sha: fix, rules: ["keyword", "trailer"], issues: ["#9"], unresolved: [], label: "documented" });
    expect(edges("fixes")).toEqual([[fix, add]]);
    expect(edges("reverts").sort()).toEqual([
      [redo, undo],
      [undo, plain],
    ].sort());
  });

  it("keeps a sha Buddy doesn't have (or can't tell apart) as unresolved instead of guessing", async () => {
    const fix = commit("fix: rounding\n\nFixes: deadbeef00 (\"something old\")");
    await collect();
    expect(JSON.parse(fixNodes().find((x) => x.key === fix)!.attrs)).toMatchObject({ unresolved: ["deadbeef00"] });
    expect(edges("fixes")).toEqual([]);
  });

  it("rebuilds instead of piling up, and forgets commits no branch reaches any more", async () => {
    commit("Add prices");
    commit("fix: rounding");
    await collect();
    await collect();
    expect(fixNodes()).toHaveLength(1);
    expect(await rebuildRelations(t.database.db, id)).toEqual({ fixes: 1, links: 0 });

    git(dir, "reset", "-q", "--hard", "HEAD~1");
    await collect();
    expect(fixNodes()).toEqual([]);
  });

  it("builds the relationships for a history collected by an older Buddy, even with no new commits", async () => {
    commit("fix: rounding");
    await collect();
    // as left by a Buddy that didn't derive fixes yet
    t.database.db.delete(kbNodes).where(eq(kbNodes.projectId, id)).run();
    t.database.db.update(kbSnapshots).set({ derivedVersion: 0 }).where(eq(kbSnapshots.projectId, id)).run();
    await collect();
    expect(fixNodes()).toHaveLength(1);
    // and a run after that, with nothing new, leaves it alone
    t.database.db.delete(kbNodes).where(eq(kbNodes.projectId, id)).run();
    await collect();
    expect(fixNodes()).toEqual([]);
  });

  it("lets other work run while it rebuilds, and updates a fix whose target appeared later", async () => {
    const fix = commit("fix: rounding\n\nFixes: deadbeef00");
    commit("fix: tax");
    await collect();
    let settled = false;
    let ranDuring = false;
    // queued before the rebuild starts, so it runs at the rebuild's first yield (or after it, if it never yields)
    setImmediate(() => (ranDuring = !settled));
    const rebuilt = rebuildRelations(t.database.db, id, Date.now, { commitsPerStep: 1 }).then((r) => {
      settled = true;
      return r;
    });
    expect(await rebuilt).toEqual({ fixes: 2, links: 0 });
    expect(ranDuring).toBe(true);
    expect(JSON.parse(fixNodes().find((x) => x.key === fix)!.attrs)).toMatchObject({ unresolved: ["deadbeef00"] });
  });

  it("gives each fix node the same id every time, so later references survive a rebuild", async () => {
    commit("fix: rounding");
    await collect();
    const before = fixNodes()[0]!.id;
    await rebuildRelations(t.database.db, id);
    expect(fixNodes()[0]!.id).toBe(before);
  });
});
