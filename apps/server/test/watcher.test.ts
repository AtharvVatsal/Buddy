import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexWatcher, type WatchFn } from "../src/modules/indexing/watcher";

/** A fake `fs.watch`: the test fires change events by hand. */
function fakeWatch() {
  const live = new Map<string, { emit: (rel: string) => void; fail: (err: Error) => void; closed: boolean }>();
  const watch: WatchFn = (root, onChange, onError) => {
    if (root.includes("missing")) throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    const w = { emit: onChange, fail: onError, closed: false };
    live.set(root, w);
    return { close: () => void (w.closed = true) };
  };
  return { watch, live };
}

function setup(opts: { enabled?: boolean; running?: () => boolean; roots?: Record<string, string> } = {}) {
  const fw = fakeWatch();
  const started: string[] = [];
  let enabled = opts.enabled ?? true;
  const watcher = new IndexWatcher({
    index: { start: (id: string) => void started.push(id), isRunning: opts.running ?? (() => false) },
    projects: () => Object.entries(opts.roots ?? { p1: "/work/app" }).map(([id, rootPath]) => ({ id, rootPath })),
    enabled: () => enabled,
    ignoreAbsolute: ["/work/app/.buddy-data"],
    watch: fw.watch,
    quietMs: 100,
    maxWaitMs: 1000,
  });
  return { watcher, fw, started, setEnabled: (v: boolean) => (enabled = v) };
}

afterEach(() => vi.useRealTimers());

describe("re-indexing when files change", () => {
  it("re-indexes once after the changes go quiet, however many there were", () => {
    vi.useFakeTimers();
    const { watcher, fw, started } = setup();
    watcher.sync();
    const w = fw.live.get("/work/app")!;
    w.emit("src/a.ts");
    vi.advanceTimersByTime(60);
    w.emit("src\\b.ts");
    vi.advanceTimersByTime(60);
    expect(started).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(started).toEqual(["p1"]);
    expect(watcher.status("p1")).toEqual({ state: "watching", detail: null });
  });

  it("does not wait forever when changes never stop", () => {
    vi.useFakeTimers();
    const { watcher, fw, started } = setup();
    watcher.sync();
    for (let i = 0; i < 30; i++) {
      fw.live.get("/work/app")!.emit(`src/f${i}.ts`);
      vi.advanceTimersByTime(50);
    }
    expect(started.length).toBeGreaterThanOrEqual(1);
  });

  it.each([".git/index", ".git\\refs\\heads\\main", "node_modules/x/index.js", "packages/a/node_modules/y.js", ".buddy-data/buddy.db-wal", "dist/app.js", "a/__pycache__/m.pyc", ""])("ignores noise: %s", (rel) => {
    vi.useFakeTimers();
    const { watcher, fw, started } = setup();
    watcher.sync();
    fw.live.get("/work/app")!.emit(rel);
    vi.advanceTimersByTime(2000);
    expect(started).toEqual([]);
  });

  it("waits for a run in progress to finish, then indexes again", () => {
    vi.useFakeTimers();
    let running = true;
    const { watcher, fw, started } = setup({ running: () => running });
    watcher.sync();
    fw.live.get("/work/app")!.emit("src/a.ts");
    vi.advanceTimersByTime(500);
    expect(started).toEqual([]);
    running = false;
    vi.advanceTimersByTime(200);
    expect(started).toEqual(["p1"]);
  });

  it("watches nothing while switched off, and starts and stops with the setting", () => {
    const { watcher, fw, setEnabled } = setup({ enabled: false });
    watcher.sync();
    expect(fw.live.size).toBe(0);
    expect(watcher.status("p1")).toEqual({ state: "off", detail: null });
    setEnabled(true);
    watcher.sync();
    expect(watcher.status("p1").state).toBe("watching");
    setEnabled(false);
    watcher.sync();
    expect(fw.live.get("/work/app")!.closed).toBe(true);
    expect(watcher.status("p1").state).toBe("off");
  });

  it("follows projects being added and removed", () => {
    const roots: Record<string, string> = { p1: "/work/app" };
    const { watcher, fw } = setup({ roots });
    watcher.sync();
    roots.p2 = "/work/other";
    watcher.sync();
    expect([...fw.live.keys()]).toEqual(["/work/app", "/work/other"]);
    delete roots.p1;
    watcher.sync();
    expect(fw.live.get("/work/app")!.closed).toBe(true);
    expect(watcher.status("p1").state).toBe("off");
  });

  it("reports a folder it can't watch instead of failing, and recovers when the watch breaks", () => {
    const { watcher, fw } = setup({ roots: { p1: "/work/missing", p2: "/work/app" } });
    watcher.sync();
    expect(watcher.status("p1")).toEqual({ state: "unavailable", detail: expect.stringMatching(/ENOENT/) });
    expect(watcher.status("p2").state).toBe("watching");
    fw.live.get("/work/app")!.fail(Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" }));
    expect(watcher.status("p2")).toEqual({ state: "unavailable", detail: expect.stringMatching(/too many open files/) });
    expect(fw.live.get("/work/app")!.closed).toBe(true);
  });

  it("stops everything on close", () => {
    vi.useFakeTimers();
    const { watcher, fw, started } = setup();
    watcher.sync();
    fw.live.get("/work/app")!.emit("src/a.ts");
    watcher.close();
    vi.advanceTimersByTime(2000);
    expect(started).toEqual([]);
    expect(fw.live.get("/work/app")!.closed).toBe(true);
  });
});

describe("with the real file system", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("notices a file written in a subfolder", async () => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-watch-")));
    mkdirSync(join(dir, "src"));
    const started: string[] = [];
    const watcher = new IndexWatcher({ index: { start: (id: string) => void started.push(id), isRunning: () => false }, projects: () => [{ id: "p", rootPath: dir! }], enabled: () => true, quietMs: 150, maxWaitMs: 2000 });
    watcher.sync();
    try {
      await new Promise((r) => setTimeout(r, 200)); // some platforms need a moment before the first event
      writeFileSync(join(dir, "src", "new.ts"), "export const x = 1;\n");
      await vi.waitFor(() => expect(started).toEqual(["p"]), { timeout: 5000, interval: 50 });
    } finally {
      watcher.close();
    }
  });
});

