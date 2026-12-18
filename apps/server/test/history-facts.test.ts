import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { historyFacts, renderFacts } from "../src/modules/intelligence/facts";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

/** A commit by someone, authored at a given moment. */
function commit(message: string, files: Record<string, string>, who: [string, string], at: string) {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "-c", `user.name=${who[0]}`, "-c", `user.email=${who[1]}`, "commit", "-q", "-m", message, "--date", at);
}
const ADA: [string, string] = ["Ada Lovelace", "ada@example.com"];
const GRACE: [string, string] = ["Grace Hopper", "grace@example.com"];

async function collect() {
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  const ingest = new HistoryIngestService(t.database.db, () => dir);
  ingest.start(id);
  await ingest.idle();
  await ingest.shutdown();
}

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "commit.gpgsign", "false");
  commit("feat: start the shop", { "README.md": "# Shop\n" }, ADA, "2024-03-01T10:00:00Z");
  commit("feat: add payments", { "pay.ts": "1\n" }, ADA, "2024-05-02T10:00:00Z");
  git(dir, "tag", "v1.0");
  git(dir, "checkout", "-q", "-b", "feature/refunds");
  commit("feat: refunds", { "refund.ts": "1\n" }, GRACE, "2025-01-10T10:00:00Z");
  git(dir, "checkout", "-q", "main");
  commit("fix: rounding", { "pay.ts": "2\n" }, ADA, "2025-01-11T10:00:00Z");
  git(dir, "-c", `user.name=${ADA[0]}`, "-c", `user.email=${ADA[1]}`, "merge", "-q", "--no-ff", "-m", "Merge refunds", "feature/refunds");
  git(dir, "-c", `user.name=${ADA[0]}`, "-c", `user.email=${ADA[1]}`, "commit", "-q", "--amend", "--no-edit", "--date", "2025-01-12T10:00:00Z");
});
afterEach(async () => {
  await t.close();
});

describe("facts worked out from the whole history", () => {
  it("counts commits, people, merges by year, branches and tags, and ranks people by commits", async () => {
    await collect();
    const f = historyFacts(t.database.db, id);
    expect(f).toMatchObject({ commits: 5, firstAt: "2024-03-01T10:00:00.000Z", people: 2, merges: 1, mergesByYear: [{ year: 2025, merges: 1 }] });
    expect(f.branches).toEqual(["main", "feature/refunds"]);
    expect(f.branchCount).toBe(2);
    expect(f.tags).toBe(1);
    expect(f.latestTag).toEqual({ name: "v1.0", at: "2024-05-02T10:00:00.000Z" });
    expect(f.contributors.map((c) => [c.name, c.commits, c.firstAt.slice(0, 10)])).toEqual([
      ["Ada Lovelace", 4, "2024-03-01"],
      ["Grace Hopper", 1, "2025-01-10"],
    ]);
    expect(f.contributorsLeftOut).toBe(0);
  });

  it("writes them as evidence a model can read: counts and dates under history, names under contributors", async () => {
    await collect();
    const [history, contributors] = renderFacts(historyFacts(t.database.db, id));
    expect(history!.ref).toEqual({ type: "fact", name: "history" });
    expect(history!.heading).toBe("facts · the whole history, as Buddy counted it");
    expect(history!.fields).toEqual([
      expect.objectContaining({ category: "structure", label: "counts", text: expect.stringContaining("5 commits that a branch or tag reaches, from 2024-03-01 to") }),
    ]);
    expect(history!.fields[0]!.text).toContain("2 people");
    expect(history!.fields[0]!.text).toContain("1 merge commit (per year: 2025: 1)");
    expect(history!.fields[0]!.text).toContain("branches (2): main, feature/refunds");
    expect(history!.fields[0]!.text).toContain("tags: 1, latest v1.0 (2024-05-02)");
    expect(contributors!.ref).toEqual({ type: "fact", name: "contributors" });
    expect(contributors!.fields).toEqual([
      { category: "commitMessages", label: "people by commits", text: "Ada Lovelace: 4 commits, 2024-03-01 to 2025-01-12\nGrace Hopper: 1 commit, 2025-01-10" },
    ]);
  });

  it("counts only the people who wrote commits, and says when two of them share a name", async () => {
    // merged in GitHub's web page: GitHub committed it, Ada wrote it under her GitHub address
    writeFiles(dir, { "web.ts": "1\n" });
    git(dir, "add", "-A");
    git(dir, "-c", "user.name=GitHub", "-c", "user.email=noreply@github.com", "commit", "-q", "-m", "docs: edited on GitHub", "--author", "Ada Lovelace <123+ada@users.noreply.github.com>", "--date", "2025-02-01T10:00:00Z");
    await collect();
    const f = historyFacts(t.database.db, id);
    expect([f.people, f.bots]).toEqual([3, 0]);
    const [history, contributors] = renderFacts(f);
    expect(history!.fields[0]!.text).toContain("by 3 people\n");
    expect(contributors!.fields[0]!.text).toContain("\nAda Lovelace appears 2 times (under different emails): Buddy counts them apart unless the project's .mailmap joins them");
  });

  it("has nothing to say about an empty knowledge base", () => {
    expect(historyFacts(t.database.db, "nope")).toMatchObject({ commits: 0, firstAt: null, lastAt: null, contributors: [], latestTag: null });
    expect(renderFacts(historyFacts(t.database.db, "nope"))).toEqual([]);
  });
});
