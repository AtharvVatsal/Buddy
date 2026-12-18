import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runGit, runGitRaw } from "../src/modules/git/run-git";
import { git, writeFiles } from "./helpers";

// Buddy's access to a project's repository is read-only by rule; these tests make the rule hold in code.
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "buddy-rungit-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "T");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  writeFiles(dir, { "a.txt": "a\n" });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "start");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("running git against a project", () => {
  it("runs the read-only commands Buddy uses, after -c options too", async () => {
    expect((await runGit(dir, ["rev-parse", "HEAD"])).ok).toBe(true);
    expect((await runGit(dir, ["-c", "core.quotePath=false", "log", "-n1", "--format=%s"])).ok).toBe(true);
    expect((await runGitRaw(dir, ["cat-file", "--batch-check"], "HEAD\n")).ok).toBe(true);
  });

  it.each([
    [["commit", "--allow-empty", "-m", "x"]],
    [["checkout", "-b", "other"]],
    [["branch", "other"]],
    [["update-ref", "refs/heads/other", "HEAD"]],
    [["config", "user.name", "Mallory"]],
    [["gc"]],
    [["-c", "core.quotePath=false", "push"]],
    [["symbolic-ref", "HEAD", "refs/heads/other"]],
  ])("refuses %j without running it", async (args) => {
    const before = git(dir, "for-each-ref");
    const r = await runGit(dir, args);
    expect(r).toMatchObject({ ok: false, reason: "refused" });
    expect(git(dir, "for-each-ref")).toBe(before);
    expect(git(dir, "config", "user.name").trim()).toBe("T");
  });

  it("refuses an option that would make a read-only command write a file", async () => {
    expect(await runGit(dir, ["log", "--output=out.txt"])).toMatchObject({ ok: false, reason: "refused" });
    expect(await runGit(dir, ["diff", "--output", "out.txt"])).toMatchObject({ ok: false, reason: "refused" });
    expect(existsSync(join(dir, "out.txt"))).toBe(false);
  });

  it("doesn't let the repository's own settings run a program when Buddy reads its status", async () => {
    const marker = join(dir, "..", `${Date.now()}-fsmonitor-ran`);
    git(dir, "config", "core.fsmonitor", `echo ran > "${marker.replace(/\\/g, "/")}"`);
    expect((await runGit(dir, ["status", "--porcelain=v1"])).ok).toBe(true);
    expect(existsSync(marker)).toBe(false);
    rmSync(marker, { force: true });
  });
});
