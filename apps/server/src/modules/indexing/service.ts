import { randomUUID } from "node:crypto";
import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { files, indexRuns, type BuddyDb, type IndexRunRow, type NewFileRow } from "@buddy/database";
import type { IndexRun, IndexSummary } from "@buddy/shared";
import { analyzeFile } from "./analyze";
import { notableLabel } from "./classify";
import { isInSkippedDir, isSecretPath } from "./exclusions";
import { listFiles, ListingTimeoutError } from "./list-files";

export const DEFAULT_MAX_FILES = 200_000;
const BATCH_SIZE = 64;
const DELETE_CHUNK = 500;
const RUNS_KEPT_PER_PROJECT = 10;

export interface IndexServiceOptions {
  maxFiles?: number;
  clock?: () => number;
  newId?: () => string;
  /** Called with errors that end a run unexpectedly (for logging). */
  onError?: (err: unknown, projectId: string) => void;
  /** Called after a run completes successfully (used to start code analysis on the fresh index). */
  onCompleted?: (projectId: string) => void;
}

/** Resolves a registered project's root folder (throws if unknown). */
export type RootResolver = (projectId: string) => string;

function toRun(row: IndexRunRow): IndexRun {
  return {
    id: row.id,
    projectId: row.projectId,
    status: row.status,
    trigger: row.trigger,
    phase: row.status === "running" ? row.phase : null,
    startedAt: new Date(row.startedAt).toISOString(),
    finishedAt: row.finishedAt === null ? null : new Date(row.finishedAt).toISOString(),
    filesTotal: row.filesTotal,
    filesProcessed: row.filesProcessed,
    filesAdded: row.filesAdded,
    filesUpdated: row.filesUpdated,
    filesRemoved: row.filesRemoved,
    filesUnchanged: row.filesUnchanged,
    excludedSecrets: row.excludedSecrets,
    excludedOther: row.excludedOther,
    truncated: row.truncated,
    error: row.error,
  };
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

type Outcome =
  | { type: "skipped" }
  | { type: "unchanged"; path: string }
  | { type: "changed"; row: NewFileRow; isNew: boolean };

/**
 * Builds and maintains the file index for registered projects.
 * One run per project at a time; runs happen in the background of the same process.
 */
export class IndexService {
  private readonly active = new Map<string, { promise: Promise<void>; abort: AbortController }>();
  private readonly maxFiles: number;
  private readonly clock: () => number;
  private readonly newId: () => string;

  constructor(
    private readonly db: BuddyDb,
    private readonly resolveRoot: RootResolver,
    private readonly options: IndexServiceOptions = {},
  ) {
    this.maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
    this.clock = options.clock ?? Date.now;
    this.newId = options.newId ?? randomUUID;
  }

  /** A run that was `running` when the process stopped can never finish: mark it failed. */
  recoverInterrupted(): void {
    this.db
      .update(indexRuns)
      .set({ status: "failed", phase: null, finishedAt: this.clock(), error: "Indexing was interrupted because Buddy stopped." })
      .where(eq(indexRuns.status, "running"))
      .run();
  }

  /** Starts a run, or returns the one already in progress. Never waits for the run to finish. */
  start(projectId: string, trigger: IndexRun["trigger"]): IndexRun {
    const root = this.resolveRoot(projectId); // throws not_found for unknown projects

    if (this.active.has(projectId)) return this.latest(projectId)!;

    const id = this.newId();
    this.db
      .insert(indexRuns)
      .values({ id, projectId, status: "running", trigger, phase: "listing", startedAt: this.clock() })
      .run();

    const abort = new AbortController();
    const promise = this.execute(id, projectId, root, abort.signal)
      .catch((err) => this.options.onError?.(err, projectId))
      .finally(() => this.active.delete(projectId));
    this.active.set(projectId, { promise, abort });

    return this.latest(projectId)!;
  }

  isRunning(projectId: string): boolean {
    return this.active.has(projectId);
  }

  latest(projectId: string): IndexRun | null {
    const row = this.db
      .select()
      .from(indexRuns)
      .where(eq(indexRuns.projectId, projectId))
      .orderBy(desc(indexRuns.startedAt), desc(indexRuns.id))
      .limit(1)
      .get();
    return row ? toRun(row) : null;
  }

  /** Stops a project's run (used before the project is removed). */
  cancel(projectId: string): void {
    this.active.get(projectId)?.abort.abort();
  }

  /** Aborts every run and waits for them to stop. Call before closing the database. */
  async shutdown(): Promise<void> {
    for (const { abort } of this.active.values()) abort.abort();
    await Promise.all([...this.active.values()].map((a) => a.promise));
  }

  /** Resolves when no run is active. For tests and shutdown only. */
  async idle(): Promise<void> {
    while (this.active.size > 0) await Promise.all([...this.active.values()].map((a) => a.promise));
  }

  summary(projectId: string): IndexSummary {
    const totals =
      this.db.get<{ n: number; bytes: number; lines: number; tests: number }>(sql`
        select count(*) as n, coalesce(sum(size), 0) as bytes, coalesce(sum(lines), 0) as lines, coalesce(sum(is_test), 0) as tests
        from files where project_id = ${projectId}`) ?? { n: 0, bytes: 0, lines: 0, tests: 0 };

    const languages = this.db.all<{ language: string; files: number; lines: number }>(sql`
      select language, count(*) as files, coalesce(sum(lines), 0) as lines
      from files
      where project_id = ${projectId} and kind in ('code', 'markup') and language is not null
      group by language
      order by lines desc, files desc, language asc
      limit 12`);

    const topFolders = this.db.all<{ name: string; files: number }>(sql`
      select substr(path, 1, instr(path, '/') - 1) as name, count(*) as files
      from files
      where project_id = ${projectId} and instr(path, '/') > 0
      group by name
      order by files desc, name asc
      limit 8`);

    const candidates = this.db.all<{ path: string }>(sql`
      select path from files
      where project_id = ${projectId} and (instr(path, '/') = 0 or path like '.github/workflows/%')
      order by path asc`);
    const notableFiles = candidates
      .map(({ path }) => ({ path, label: notableLabel(path) }))
      .filter((f): f is { path: string; label: string } => f.label !== null)
      .slice(0, 24);

    const lastDone = this.db
      .select({ finishedAt: indexRuns.finishedAt })
      .from(indexRuns)
      .where(and(eq(indexRuns.projectId, projectId), eq(indexRuns.status, "completed")))
      .orderBy(desc(indexRuns.finishedAt))
      .limit(1)
      .get();

    return {
      indexedAt: lastDone?.finishedAt ? new Date(lastDone.finishedAt).toISOString() : null,
      fileCount: totals.n,
      totalBytes: totals.bytes,
      totalLines: totals.lines,
      testFileCount: totals.tests,
      languages,
      topFolders,
      notableFiles,
    };
  }

  // ---- the job -------------------------------------------------------------

  private patchRun(id: string, patch: Partial<typeof indexRuns.$inferInsert>): void {
    this.db.update(indexRuns).set(patch).where(eq(indexRuns.id, id)).run();
  }

  private async execute(runId: string, projectId: string, root: string, signal: AbortSignal): Promise<void> {
    try {
      // A moved/deleted folder must fail the run, not "succeed" with zero files and wipe the index.
      if (!(await stat(root)).isDirectory()) throw Object.assign(new Error("not a directory"), { code: "ENOENT" });

      const listing = await listFiles(root, this.maxFiles, signal);
      if (signal.aborted) return;

      let secrets = 0;
      let other = listing.skippedWhileWalking;
      const candidates: string[] = [];
      for (const path of listing.paths) {
        if (isInSkippedDir(path)) other++;
        else if (isSecretPath(path)) secrets++;
        else candidates.push(path);
      }

      this.patchRun(runId, {
        phase: "scanning",
        filesTotal: candidates.length,
        excludedSecrets: secrets,
        excludedOther: other,
        truncated: listing.truncated,
      });

      const existing = new Map<string, { size: number; mtimeMs: number }>();
      for (const row of this.db
        .select({ path: files.path, size: files.size, mtimeMs: files.mtimeMs })
        .from(files)
        .where(eq(files.projectId, projectId))
        .all()) {
        existing.set(row.path, { size: row.size, mtimeMs: row.mtimeMs });
      }

      const seen = new Set<string>();
      const tally = { processed: 0, added: 0, updated: 0, unchanged: 0, skipped: 0 };

      for (const batch of chunks(candidates, BATCH_SIZE)) {
        if (signal.aborted) return;
        const outcomes = await Promise.all(batch.map((rel) => this.inspect(root, rel, existing.get(rel))));
        if (signal.aborted) return; // the project may have been removed while we were reading

        const rows: NewFileRow[] = [];
        for (const o of outcomes) {
          if (o.type === "skipped") tally.skipped++;
          else if (o.type === "unchanged") {
            tally.unchanged++;
            seen.add(o.path);
          } else {
            o.isNew ? tally.added++ : tally.updated++;
            seen.add(o.row.path);
            rows.push({ ...o.row, projectId });
          }
        }
        tally.processed += batch.length;

        this.db.transaction((tx) => {
          if (rows.length > 0) {
            tx.insert(files)
              .values(rows)
              .onConflictDoUpdate({
                target: [files.projectId, files.path],
                set: {
                  size: sql`excluded.size`,
                  mtimeMs: sql`excluded.mtime_ms`,
                  language: sql`excluded.language`,
                  kind: sql`excluded.kind`,
                  lines: sql`excluded.lines`,
                  isTest: sql`excluded.is_test`,
                  indexedAt: sql`excluded.indexed_at`,
                },
              })
              .run();
          }
          tx.update(indexRuns)
            .set({
              filesProcessed: tally.processed,
              filesAdded: tally.added,
              filesUpdated: tally.updated,
              filesUnchanged: tally.unchanged,
              excludedOther: other + tally.skipped,
            })
            .where(eq(indexRuns.id, runId))
            .run();
        });
      }

      // Anything indexed before that is no longer listed (deleted, newly ignored, now a secret) goes.
      const gone = [...existing.keys()].filter((p) => !seen.has(p));
      this.db.transaction((tx) => {
        for (const chunk of chunks(gone, DELETE_CHUNK)) {
          tx.delete(files).where(and(eq(files.projectId, projectId), inArray(files.path, chunk))).run();
        }
      });

      this.patchRun(runId, { status: "completed", phase: null, finishedAt: this.clock(), filesRemoved: gone.length });
      this.trimHistory(projectId);
      try {
        this.options.onCompleted?.(projectId);
      } catch (err) {
        this.options.onError?.(err, projectId); // a follow-up step failing must not turn a good index into a failed one
      }
    } catch (err) {
      if (signal.aborted) return; // the project was removed or Buddy is stopping; nothing to record
      this.options.onError?.(err, projectId);
      this.patchRun(runId, { status: "failed", phase: null, finishedAt: this.clock(), error: describeFailure(err) });
    }
  }

  /** Decides what to do with one file: skip it, keep it, or (re)analyse it. */
  private async inspect(root: string, rel: string, known: { size: number; mtimeMs: number } | undefined): Promise<Outcome> {
    const abs = join(root, ...rel.split("/"));
    let st;
    try {
      st = await lstat(abs);
    } catch {
      return { type: "skipped" }; // listed by git but deleted from disk, or unreadable
    }
    if (!st.isFile()) return { type: "skipped" }; // symlink, submodule folder, device…

    const mtimeMs = Math.floor(st.mtimeMs);
    if (known && known.size === st.size && known.mtimeMs === mtimeMs) return { type: "unchanged", path: rel };

    try {
      const a = await analyzeFile(abs, rel, st.size);
      return {
        type: "changed",
        isNew: known === undefined,
        row: {
          projectId: "", // filled in by the caller
          path: rel,
          size: st.size,
          mtimeMs,
          language: a.language,
          kind: a.kind,
          lines: a.lines,
          isTest: a.isTest,
          indexedAt: this.clock(),
        },
      };
    } catch {
      return { type: "skipped" }; // became unreadable between stat and read
    }
  }

  private trimHistory(projectId: string): void {
    const keep = this.db
      .select({ id: indexRuns.id })
      .from(indexRuns)
      .where(eq(indexRuns.projectId, projectId))
      .orderBy(desc(indexRuns.startedAt), desc(indexRuns.id))
      .limit(RUNS_KEPT_PER_PROJECT)
      .all()
      .map((r) => r.id);
    if (keep.length < RUNS_KEPT_PER_PROJECT) return;
    this.db.run(sql`delete from index_runs where project_id = ${projectId} and id not in (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})`);
  }
}

/** A short, user-presentable reason; details go to the server log via onError. */
function describeFailure(err: unknown): string {
  if (err instanceof ListingTimeoutError) return err.message;
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return "The project folder could not be found.";
  if (code === "EACCES" || code === "EPERM") return "Buddy does not have permission to read part of the project folder.";
  return "Indexing stopped because of an unexpected error. Details are in the Buddy service log.";
}
