import { readFileSync, statSync, watch as fsWatch } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { WatchFn } from "../indexing/watcher";

export interface RefWatcherDeps {
  /** The projects collecting knowledge right now (enabled and not paused), read at every `sync()`. */
  projects: () => { id: string; rootPath: string }[];
  start: (projectId: string) => void;
  isRunning: (projectId: string) => boolean;
  watch?: WatchFn;
  quietMs?: number;
  maxWaitMs?: number;
  onError?: (projectId: string, err: unknown) => void;
}

interface Watched {
  root: string;
  handles: { close: () => void }[];
  timer: NodeJS.Timeout | null;
  firstChangeAt: number | null;
}

const nodeWatch: WatchFn = (root, onChange, onError) => {
  const w = fsWatch(root, { recursive: true, persistent: false }, (_event, name) => onChange(name ? name.toString() : ""));
  w.on("error", onError);
  return w;
};

/**
 * The folders holding a repository's HEAD and refs: `.git`, or for a linked worktree its own folder (its HEAD) and the
 * main repository's (shared refs). Read from the `.git` file and `commondir` the way Git itself does; nothing is run.
 */
export function gitDirsOf(root: string): string[] {
  const dotGit = join(root, ".git");
  let gitDir: string;
  try {
    if (statSync(dotGit).isDirectory()) gitDir = dotGit;
    else {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf8"));
      if (!m) return [];
      gitDir = isAbsolute(m[1]!) ? m[1]! : resolve(root, m[1]!);
    }
  } catch {
    return []; // not a repository (or not readable): there is nothing to watch
  }
  try {
    const common = readFileSync(join(gitDir, "commondir"), "utf8").trim();
    const commonDir = isAbsolute(common) ? common : resolve(gitDir, common);
    return commonDir === gitDir ? [gitDir] : [gitDir, commonDir];
  } catch {
    return [gitDir];
  }
}

/** HEAD, packed-refs and anything under refs/ — not the index, logs, objects, FETCH_HEAD or lock files. */
function isRefChange(rel: string): boolean {
  const path = rel.replace(/\\/g, "/");
  if (!path || path.endsWith(".lock")) return false;
  return path === "HEAD" || path === "packed-refs" || path.startsWith("refs/");
}

/**
 * Collects a project's history again after its refs change: a commit, checkout, merge, rebase, fetch or branch
 * deletion all move a ref. Watches the Git folder only (never the working tree), waits for the changes to go quiet,
 * and never runs Git itself. A watch that fails is dropped; on-demand collection keeps working.
 */
export class RefWatcher {
  private readonly watched = new Map<string, Watched>();
  private readonly watchFn: WatchFn;
  private readonly quietMs: number;
  private readonly maxWaitMs: number;
  private closed = false;

  constructor(private readonly deps: RefWatcherDeps) {
    this.watchFn = deps.watch ?? nodeWatch;
    this.quietMs = deps.quietMs ?? 1500;
    this.maxWaitMs = deps.maxWaitMs ?? 10_000;
  }

  sync(): void {
    if (this.closed) return;
    const wanted = new Map(this.deps.projects().map((p) => [p.id, p.rootPath]));
    for (const [id, w] of this.watched) if (wanted.get(id) !== w.root) this.stop(id);
    for (const [id, root] of wanted) if (!this.watched.has(id)) this.begin(id, root);
  }

  close(): void {
    this.closed = true;
    for (const id of [...this.watched.keys()]) this.stop(id);
  }

  private begin(projectId: string, root: string): void {
    const w: Watched = { root, handles: [], timer: null, firstChangeAt: null };
    this.watched.set(projectId, w);
    for (const dir of gitDirsOf(root)) {
      try {
        const handle = this.watchFn(
          dir,
          (rel) => this.changed(projectId, w, rel),
          (err) => this.broken(projectId, w, handle, err),
        );
        w.handles.push(handle);
      } catch (err) {
        this.deps.onError?.(projectId, err);
      }
    }
  }

  private broken(projectId: string, w: Watched, handle: { close: () => void } | undefined, err: unknown): void {
    handle?.close();
    w.handles = w.handles.filter((h) => h !== handle);
    this.deps.onError?.(projectId, err);
  }

  private stop(projectId: string): void {
    const w = this.watched.get(projectId);
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    for (const h of w.handles) h.close();
    this.watched.delete(projectId);
  }

  private changed(projectId: string, w: Watched, rel: string): void {
    if (this.closed || this.watched.get(projectId) !== w || !isRefChange(rel)) return;
    const now = Date.now();
    w.firstChangeAt ??= now;
    this.schedule(projectId, w, Math.min(this.quietMs, Math.max(0, w.firstChangeAt + this.maxWaitMs - now)));
  }

  private schedule(projectId: string, w: Watched, delay: number): void {
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => this.fire(projectId, w), delay);
    w.timer.unref?.();
  }

  private fire(projectId: string, w: Watched): void {
    if (this.closed || this.watched.get(projectId) !== w) return;
    w.timer = null;
    // a run in progress may have read the refs before this change: try again once it has finished
    if (this.deps.isRunning(projectId)) return this.schedule(projectId, w, this.quietMs);
    w.firstChangeAt = null;
    try {
      this.deps.start(projectId);
    } catch (err) {
      this.deps.onError?.(projectId, err);
    }
  }
}
