import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbCommitFiles, kbCommits, kbSnapshots } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

// Repositories as people actually have them: odd file names, binaries, submodules, old encodings. Each must be
// collected completely and stored as Git has it, or the run must fail visibly; never half-stored in silence.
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
async function collect(dir: string) {
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  roots.set(id, dir);
  service.start(id);
  await service.idle();
  const snap = t.database.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, id)).get()!;
  return { id, snap };
}
const filesOf = (id: string, sha: string) =>
  t.database.db
    .select({ path: kbCommitFiles.path, kind: kbCommitFiles.changeKind, added: kbCommitFiles.added, removed: kbCommitFiles.removed })
    .from(kbCommitFiles)
    .where(and(eq(kbCommitFiles.projectId, id), eq(kbCommitFiles.sha, sha)))
    .orderBy(kbCommitFiles.path)
    .all();

describe("collecting unusual repositories", () => {
  it("stores file names with spaces, apostrophes and accents exactly as Git has them", async () => {
    const dir = repo("names");
    const sha = commit(dir, "Odd names", { "docs/read me.md": "# Hi\n", "src/it's.ts": "a\n", "src/naïve café.ts": "b\n" });
    const { id, snap } = await collect(dir);
    expect(snap.status).toBe("completed");
    expect(filesOf(id, sha).map((f) => f.path)).toEqual(["docs/read me.md", "src/it's.ts", "src/naïve café.ts"]);
  });

  it("records a binary file with no line counts rather than made-up ones", async () => {
    const dir = repo("binary");
    mkdirSync(join(dir, "img"));
    writeFileSync(join(dir, "img", "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0xff, 0x00]));
    const sha = commit(dir, "Add the logo", { "src/a.ts": "a\n" });
    const { id, snap } = await collect(dir);
    expect(snap.status).toBe("completed");
    expect(filesOf(id, sha)).toEqual([
      { path: "img/logo.png", kind: "A", added: null, removed: null },
      { path: "src/a.ts", kind: "A", added: 1, removed: 0 },
    ]);
  });

  it("collects a repository with a submodule, recording the submodule as one path", async () => {
    const lib = repo("lib");
    commit(lib, "Lib start", { "lib.ts": "l\n" });
    const dir = repo("app");
    commit(dir, "App start", { "app.ts": "a\n" });
    git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "vendor/lib");
    git(dir, "commit", "-q", "-m", "Add the lib as a submodule");
    const sha = git(dir, "rev-parse", "HEAD").trim();
    const { id, snap } = await collect(dir);
    expect(snap.status).toBe("completed");
    expect(filesOf(id, sha).map((f) => f.path)).toEqual([".gitmodules", "vendor/lib"]);
    // the submodule's own commits belong to its repository, not this one
    expect(t.database.db.select().from(kbCommits).where(eq(kbCommits.projectId, id)).all().map((c) => c.subject).sort()).toEqual(["Add the lib as a submodule", "App start"]);
  });

  it("reads a Latin-1 commit message as text, even when the repository asks for Latin-1 log output", async () => {
    const dir = repo("latin1");
    commit(dir, "Start", { "a.ts": "a\n" });
    writeFileSync(join(dir, "msg.txt"), Buffer.from("Caf\xe9 cr\xe8me\n\nPr\xeat \xe0 servir.\n", "latin1"));
    git(dir, "-c", "i18n.commitEncoding=ISO-8859-1", "commit", "-q", "--allow-empty", "-F", "msg.txt");
    const sha = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "config", "i18n.logOutputEncoding", "ISO-8859-1");
    const { id, snap } = await collect(dir);
    expect(snap.status).toBe("completed");
    const c = t.database.db.select().from(kbCommits).where(and(eq(kbCommits.projectId, id), eq(kbCommits.sha, sha))).get()!;
    expect([c.subject, c.body]).toEqual(["Café crème", "Prêt à servir."]);
  });
});
