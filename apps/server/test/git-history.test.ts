import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isAncestor, isShallow, listReachable, listRefs, readCommits, readMergeConflicts, supportsRemergeDiff } from "../src/modules/intelligence/git-history";
import { git, writeFiles } from "./helpers";

let work: string;
beforeEach(() => {
  work = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-history-")));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function repo(name = "repo"): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "config", "core.autocrlf", "false");
  return dir;
}
function commit(dir: string, message: string, files: Record<string, string | Buffer> = {}, env: Record<string, string> = {}): string {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  const args = ["commit", "-q", "--allow-empty", "-m", message];
  execGit(dir, args, env);
  return git(dir, "rev-parse", "HEAD").trim();
}
function execGit(dir: string, args: string[], env: Record<string, string>) {
  execFileSync("git", args, { cwd: dir, stdio: "pipe", env: { ...process.env, ...env } });
}
const ok = <T>(r: { ok: true; value: T } | { ok: false; reason: string; detail: string }): T => {
  if (!r.ok) throw new Error(`git read failed: ${r.reason} ${r.detail}`);
  return r.value;
};

describe("reading commits", () => {
  it("reads people, times, messages, co-authors and every kind of file change", async () => {
    const dir = repo();
    const first = commit(dir, "Start the shop", { "old name.txt": "a\n", "img.bin": Buffer.from([0, 1, 2, 0]), "ünï/cödé.ts": "x\n" }, { GIT_AUTHOR_DATE: "2024-01-02T03:04:05Z", GIT_COMMITTER_DATE: "2024-01-03T00:00:00Z" });
    git(dir, "mv", "old name.txt", "new name.txt");
    git(dir, "rm", "-q", "img.bin");
    const second = commit(dir, "Rename and tidy\n\nThe old name confused people.\n\nCo-authored-by: Bea Baker <bea@example.com>\nCo-authored-by: Cy <cy@example.com>", { "ünï/cödé.ts": "x\ny\n" }, {
      GIT_COMMITTER_NAME: "Release Bot",
      GIT_COMMITTER_EMAIL: "bot@example.com",
    });

    const [a, b] = ok(await readCommits(dir, [first, second]));
    expect(a).toMatchObject({
      sha: first,
      parents: [],
      author: { name: "Ada Lovelace", email: "ada@example.com", mappedName: "Ada Lovelace", mappedEmail: "ada@example.com" },
      authoredAt: Date.parse("2024-01-02T03:04:05Z"),
      committedAt: Date.parse("2024-01-03T00:00:00Z"),
      subject: "Start the shop",
      body: "",
      coauthors: [],
    });
    expect(a!.files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "img.bin", changeKind: "A", oldPath: null, added: null, removed: null },
      { path: "old name.txt", changeKind: "A", oldPath: null, added: 1, removed: 0 },
      { path: "ünï/cödé.ts", changeKind: "A", oldPath: null, added: 1, removed: 0 },
    ]);

    expect(b).toMatchObject({
      parents: [first],
      committer: { name: "Release Bot", email: "bot@example.com" },
      subject: "Rename and tidy",
      body: "The old name confused people.\n\nCo-authored-by: Bea Baker <bea@example.com>\nCo-authored-by: Cy <cy@example.com>",
      coauthors: [
        { name: "Bea Baker", email: "bea@example.com" },
        { name: "Cy", email: "cy@example.com" },
      ],
    });
    expect(b!.files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "img.bin", changeKind: "D", oldPath: null, added: null, removed: null },
      { path: "new name.txt", changeKind: "R", oldPath: "old name.txt", added: 0, removed: 0 },
      { path: "ünï/cödé.ts", changeKind: "M", oldPath: null, added: 1, removed: 0 },
    ]);
  });

  it("reads a merge with both parents and no file list of its own", async () => {
    const dir = repo();
    commit(dir, "base", { "a.txt": "a\n" });
    git(dir, "checkout", "-q", "-b", "feature");
    const feature = commit(dir, "feature work", { "b.txt": "b\n" });
    git(dir, "checkout", "-q", "main");
    const mainTip = commit(dir, "main work", { "c.txt": "c\n" });
    git(dir, "merge", "-q", "--no-ff", "-m", "Merge feature", "feature");
    const merge = git(dir, "rev-parse", "HEAD").trim();

    const [m] = ok(await readCommits(dir, [merge]));
    expect(m).toMatchObject({ sha: merge, parents: [mainTip, feature], subject: "Merge feature", files: [] });
  });

  it("applies the repository's .mailmap to names and emails, keeping what Git recorded", async () => {
    const dir = repo();
    const sha = commit(dir, "old identity", { ".mailmap": "Ada Lovelace <ada@lovelace.dev> <ada@example.com>\n" });
    const [c] = ok(await readCommits(dir, [sha]));
    expect(c!.author).toEqual({ name: "Ada Lovelace", email: "ada@example.com", mappedName: "Ada Lovelace", mappedEmail: "ada@lovelace.dev" });
  });

  it("reads a message that has nothing but a subject, and one with unusual characters", async () => {
    const dir = repo();
    const sha = commit(dir, "Fix: «quotes» & tabs\tand a \u001e record mark");
    const [c] = ok(await readCommits(dir, [sha]));
    expect(c).toMatchObject({ subject: "Fix: «quotes» & tabs\tand a \u001e record mark", body: "" });
  });
});