describe("in the running app", () => {
  it("re-indexes a project by itself after a change, and follows the setting", async () => {
    const { createTestApp, waitForIndexDone, writeFiles } = await import("./helpers");
    const emitters = new Map<string, (rel: string) => void>();
    const t = await createTestApp({}, { watchFiles: (root, onChange) => (emitters.set(root, onChange), { close: () => void emitters.delete(root) }) });
    try {
      const dir = join(t.workDir, "proj");
      writeFiles(dir, { "a.ts": "export const a = 1;\n" });
      const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
      await waitForIndexDone(t, id);
      expect((await t.call(`/api/projects/${id}/index`)).json().autoReindex).toEqual({ state: "watching", detail: null });

      writeFiles(dir, { "b.ts": "export const b = 2;\n" });
      emitters.get(dir)!("b.ts");
      await vi.waitFor(async () => expect((await t.call(`/api/projects/${id}/index`)).json().run).toMatchObject({ trigger: "watch", status: "completed", filesAdded: 1 }), { timeout: 8000, interval: 100 });

      await t.call({ method: "PUT", url: "/api/settings", payload: { indexing: { autoReindex: false } } });
      expect((await t.call(`/api/projects/${id}/index`)).json().autoReindex.state).toBe("off");
      expect(emitters.has(dir)).toBe(false);
      expect((await t.call("/api/settings")).json().indexing).toEqual({ autoReindex: false });

      await t.call({ method: "PUT", url: "/api/settings", payload: { indexing: { autoReindex: true } } });
      await t.call({ method: "DELETE", url: `/api/projects/${id}` });
      expect(emitters.has(dir)).toBe(false);
    } finally {
      await t.close();
    }
  }, 30_000); // the app waits its real 1.5 s quiet period, then runs a full index
});
