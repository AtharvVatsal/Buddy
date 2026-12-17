import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { kbCommitCoauthors, kbCommitFiles, kbCommitParents, kbCommits, kbIdentities, kbMergeConflicts, kbRefEvents, kbRefs, kbSnapshots, type BuddyDb } from "@buddy/database";
import { rebuildCoChange } from "./cochange";
import { rebuildBranchLines } from "./branches";
import { rebuildMilestones } from "./milestones";
import { rebuildRelations } from "./relations";
import { registerDocs } from "./docs";
import { resolvePeople } from "./people";
import { redact } from "./redaction";
import { isSecretPath } from "../indexing/exclusions";
import {
  defaultBranch,
  gitVersion,
  headCommit,
  isAncestor,
  isShallow,
  listReachable,
  listRefs,
  readCommits,
  readBlobs,
  readMergeConflicts,
  supportsRemergeDiff,
  type GitRead,
  type HistoryCommit,
  type HistoryRef,
} from "./git-history";

export interface HistoryIngestOptions {
  /** Commits read and stored per step; between steps the event loop is free for other requests. */
  batchSize?: number;
  newId?: () => string;
  clock?: () => number;
  onError?: (projectId: string, err: unknown) => void;
  /** After a run completes; its failure is reported through onError and doesn't touch the run. */
  onCompleted?: (projectId: string) => void;
  /** After each stage of a run, with how long it took (and how many items, where that means something). */
  onStage?: (projectId: string, stage: HistoryStage) => void;
  /** Stand-ins for the Git readers, so tests can play an old or failing Git. */
  gitVersion?: typeof gitVersion;
  readMergeConflicts?: typeof readMergeConflicts;
  readBlobs?: typeof readBlobs;
}

export interface HistoryStage {
  stage: "refs" | "commits" | "conflicts" | "people" | "ref events" | "co-change" | "relations" | "milestones" | "branch lines" | "docs";
  ms: number;
  count?: number;
}

interface ActiveRun {
  snapshotId: string;
  promise: Promise<void>;
  abort: AbortController;
}

const DEFAULT_BATCH = 250; // ~10 KB of command line, well under Windows' limit
const MERGE_BATCH = 50; // each merge is merged again in memory: keep a step short
/**
 * Version of the rules behind the derived data (co-change counts, fix links…). Raise it when a rule changes or a new
 * kind of derived data is added: the next run of every project then rebuilds it, history changed or not.
 */
export const DERIVED_VERSION = 5;
/** From this version on, collection never stores secret-looking paths or credentials in messages; earlier data is scrubbed once. */
const SCRUBBED_SINCE = 5;

/** A Git read failure, in words for the developer. */
function describe(r: Extract<GitRead<unknown>, { ok: false }>): string {
  switch (r.reason) {
    case "not_a_repo":
      return "This folder is not a Git repository.";
    case "git_missing":
      return "Git is not installed or not on the PATH.";
    case "timeout":
      return "Git took too long to answer.";
    default:
      return `Git could not read the history${r.detail ? `: ${r.detail}` : "."}`;
  }
}

class ReadFailed extends Error {}
const must = <T>(r: GitRead<T>): T => {
  if (!r.ok) throw new ReadFailed(describe(r));
  return r.value;
};

/**
 * Collects a project's Git history into the knowledge base and keeps it in step (read-only Git). One run = one
 * snapshot. A run stores commits it hasn't seen (so an interrupted run is simply continued by the next one),
 * recomputes which commits are still reachable (unreachable ones are marked, never deleted) and compares refs with
 * the previous run: created, fast-forward, rewritten (rebase, amend, force-push) or deleted.
 */
export class HistoryIngestService {
  private readonly active = new Map<string, ActiveRun>();
  private readonly rerun = new Set<string>();
  private readonly batchSize: number;
  private readonly newId: () => string;
  private readonly clock: () => number;

