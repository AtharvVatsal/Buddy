import { watch as fsWatch } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type { AutoReindexStatus } from "@buddy/shared";
import { isWalkSkippedDir } from "./exclusions";

/** Starts watching `root` recursively; `onChange` gets a root-relative path (either separator). */
export type WatchFn = (root: string, onChange: (rel: string) => void, onError: (err: Error) => void) => { close: () => void };

export interface IndexWatcherDeps {
  index: { start: (projectId: string, trigger: "watch") => void; isRunning: (projectId: string) => boolean };
  /** The registered projects, read at every `sync()`. */
  projects: () => { id: string; rootPath: string }[];
  /** The setting: re-index automatically or not. */
  enabled: () => boolean;
  /** Absolute folders whose changes never count — Buddy's own data folder, which may sit inside a project (dev). */
  ignoreAbsolute?: string[];
  watch?: WatchFn;
  /** Re-index once nothing has changed for this long… */
  quietMs?: number;
  /** …or at the latest this long after the first change, so a file that is written constantly can't postpone it forever. */
  maxWaitMs?: number;
  onError?: (projectId: string, err: unknown) => void;
}

interface Watched {
  root: string;
  handle: { close: () => void } | null;
  error: string | null;
  timer: NodeJS.Timeout | null;
  firstChangeAt: number | null;
}

/** Node's recursive `fs.watch` (Windows, macOS, and Linux since Node 20). */
const nodeWatch: WatchFn = (root, onChange, onError) => {
  const w = fsWatch(root, { recursive: true, persistent: false }, (_event, name) => onChange(name ? name.toString() : ""));
  w.on("error", onError);
  return w;
};

/**
 * Keeps each project's index current by re-indexing after files change. The index run itself is the existing
 * incremental one (only files whose size or mtime changed are re-read), and code analysis follows a completed run
 * as before, so this only decides *when*. Every failure (folder gone, too many watchers) is reported in the status
 * and never stops Buddy; the Re-index button keeps working.
 */
export class IndexWatcher {
  private readonly watched = new Map<string, Watched>();
  private readonly watchFn: WatchFn;
  private readonly quietMs: number;
  private readonly maxWaitMs: number;
  private closed = false;

  constructor(private readonly deps: IndexWatcherDeps) {
    this.watchFn = deps.watch ?? nodeWatch;
    this.quietMs = deps.quietMs ?? 1500;
    this.maxWaitMs = deps.maxWaitMs ?? 10_000;
  }

  /** Brings the watchers in line with the setting and the project list. Cheap; call it after either changes. */
  sync(): void {
    if (this.closed) return;
    const wanted = this.deps.enabled() ? new Map(this.deps.projects().map((p) => [p.id, p.rootPath])) : new Map<string, string>();
    for (const [id, w] of this.watched) {
      if (wanted.get(id) !== w.root) this.stop(id);
    }
    for (const [id, root] of wanted) {
      if (!this.watched.has(id)) this.begin(id, root);
    }
  }

  status(projectId: string): AutoReindexStatus {
    const w = this.watched.get(projectId);
    if (!w) return { state: "off", detail: null };
    return w.error ? { state: "unavailable", detail: w.error } : { state: "watching", detail: null };
  }

  close(): void {
    this.closed = true;
    for (const id of [...this.watched.keys()]) this.stop(id);
  }

  private begin(projectId: string, root: string): void {
    const w: Watched = { root, handle: null, error: null, timer: null, firstChangeAt: null };
    this.watched.set(projectId, w);
    try {
      w.handle = this.watchFn(root, (rel) => this.changed(projectId, rel), (err) => this.broken(projectId, err));
    } catch (err) {
      w.error = describe(err);
      this.deps.onError?.(projectId, err);
    }
  }

  private broken(projectId: string, err: unknown): void {
    const w = this.watched.get(projectId);
    if (!w) return;
    this.clearTimer(w);
    w.handle?.close();
    w.handle = null;
    w.error = describe(err);
    this.deps.onError?.(projectId, err);
  }

  private stop(projectId: string): void {
    const w = this.watched.get(projectId);
    if (!w) return;
    this.clearTimer(w);
    w.handle?.close();
    this.watched.delete(projectId);
  }

  private changed(projectId: string, rel: string): void {
    const w = this.watched.get(projectId);
    if (!w || w.error || this.ignored(w.root, rel)) return;
    const now = Date.now();
    w.firstChangeAt ??= now;
    this.schedule(projectId, w, Math.min(this.quietMs, Math.max(0, w.firstChangeAt + this.maxWaitMs - now)));
  }

  private schedule(projectId: string, w: Watched, delay: number): void {
    this.clearTimer(w);
    w.timer = setTimeout(() => this.fire(projectId), delay);
    w.timer.unref?.();
  }

  private fire(projectId: string): void {
    const w = this.watched.get(projectId);
    if (!w || this.closed) return;
    w.timer = null;
    // a run in progress may already have listed the files: try again once it has finished
    if (this.deps.index.isRunning(projectId)) return this.schedule(projectId, w, this.quietMs);
    w.firstChangeAt = null;
    try {
      this.deps.index.start(projectId, "watch");
    } catch (err) {
      this.deps.onError?.(projectId, err);
    }
  }

  private clearTimer(w: Watched): void {
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
  }

  private ignored(root: string, rel: string): boolean {
    if (!rel) return true; // some platforms report an event without a name: nothing to go on
    const parts = rel.split(/[\\/]+/).filter(Boolean);
    if (parts.slice(0, -1).some(isWalkSkippedDir)) return true;
    const abs = join(root, ...parts);
    return (this.deps.ignoreAbsolute ?? []).some((dir) => {
      const r = relative(dir, abs);
      return r === "" || (!r.startsWith("..") && !isAbsolute(r) && !r.startsWith(`..${sep}`));
    });
  }
}

function describe(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `Buddy can't watch this folder for changes (${msg}). Re-index by hand instead.`;
}