describe("reading commits when the output is large, or something is wrong", () => {
  it("splits a batch whose output is too large, and reads a single oversized commit without its files", async () => {
    const dir = repo();
    const small = commit(dir, "small", { "a.txt": "a\n" });
    const many: Record<string, string> = {};
    for (let n = 0; n < 200; n++) many[`folder/file-with-a-longish-name-${n}.txt`] = `${n}\n`;
    const big = commit(dir, "big", many);

    const all = await readCommits(dir, [small, big], 6_000); // the big commit's file list alone is larger than this
    const [a, b] = ok(all);
    expect(a).toMatchObject({ sha: small, files: [{ path: "a.txt", changeKind: "A" }] });
    expect(b).toMatchObject({ sha: big, subject: "big", files: [] });
  });

  it("reports a real error instead of quietly reading less", async () => {
    const dir = repo();
    commit(dir, "base", { "a.txt": "a\n" });
    const r = await readCommits(dir, ["0".repeat(40)]);
    expect(r).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("refs and reachability", () => {
  it("lists branches, remote-tracking branches and tags, peeling annotated tags to their commit", async () => {
    const origin = repo("origin");
    const base = commit(origin, "base", { "a.txt": "a\n" });
    const clone = join(work, "clone");
    git(work, "clone", "-q", pathToFileURL(origin).href, clone);
    git(clone, "config", "user.name", "Ada Lovelace");
    git(clone, "config", "user.email", "ada@example.com");
    git(clone, "config", "commit.gpgsign", "false");
    git(clone, "checkout", "-q", "-b", "feature/login");
    const feature = commit(clone, "login", { "b.txt": "b\n" });
    git(clone, "tag", "v1-light", base);
    git(clone, "tag", "-a", "v1", "-m", "release", base);
    git(clone, "checkout", "-q", "--detach", base); // a detached HEAD is not a ref

    const refs = ok(await listRefs(clone)).sort((x, y) => x.name.localeCompare(y.name));
    expect(refs).toEqual([
      { name: "refs/heads/feature/login", kind: "branch", tip: feature },
      { name: "refs/heads/main", kind: "branch", tip: base },
      { name: "refs/remotes/origin/main", kind: "remote_branch", tip: base },
      { name: "refs/tags/v1", kind: "tag", tip: base },
      { name: "refs/tags/v1-light", kind: "tag", tip: base },
    ]);
  });

  it("finds commits on every branch and tag, but not amended-away commits or the stash", async () => {
    const dir = repo();
    const base = commit(dir, "base", { "a.txt": "a\n" });
    const amendedAway = commit(dir, "typo", { "b.txt": "b\n" });
    git(dir, "commit", "-q", "--amend", "-m", "fixed message");
    const amended = git(dir, "rev-parse", "HEAD").trim();
    git(dir, "checkout", "-q", "-b", "side", base);
    const side = commit(dir, "side", { "c.txt": "c\n" });
    git(dir, "checkout", "-q", "main");
    writeFileSync(join(dir, "a.txt"), "changed\n");
    git(dir, "stash", "-q");

    const shas = ok(await listReachable(dir));
    expect(new Set(shas)).toEqual(new Set([base, amended, side]));
    expect(shas).not.toContain(amendedAway);
  });

  it("tells ancestors apart and notices a shallow clone", async () => {
    const origin = repo("origin");
    const a = commit(origin, "a", { "a.txt": "a\n" });
    const b = commit(origin, "b", { "b.txt": "b\n" });
    expect(ok(await isAncestor(origin, a, b))).toBe(true);
    expect(ok(await isAncestor(origin, b, a))).toBe(false);
    expect(ok(await isShallow(origin))).toBe(false);

    const shallow = join(work, "shallow");
    git(work, "clone", "-q", "--depth", "1", pathToFileURL(origin).href, shallow);
    expect(ok(await isShallow(shallow))).toBe(true);
    expect(ok(await listReachable(shallow))).toEqual([b]);
    const [c] = ok(await readCommits(shallow, [b]));
    expect(c!.parents).toEqual([]); // the parent exists, but this clone doesn't have it
  });

  it("copes with a repository that has no commits, and with a folder that isn't one", async () => {
    const empty = repo("empty");
    expect(ok(await listRefs(empty))).toEqual([]);
    expect(ok(await listReachable(empty))).toEqual([]);

    const plain = join(work, "plain");
    mkdirSync(plain);
    const r = await listRefs(plain);
    expect(r).toMatchObject({ ok: false, reason: "not_a_repo" });
  });
});

describe("merge conflicts", () => {
  /** Merges `side` into the current branch; `resolve` writes the final files before the merge is committed. */
  function mergeWithConflict(dir: string, side: string, resolve: Record<string, string>, removeFiles: string[] = []): string {
    try {
      git(dir, "merge", "-q", "--no-edit", side);
    } catch {
      // the conflict is the point
    }
    writeFiles(dir, resolve);
    for (const f of removeFiles) git(dir, "rm", "-q", "--", f);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-edit");
    return git(dir, "rev-parse", "HEAD").trim();
  }

  it("lists the files each merge had to resolve, not hand edits made during the merge", async () => {
    const dir = repo();
    commit(dir, "base", { "f.txt": "a\nb\nc\n", "my notes.md": "x\n", "café.txt": "1\n", "gone.txt": "g\n", "calm.txt": "c\n" });
    git(dir, "checkout", "-q", "-b", "side");
    commit(dir, "side", { "f.txt": "a\nSIDE\nc\n", "my notes.md": "side\n", "café.txt": "side\n", "gone.txt": "changed\n" });
    git(dir, "checkout", "-q", "main");
    writeFiles(dir, { "f.txt": "a\nMAIN\nc\n", "my notes.md": "main\n", "café.txt": "main\n", "calm.txt": "calm, merged cleanly\n" });
    git(dir, "rm", "-q", "gone.txt");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "main");
    const conflicted = mergeWithConflict(dir, "side", { "f.txt": "a\nBOTH\nc\n", "my notes.md": "both\n", "café.txt": "both\n", "hand-edit.txt": "added while merging\n" }, ["gone.txt"]);

    git(dir, "checkout", "-q", "-b", "clean");
    commit(dir, "clean side", { "new.txt": "n\n" });
    git(dir, "checkout", "-q", "main");
    commit(dir, "main again", { "other.txt": "o\n" });
    git(dir, "merge", "-q", "--no-edit", "clean");
    const clean = git(dir, "rev-parse", "HEAD").trim();

    const found = ok(await readMergeConflicts(dir, [conflicted, clean]));
    expect([...found.keys()].sort()).toEqual([conflicted, clean].sort());
    expect(found.get(conflicted)!.sort()).toEqual(["café.txt", "f.txt", "gone.txt", "my notes.md"]);
    expect(found.get(clean)).toEqual([]);
  });

  it("knows which Git versions can read them", () => {
    expect(supportsRemergeDiff("git version 2.36.0")).toBe(true);
    expect(supportsRemergeDiff("git version 2.56.1.windows.2")).toBe(true);
    expect(supportsRemergeDiff("git version 3.0.0")).toBe(true);
    expect(supportsRemergeDiff("git version 2.35.8")).toBe(false);
    expect(supportsRemergeDiff("git version 1.9.1")).toBe(false);
    expect(supportsRemergeDiff("something else")).toBe(false);
  });
});