  constructor(
    private readonly db: BuddyDb,
    private readonly resolveRoot: (projectId: string) => string,
    private readonly opts: HistoryIngestOptions = {},
  ) {
    this.batchSize = opts.batchSize ?? DEFAULT_BATCH;
    this.newId = opts.newId ?? randomUUID;
    this.clock = opts.clock ?? Date.now;
  }

  /** Runs left "running" by a Buddy that stopped are marked interrupted; the next run continues their work. */
  recoverInterrupted(): void {
    this.db.update(kbSnapshots).set({ status: "interrupted", finishedAt: this.clock() }).where(eq(kbSnapshots.status, "running")).run();
  }

  /**
   * Starts a run and returns its snapshot id. If one is already running, returns that one's id and runs once more
   * when it finishes, so a change made during a run (a new commit, a rebase) is picked up.
   */
  start(projectId: string): string {
    const running = this.active.get(projectId);
    if (running) {
      this.rerun.add(projectId);
      return running.snapshotId;
    }
    const snapshotId = this.newId();
    this.db.insert(kbSnapshots).values({ id: snapshotId, projectId, status: "running", startedAt: this.clock() }).run();
    const abort = new AbortController();
    const promise = this.execute(projectId, snapshotId, abort.signal).finally(() => {
      this.active.delete(projectId);
      if (this.rerun.delete(projectId) && !abort.signal.aborted) this.start(projectId);
    });
    this.active.set(projectId, { snapshotId, promise, abort });
    return snapshotId;
  }

  isRunning(projectId: string): boolean {
    return this.active.has(projectId);
  }

  /** Stops a project's run (it is removed, or collection was paused). What was stored stays. */
  cancel(projectId: string): void {
    this.rerun.delete(projectId);
    this.active.get(projectId)?.abort.abort();
  }

  async shutdown(): Promise<void> {
    for (const id of [...this.active.keys()]) this.cancel(id);
    await this.idle();
  }

  /** Resolves when no run is active, follow-up runs included. For tests and shutdown. */
  async idle(): Promise<void> {
    while (this.active.size > 0) await Promise.allSettled([...this.active.values()].map((r) => r.promise));
  }

