import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbEdges } from "@buddy/database";
import { MAX_COCHANGE_FILES, rebuildCoChange } from "../src/modules/intelligence/cochange";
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

let n = 0;
/** Changes each named file (new content every time) in one commit. */
function touch(message: string, ...paths: string[]) {
  writeFiles(dir, Object.fromEntries(paths.map((p) => [p, `${++n}\n`])));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}
async function collect() {
  service.start(id);
  await service.idle();
}
/** "a.ts + b.ts" → weight */
function pairs(): Record<string, number> {
  const rows = t.database.db
    .select()
    .from(kbEdges)
    .where(and(eq(kbEdges.projectId, id), eq(kbEdges.kind, "co_change")))
    .all();
  for (const r of rows) {
    expect(r).toMatchObject({ fromType: "file", toType: "file", origin: "observed" });
    expect(r.fromId < r.toId).toBe(true);
  }
  return Object.fromEntries(rows.map((r) => [`${r.fromId} + ${r.toId}`, r.weight!]));
}

describe("files that change together", () => {
  it("counts files changed together in at least two commits", async () => {
    touch("one", "a.ts", "b.ts");
    touch("two", "a.ts", "b.ts");
    touch("three", "a.ts", "c.ts");
    await collect();
    expect(pairs()).toEqual({ "a.ts + b.ts": 2 });
  });

  it("ignores merges, unreachable commits and commits touching more than 50 files", async () => {
    touch("base", "a.ts", "b.ts");
    touch("again", "a.ts", "b.ts");
    // a bulk change: every file in one commit, twice
    const many = Array.from({ length: MAX_COCHANGE_FILES + 10 }, (_, i) => `bulk/f${i}.ts`);
    touch("reformat", "x.ts", "y.ts", ...many);
    touch("reformat again", "x.ts", "y.ts", ...many);
    // two commits on a branch that is deleted after it was collected
    git(dir, "checkout", "-q", "-b", "spike");
    touch("spike 1", "p.ts", "q.ts");
    touch("spike 2", "p.ts", "q.ts");
    git(dir, "checkout", "-q", "main");
    // a merge that brings c.ts and d.ts together (each changed on its own side), twice
    for (const round of [1, 2]) {
      git(dir, "checkout", "-q", "-b", `side${round}`);
      touch(`side ${round}`, "c.ts");
      git(dir, "checkout", "-q", "main");
      touch(`main ${round}`, "d.ts");
      git(dir, "merge", "-q", "--no-edit", `side${round}`);
    }
    await collect();
    expect(pairs()).toMatchObject({ "p.ts + q.ts": 2 });

    git(dir, "branch", "-q", "-D", "spike");
    await collect();
    expect(pairs()).toEqual({ "a.ts + b.ts": 2 });
  });

  it("rebuilds instead of adding up on every run", async () => {
    touch("one", "a.ts", "b.ts");
    touch("two", "a.ts", "b.ts");
    await collect();
    await collect();
    expect(pairs()).toEqual({ "a.ts + b.ts": 2 });
    expect(await rebuildCoChange(t.database.db, id)).toMatchObject({ pairs: 1 });
    expect(pairs()).toEqual({ "a.ts + b.ts": 2 });

    touch("three", "a.ts", "b.ts");
    await collect();
    expect(pairs()).toEqual({ "a.ts + b.ts": 3 });
  });

  it("lets other work run while it rebuilds, a few commits at a time", async () => {
    touch("one", "a.ts", "b.ts");
    touch("two", "a.ts", "b.ts");
    touch("three", "c.ts", "d.ts");
    await collect();
    let settled = false;
    let ranDuring = false;
    // queued before the rebuild starts, so it runs at the rebuild's first yield (or after it, if it never yields)
    setImmediate(() => (ranDuring = !settled));
    const rebuilt = rebuildCoChange(t.database.db, id, { commitsPerStep: 1 }).then((r) => {
      settled = true;
      return r;
    });
    expect(await rebuilt).toEqual({ pairs: 1, skippedCommits: 0 });
    expect(ranDuring).toBe(true);
    expect(pairs()).toEqual({ "a.ts + b.ts": 2 });
  });

  it("ignores huge commits without pairing their files first", async () => {
    touch("small", "a.ts", "b.ts");
    touch("again", "a.ts", "b.ts");
    touch("bulk", ...Array.from({ length: 400 }, (_, i) => `f${i}.ts`));
    await collect();
    const started = performance.now();
    expect(await rebuildCoChange(t.database.db, id)).toEqual({ pairs: 1, skippedCommits: 1 });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reports how many commits were too large to count", async () => {
    touch("small", "a.ts", "b.ts");
    touch("bulk", ...Array.from({ length: MAX_COCHANGE_FILES + 1 }, (_, i) => `f${i}.ts`));
    await collect();
    expect(await rebuildCoChange(t.database.db, id)).toEqual({ pairs: 0, skippedCommits: 1 });
  });

  it("stays quick on hundreds of commits", async () => {
    // 300 commits, each changing two of 20 files, built in one go
    const lines: string[] = [];
    for (let k = 1; k <= 300; k++) {
      const msg = `commit ${k}`;
      lines.push("commit refs/heads/main", `mark :${k}`, `committer Ada Lovelace <ada@example.com> ${1_700_000_000 + k} +0000`, `data ${msg.length}`, msg);
      if (k > 1) lines.push(`from :${k - 1}`);
      for (const f of [`f${k % 20}.txt`, `f${(k * 7) % 20}.txt`]) lines.push(`M 100644 inline ${f}`, `data ${String(k).length + 1}`, `${k}`, "");
      lines.push("");
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: lines.join("\n") });
    await collect();
    const started = performance.now();
    const result = await rebuildCoChange(t.database.db, id);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.pairs).toBeGreaterThan(0);
  });
});
