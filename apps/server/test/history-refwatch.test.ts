import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RefWatcher, gitDirsOf } from "../src/modules/intelligence/ref-watcher";
import type { WatchFn } from "../src/modules/indexing/watcher";
import { git } from "./helpers";

function fakeWatch() {
  const live = new Map<string, { emit: (rel: string) => void; fail: (err: Error) => void; closed: boolean }>();
  const watch: WatchFn = (root, onChange, onError) => {
    const w = { emit: onChange, fail: onError, closed: false };
    live.set(root, w);
    return { close: () => void (w.closed = true) };
  };
  return { watch, live };
}

let dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function tempRepo(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-refs-")));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

describe("finding a repository's Git folders", () => {
  it("uses .git for an ordinary repository, and the main repository's folder too for a linked worktree", () => {
    const dir = tempRepo();
    git(dir, "-c", "user.name=A", "-c", "user.email=a@x", "commit", "-q", "--allow-empty", "-m", "one");
    expect(gitDirsOf(dir)).toEqual([join(dir, ".git")]);

    const wt = join(dir, "..", `${dir.split(/[\\/]/).at(-1)}-wt`);
    dirs.push(wt);
    git(dir, "worktree", "add", "-q", wt, "-b", "side");
    const found = gitDirsOf(realpathSync.native(wt)).map((d) => realpathSync.native(d));
    expect(found).toEqual([realpathSync.native(join(dir, ".git", "worktrees", wt.split(/[\\/]/).at(-1)!)), realpathSync.native(join(dir, ".git"))]);
  });

  it("finds nothing in a folder that isn't a repository", () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-refs-")));
    dirs.push(dir);
    expect(gitDirsOf(dir)).toEqual([]);
  });
});

describe("collecting again when refs change", () => {
  function setup(active: string[]) {
    vi.useFakeTimers();
    const repoA = tempRepo();
    const repoB = tempRepo();
    const fw = fakeWatch();
    const started: string[] = [];
    let running = false;
    let wanted = active;
    const watcher = new RefWatcher({
      projects: () => [
        { id: "a", rootPath: repoA },
        { id: "b", rootPath: repoB },
      ].filter((p) => wanted.includes(p.id)),
      start: (id) => void started.push(id),
      isRunning: () => running,
      watch: fw.watch,
      quietMs: 100,
      maxWaitMs: 1000,
    });
    watcher.sync();
    return { watcher, fw, started, repoA, repoB, setRunning: (v: boolean) => (running = v), setActive: (ids: string[]) => (wanted = ids) };
  }

  it("watches only the projects collecting knowledge, and follows changes to that list", () => {
    const s = setup(["a"]);
    expect([...s.fw.live.keys()]).toEqual([join(s.repoA, ".git")]);
    s.setActive(["b"]);
    s.watcher.sync();
    expect(s.fw.live.get(join(s.repoA, ".git"))!.closed).toBe(true);
    expect(s.fw.live.has(join(s.repoB, ".git"))).toBe(true);
    s.watcher.close();
  });

  it("starts a run once the ref changes go quiet, and ignores the rest of the Git folder", () => {
    const s = setup(["a"]);
    const w = s.fw.live.get(join(s.repoA, ".git"))!;
    for (const rel of ["index", "ORIG_HEAD", "FETCH_HEAD", "HEAD.lock", "refs/heads/main.lock", "objects/ab/cdef", "logs/HEAD", "logs/refs/heads/main"]) w.emit(rel);
    vi.advanceTimersByTime(2000);
    expect(s.started).toEqual([]);

    w.emit("HEAD");
    w.emit("refs\\heads\\feature/x");
    w.emit("packed-refs");
    vi.advanceTimersByTime(99);
    expect(s.started).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(s.started).toEqual(["a"]);
    s.watcher.close();
  });

  it("waits for a run in progress before starting another", () => {
    const s = setup(["a"]);
    s.setRunning(true);
    s.fw.live.get(join(s.repoA, ".git"))!.emit("refs/heads/main");
    vi.advanceTimersByTime(500);
    expect(s.started).toEqual([]);
    s.setRunning(false);
    vi.advanceTimersByTime(100);
    expect(s.started).toEqual(["a"]);
    s.watcher.close();
  });

  it("keeps going when a watch fails, and stops everything on close", () => {
    const s = setup(["a", "b"]);
    s.fw.live.get(join(s.repoA, ".git"))!.fail(new Error("EPERM"));
    s.fw.live.get(join(s.repoB, ".git"))!.emit("HEAD");
    vi.advanceTimersByTime(100);
    expect(s.started).toEqual(["b"]);
    s.fw.live.get(join(s.repoB, ".git"))!.emit("HEAD");
    s.watcher.close();
    vi.advanceTimersByTime(1000);
    expect(s.started).toEqual(["b"]);
    expect(s.fw.live.get(join(s.repoB, ".git"))!.closed).toBe(true);
  });
});

describe("with the real file system", () => {
  it("notices a new branch", async () => {
    const dir = tempRepo();
    git(dir, "-c", "user.name=A", "-c", "user.email=a@x", "commit", "-q", "--allow-empty", "-m", "one");
    const started: string[] = [];
    const watcher = new RefWatcher({ projects: () => [{ id: "p", rootPath: dir }], start: (id) => void started.push(id), isRunning: () => false, quietMs: 150, maxWaitMs: 2000 });
    watcher.sync();
    try {
      await new Promise((r) => setTimeout(r, 200)); // some platforms need a moment before the first event
      git(dir, "branch", "feature");
      await vi.waitFor(() => expect(started).toEqual(["p"]), { timeout: 5000, interval: 50 });
    } finally {
      watcher.close();
    }
  });

  it("does not react to a plain file change in the working tree", async () => {
    const dir = tempRepo();
    mkdirSync(join(dir, "src"));
    const started: string[] = [];
    const watcher = new RefWatcher({ projects: () => [{ id: "p", rootPath: dir }], start: (id) => void started.push(id), isRunning: () => false, quietMs: 100, maxWaitMs: 500 });
    watcher.sync();
    try {
      // macOS can deliver events from just before the watch began (the repository was created a moment ago):
      // let those pass, then count only what follows the working-tree change
      await new Promise((r) => setTimeout(r, 800));
      started.length = 0;
      writeFileSync(join(dir, "src", "a.ts"), "x");
      await new Promise((r) => setTimeout(r, 600));
      expect(started).toEqual([]);
    } finally {
      watcher.close();
    }
  });
});