  private async execute(projectId: string, snapshotId: string, signal: AbortSignal): Promise<void> {
    let mark = performance.now();
    const stage = (name: HistoryStage["stage"], count?: number) => {
      const now = performance.now();
      try {
        this.opts.onStage?.(projectId, { stage: name, ms: Math.round(now - mark), ...(count === undefined ? {} : { count }) });
      } catch {
        // reporting is diagnostic only; it must never fail a run
      }
      mark = now;
    };
    try {
      const root = this.resolveRoot(projectId);
      const refs = must(await listRefs(root));
      const shallow = must(await isShallow(root));
      const head = must(await headCommit(root));
      const mainBranch = must(await defaultBranch(root, refs));
      const reachable = must(await listReachable(root));
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("refs", refs.length);

      const known = new Set(this.db.select({ sha: kbCommits.sha }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all().map((r) => r.sha));
      const missing = reachable.filter((sha) => !known.has(sha));
      const identities = new IdentityCache(this.db, projectId, this.newId);
      let added = 0;
      for (let i = 0; i < missing.length; i += this.batchSize) {
        const batch = must(await readCommits(root, missing.slice(i, i + this.batchSize)));
        if (signal.aborted) return this.interrupted(snapshotId);
        this.db.transaction(() => {
          for (const c of batch) added += this.storeCommit(projectId, snapshotId, c, identities);
        });
        await new Promise((r) => setImmediate(r)); // let other requests in between batches
      }
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("commits", added);

      const reachableSet = new Set(reachable);
      await this.readConflicts(projectId, root, reachableSet, signal);
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("conflicts");
      const reachabilityChanged = this.updateReachability(projectId, reachableSet);
      await resolvePeople(this.db, projectId, root, this.newId, this.clock);
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("people");
      await this.reconcileRefs(projectId, snapshotId, root, refs, signal);
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("ref events");
      // derived data depends only on which commits are reachable (and on the rules): rebuild when either changed
      // refs matter too: a new tag adds no commits but can end a milestone
      const previous = this.previousCompleted(projectId);
      if (known.size > 0 && previous.derivedVersion < SCRUBBED_SINCE) await this.scrub(projectId);
      if (added > 0 || reachabilityChanged > 0 || previous.refsDigest !== digest(refs) || previous.derivedVersion < DERIVED_VERSION) {
        await rebuildCoChange(this.db, projectId);
        stage("co-change");
        await rebuildRelations(this.db, projectId, this.clock);
        stage("relations");
        const tip = mainBranch ? (refs.find((r) => r.name === mainBranch)?.tip ?? null) : null;
        must(await rebuildMilestones(this.db, projectId, root, tip, { clock: this.clock }));
        stage("milestones");
        rebuildBranchLines(this.db, projectId, tip, this.clock);
        stage("branch lines");
        if (signal.aborted) return this.interrupted(snapshotId);
      }
      const docs = head ? must(await registerDocs(this.db, projectId, root, head, snapshotId, { clock: this.clock, ...(this.opts.readBlobs ? { readBlobs: this.opts.readBlobs } : {}) })) : null;
      if (signal.aborted) return this.interrupted(snapshotId);
      stage("docs");

      this.db
        .update(kbSnapshots)
        .set({ status: "completed", finishedAt: this.clock(), head, refsDigest: digest(refs), isShallow: shallow, commitsAdded: added, refsSeen: refs.length, docsLeftOut: docs?.leftOut ?? 0, defaultBranch: mainBranch, derivedVersion: DERIVED_VERSION })
        .where(eq(kbSnapshots.id, snapshotId))
        .run();
    } catch (err) {
      if (signal.aborted) return this.interrupted(snapshotId);
      if (!(err instanceof ReadFailed)) this.opts.onError?.(projectId, err);
      const message = err instanceof Error ? err.message : String(err);
      this.db.update(kbSnapshots).set({ status: "failed", finishedAt: this.clock(), error: message.slice(0, 500) }).where(eq(kbSnapshots.id, snapshotId)).run();
      return;
    }
    try {
      this.opts.onCompleted?.(projectId);
    } catch (err) {
      this.opts.onError?.(projectId, err);
    }
  }

  /** Removes what Buddy versions before SCRUBBED_SINCE stored and shouldn't have: secret-looking paths, credentials in messages. */
  private async scrub(projectId: string): Promise<void> {
    const secretPaths = this.db
      .selectDistinct({ path: kbCommitFiles.path })
      .from(kbCommitFiles)
      .where(eq(kbCommitFiles.projectId, projectId))
      .all()
      .map((r) => r.path)
      .filter(isSecretPath);
    for (let i = 0; i < secretPaths.length; i += 500) {
      const batch = secretPaths.slice(i, i + 500);
      this.db.transaction(() => {
        this.db.delete(kbCommitFiles).where(and(eq(kbCommitFiles.projectId, projectId), inArray(kbCommitFiles.path, batch))).run();
        this.db.delete(kbMergeConflicts).where(and(eq(kbMergeConflicts.projectId, projectId), inArray(kbMergeConflicts.path, batch))).run();
      });
    }
    const rows = this.db.select({ id: kbCommits.id, subject: kbCommits.subject, body: kbCommits.body }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all();
    for (let i = 0; i < rows.length; i += this.batchSize * 8) {
      this.db.transaction(() => {
        for (const r of rows.slice(i, i + this.batchSize * 8)) {
          const subject = redact(r.subject);
          const body = redact(r.body);
          if (subject.count + body.count > 0) this.db.update(kbCommits).set({ subject: subject.text, body: body.text }).where(eq(kbCommits.id, r.id)).run();
        }
      });
      await new Promise((r) => setImmediate(r));
    }
  }

  /** The project's latest completed run: its derived-data version (0 before any) and refs digest. */
  private previousCompleted(projectId: string): { derivedVersion: number; refsDigest: string | null } {
    const row = this.db
      .select({ v: kbSnapshots.derivedVersion, refsDigest: kbSnapshots.refsDigest })
      .from(kbSnapshots)
      .where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed")))
      .orderBy(desc(kbSnapshots.startedAt), desc(sql`rowid`))
      .limit(1)
      .get();
    return { derivedVersion: row?.v ?? 0, refsDigest: row?.refsDigest ?? null };
  }

  private interrupted(snapshotId: string): void {
    // updates nothing if the project (and with it the snapshot) was removed
    this.db.update(kbSnapshots).set({ status: "interrupted", finishedAt: this.clock() }).where(eq(kbSnapshots.id, snapshotId)).run();
  }

  /** Returns 1 if the commit was new. */
  private storeCommit(projectId: string, snapshotId: string, c: HistoryCommit, identities: IdentityCache): number {
    const inserted = this.db
      .insert(kbCommits)
      .values({
        projectId,
        sha: c.sha,
        authorIdentityId: identities.idFor(c.author.name, c.author.email),
        committerIdentityId: identities.idFor(c.committer.name, c.committer.email),
        authoredAt: c.authoredAt,
        committedAt: c.committedAt,
        // a credential pasted into a message is blanked before it is stored, not only before it is sent
        subject: redact(c.subject).text,
        body: redact(c.body).text,
        parentCount: c.parents.length,
        isMerge: c.parents.length > 1,
        reachable: true,
        firstSeenSnapshotId: snapshotId,
      })
      .onConflictDoNothing()
      .run();
    if (inserted.changes === 0) return 0;
    c.parents.forEach((parentSha, position) => this.db.insert(kbCommitParents).values({ projectId, childSha: c.sha, parentSha, position }).onConflictDoNothing().run());
    for (const f of c.files) {
      if (isSecretPath(f.path)) continue; // secret-looking names are never stored (as in the file index)
      const oldPath = f.oldPath && isSecretPath(f.oldPath) ? null : f.oldPath;
      this.db.insert(kbCommitFiles).values({ projectId, sha: c.sha, path: f.path, changeKind: f.changeKind, oldPath, added: f.added, removed: f.removed }).onConflictDoNothing().run();
    }
    for (const co of c.coauthors) {
      this.db.insert(kbCommitCoauthors).values({ projectId, sha: c.sha, identityId: identities.idFor(co.name, co.email) }).onConflictDoNothing().run();
    }
    return 1;
  }

  /**
   * Reads which files the reachable merges not yet checked had to resolve. Never fails the run: with a Git older than
   * 2.36, or when Git can't do it, the merges stay unchecked (reported as such) and a later run tries again.
   */
  private async readConflicts(projectId: string, root: string, reachable: Set<string>, signal: AbortSignal): Promise<void> {
    const pending = this.db
      .select({ sha: kbCommits.sha })
      .from(kbCommits)
      .where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.isMerge, true), eq(kbCommits.mergeConflictsChecked, false)))
      .all()
      .map((r) => r.sha)
      .filter((sha) => reachable.has(sha));
    if (pending.length === 0) return;
    const version = await (this.opts.gitVersion ?? gitVersion)(root);
    if (!version.ok || !supportsRemergeDiff(version.value)) return;
    const read = this.opts.readMergeConflicts ?? readMergeConflicts;
    for (let i = 0; i < pending.length; i += MERGE_BATCH) {
      const r = await read(root, pending.slice(i, i + MERGE_BATCH));
      if (signal.aborted || !r.ok) return;
      this.db.transaction(() => {
        for (const [sha, paths] of r.value) {
          for (const path of paths) if (!isSecretPath(path)) this.db.insert(kbMergeConflicts).values({ projectId, sha, path }).onConflictDoNothing().run();
          this.db.update(kbCommits).set({ mergeConflictsChecked: true }).where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.sha, sha))).run();
        }
      });
      await new Promise((r) => setImmediate(r));
    }
  }

  /** Returns how many commits became reachable or unreachable. */
  private updateReachability(projectId: string, reachable: Set<string>): number {
    const rows = this.db.select({ id: kbCommits.id, sha: kbCommits.sha, reachable: kbCommits.reachable }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all();
    const nowReachable: number[] = [];
    const nowUnreachable: number[] = [];
    for (const r of rows) {
      const is = reachable.has(r.sha);
      if (is && !r.reachable) nowReachable.push(r.id);
      if (!is && r.reachable) nowUnreachable.push(r.id);
    }
    this.db.transaction(() => {
      for (let i = 0; i < nowReachable.length; i += 500) this.db.update(kbCommits).set({ reachable: true }).where(inArray(kbCommits.id, nowReachable.slice(i, i + 500))).run();
      for (let i = 0; i < nowUnreachable.length; i += 500) this.db.update(kbCommits).set({ reachable: false }).where(inArray(kbCommits.id, nowUnreachable.slice(i, i + 500))).run();
    });
    return nowReachable.length + nowUnreachable.length;
  }

  private async reconcileRefs(projectId: string, snapshotId: string, root: string, current: HistoryRef[], signal: AbortSignal): Promise<void> {
    const stored = new Map(this.db.select().from(kbRefs).where(eq(kbRefs.projectId, projectId)).all().map((r) => [r.name, r]));
    const now = this.clock();
    const changes: (() => void)[] = [];
    const event = (refName: string, kind: (typeof kbRefEvents.$inferInsert)["kind"], oldSha: string | null, newSha: string | null) =>
      changes.push(() => this.db.insert(kbRefEvents).values({ projectId, snapshotId, refName, kind, oldSha, newSha, at: now }).run());

    for (const ref of current) {
      const before = stored.get(ref.name);
      stored.delete(ref.name);
      if (!before) {
        changes.push(() => this.db.insert(kbRefs).values({ projectId, name: ref.name, kind: ref.kind, tipSha: ref.tip, firstSeenSnapshotId: snapshotId, lastSeenSnapshotId: snapshotId, deleted: false }).run());
        event(ref.name, "created", null, ref.tip);
        continue;
      }
      if (before.deleted) event(ref.name, "created", null, ref.tip);
      else if (before.tipSha !== ref.tip) {
        // an old tip Git no longer has can't be an ancestor: that is a rewrite too
        const forward = await isAncestor(root, before.tipSha, ref.tip);
        if (signal.aborted) return;
        event(ref.name, forward.ok && forward.value ? "fast_forward" : "rewritten", before.tipSha, ref.tip);
      }
      changes.push(() =>
        this.db.update(kbRefs).set({ kind: ref.kind, tipSha: ref.tip, lastSeenSnapshotId: snapshotId, deleted: false }).where(and(eq(kbRefs.projectId, projectId), eq(kbRefs.name, ref.name))).run(),
      );
    }
    for (const gone of stored.values()) {
      if (gone.deleted) continue;
      changes.push(() => this.db.update(kbRefs).set({ deleted: true }).where(and(eq(kbRefs.projectId, projectId), eq(kbRefs.name, gone.name))).run());
      event(gone.name, "deleted", gone.tipSha, null);
    }
    this.db.transaction(() => {
      for (const change of changes) change();
    });
  }
}

/** Every ref and its tip, so a later run can tell at a glance that nothing moved. */
function digest(refs: HistoryRef[]): string {
  const lines = refs.map((r) => `${r.name} ${r.tip}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** Identity ids by (name, email) as Git recorded them, created on first sight. */
class IdentityCache {
  private readonly ids = new Map<string, string>();

  constructor(
    private readonly db: BuddyDb,
    private readonly projectId: string,
    private readonly newId: () => string,
  ) {
    for (const r of db.select().from(kbIdentities).where(eq(kbIdentities.projectId, projectId)).all()) this.ids.set(key(r.name, r.email), r.id);
  }

  idFor(name: string, email: string): string {
    const k = key(name, email);
    let id = this.ids.get(k);
    if (!id) {
      id = this.newId();
      this.db.insert(kbIdentities).values({ id, projectId: this.projectId, name, email }).run();
      this.ids.set(k, id);
    }
    return id;
  }
}

const key = (name: string, email: string) => `${name}\u0000${email}`;
