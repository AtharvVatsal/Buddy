import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbDocs, kbSnapshots } from "@buddy/database";
import { docKind, registerDocs } from "../src/modules/intelligence/docs";
import { readBlobs } from "../src/modules/intelligence/git-history";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;
let service: HistoryIngestService;
const blobReads: string[][] = [];
beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  blobReads.length = 0;
  service = new HistoryIngestService(t.database.db, () => dir, {
    readBlobs: (root, shas) => {
      blobReads.push([...shas]);
      return readBlobs(root, shas);
    },
  });
});
afterEach(async () => {
  await service.shutdown();
  await t.close();
});

function commit(message: string, files: Record<string, string | Buffer> = {}, remove: string[] = []) {
  writeFiles(dir, files);
  for (const f of remove) git(dir, "rm", "-q", "--", f);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", message);
}
async function collect() {
  service.start(id);
  await service.idle();
}
const docs = () =>
  t.database.db
    .select()
    .from(kbDocs)
    .where(eq(kbDocs.projectId, id))
    .all()
    .sort((a, b) => (a.path < b.path ? -1 : 1));
const blobOf = (path: string) => git(dir, "rev-parse", `HEAD:${path}`).trim();

describe("which files are docs", () => {
  it("knows instruction files, decision records, READMEs and other markdown docs", () => {
    expect(docKind("CLAUDE.md")).toBe("instructions");
    expect(docKind(".claude/CLAUDE.md")).toBe("instructions");
    expect(docKind("AGENTS.md")).toBe("instructions");
    expect(docKind(".github/copilot-instructions.md")).toBe("instructions");
    expect(docKind("docs/adr/0001-use-sqlite.md")).toBe("adr");
    expect(docKind("docs/architecture/decisions/0002-x.md")).toBe("adr");
    expect(docKind("adr/3.md")).toBe("adr");
    expect(docKind("README.md")).toBe("readme");
    expect(docKind("packages/web/readme.md")).toBe("readme");
    expect(docKind("CONTRIBUTING.md")).toBe("other");
    expect(docKind("docs/guide/setup.md")).toBe("other");
    expect(docKind("doc/intro.md")).toBe("other");
    expect(docKind("src/notes.md")).toBeNull();
    expect(docKind("docs/diagram.png")).toBeNull();
    expect(docKind("docs/adr/template.txt")).toBeNull();
  });

  it("takes a README in reStructuredText, plain text or without an extension as the readme, but no other such file", () => {
    expect(docKind("README.rst")).toBe("readme");
    expect(docKind("README.txt")).toBe("readme");
    expect(docKind("README")).toBe("readme");
    expect(docKind("tools/readme.rst")).toBe("readme");
    expect(docKind("docs/intro.rst")).toBeNull();
    expect(docKind("INSTALL")).toBeNull();
  });
});

describe("registering a project's docs", () => {
  it("registers committed docs with their blob sha, kind, title and ADR status", async () => {
    commit("docs", {
      "README.md": "# Shop\n\nA shop.\n",
      "AGENTS.md": "Rules for agents.\n",
      "docs/adr/0001-use-sqlite.md": "# Use SQLite\n\n## Status\n\nAccepted\n\n## Context\nStorage.\n",
      "docs/guide.md": "---\ntitle: The guide\n---\n\nText.\n",
      "src/notes.md": "# Not a doc\n",
    });
    await collect();
    const snap = t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).get()!;
    expect(docs()).toEqual([
      expect.objectContaining({ path: "AGENTS.md", kind: "instructions", title: "AGENTS", adrStatus: null, blobSha: blobOf("AGENTS.md"), firstSeenSnapshotId: snap.id }),
      expect.objectContaining({ path: "README.md", kind: "readme", title: "Shop", blobSha: blobOf("README.md") }),
      expect.objectContaining({ path: "docs/adr/0001-use-sqlite.md", kind: "adr", title: "Use SQLite", adrStatus: "Accepted" }),
      expect.objectContaining({ path: "docs/guide.md", kind: "other", title: "The guide" }),
    ]);
  });

  it("titles a reStructuredText README from its heading", async () => {
    commit("docs", { "README.rst": "======\nDjango\n======\n\nDjango is a high-level Python web framework.\n", "README": "Plain words.\n" });
    await collect();
    expect(docs()).toEqual([
      expect.objectContaining({ path: "README", kind: "readme", title: "README" }),
      expect.objectContaining({ path: "README.rst", kind: "readme", title: "Django" }),
    ]);
  });

  it("follows HEAD: a changed doc gets its new sha and title, a removed one is dropped, an uncommitted one is ignored", async () => {
    commit("docs", { "README.md": "# Old title\n", "docs/gone.md": "# Gone\n" });
    await collect();
    const first = docs().find((d) => d.path === "README.md")!;

    commit("change", { "README.md": "# New title\n" }, ["docs/gone.md"]);
    writeFiles(dir, { "docs/draft.md": "# Not committed yet\n" });
    await collect();
    expect(docs().map((d) => d.path)).toEqual(["README.md"]);
    expect(docs()[0]).toMatchObject({ title: "New title", blobSha: blobOf("README.md"), firstSeenSnapshotId: first.firstSeenSnapshotId });
    expect(docs()[0]!.blobSha).not.toBe(first.blobSha);
  });

  it("reads only the docs whose content changed", async () => {
    commit("docs", { "README.md": "# A\n", "docs/b.md": "# B\n" });
    await collect();
    expect(blobReads.flat().sort()).toEqual([blobOf("README.md"), blobOf("docs/b.md")].sort());

    blobReads.length = 0;
    commit("unrelated", { "src/x.ts": "x\n" });
    await collect();
    expect(blobReads.flat()).toEqual([]);

    commit("one doc", { "docs/b.md": "# B2\n" });
    await collect();
    expect(blobReads.flat()).toEqual([blobOf("docs/b.md")]);
  });

  it("copes with odd paths and a doc that isn't UTF-8 text or is too large", async () => {
    commit("docs", {
      "docs/my notes – café.md": "# Café notes\n",
      "docs/binary.md": Buffer.from([0xff, 0xfe, 0x00, 0x41, 0x00]),
      "docs/huge.md": `# Huge\n${"x".repeat(300 * 1024)}\n`,
    });
    await collect();
    expect(docs().map((d) => [d.path, d.title])).toEqual([
      ["docs/binary.md", "binary"],
      ["docs/huge.md", "huge"],
      ["docs/my notes – café.md", "Café notes"],
    ]);
  });

  it("stores at most the given number of docs and says how many were left out", async () => {
    commit("docs", { "docs/a.md": "# A\n", "docs/b.md": "# B\n", "docs/c.md": "# C\n", "docs/d.md": "# D\n" });
    await collect();
    const snap = t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).get()!;
    const head = git(dir, "rev-parse", "HEAD").trim();
    const result = await registerDocs(t.database.db, id, dir, head, snap.id, { maxDocs: 3 });
    expect(result).toMatchObject({ ok: true, value: { leftOut: 1 } });
    expect(docs().map((d) => d.path)).toEqual(["docs/a.md", "docs/b.md", "docs/c.md"]);
  });

  it("records on the run how many docs were left out", async () => {
    commit("docs", { "README.md": "# A\n" });
    await collect();
    expect(t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).get()).toMatchObject({ status: "completed", docsLeftOut: 0 });
  });

  it("registers nothing in a repository without commits", async () => {
    await collect();
    expect(docs()).toEqual([]);
  });
});
