import { and, count, desc, eq, sql } from "drizzle-orm";
import { kbCommits, kbDocs, kbNodes, kbPeople, kbProjectState, kbRefs, kbSnapshots, type BuddyDb } from "@buddy/database";
import { MAX_DOCS } from "./docs";
import { MAX_COCHANGE_FILES, MIN_COCHANGE_COMMITS } from "./cochange";
import { PAUSE_DAYS } from "./milestones";
import type { CollectionCoverage, CollectionRun, IntelligenceState, UpdateIntelligenceState } from "@buddy/shared";

const iso = (ms: number) => new Date(ms).toISOString();
// two runs can start in the same millisecond: then the one stored last is the later one
const LATEST_FIRST = [desc(kbSnapshots.startedAt), desc(sql`rowid`)];

/**
 * Per-project switches for the project knowledge base, and what collection has gathered so far. Turning it off or
 * pausing never deletes anything.
 */
export class IntelligenceService {
  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The project must exist; callers check that first. */
  state(projectId: string): IntelligenceState {
    const row = this.db.select().from(kbProjectState).where(eq(kbProjectState.projectId, projectId)).get();
    return {
      enabled: row?.enabled ?? false,
      collectionPaused: row?.collectionPaused ?? false,
      enabledAt: row?.enabledAt != null ? iso(row.enabledAt) : null,
      collection: this.collection(projectId),
    };
  }

  /** Whether the project's history should be collected now: switched on and not paused. */
  isCollecting(projectId: string): boolean {
    const row = this.db.select().from(kbProjectState).where(eq(kbProjectState.projectId, projectId)).get();
    return !!row?.enabled && !row.collectionPaused;
  }

  /** Whether a collection run has completed for the project, so there is history to answer from. */
  hasCollected(projectId: string): boolean {
    return this.collectedAt(projectId) !== null;
  }

  /** When the latest completed collection run finished (ms), or null before the first. */
  collectedAt(projectId: string): number | null {
    const completed = this.db
      .select({ startedAt: kbSnapshots.startedAt, finishedAt: kbSnapshots.finishedAt })
      .from(kbSnapshots)
      .where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed")))
      .orderBy(...LATEST_FIRST)
      .limit(1)
      .get();
    return completed ? (completed.finishedAt ?? completed.startedAt) : null;
  }

  collectingProjects(): string[] {
    return this.db
      .select({ id: kbProjectState.projectId })
      .from(kbProjectState)
      .where(and(eq(kbProjectState.enabled, true), eq(kbProjectState.collectionPaused, false)))
      .all()
      .map((r) => r.id);
  }

  private collection(projectId: string): IntelligenceState["collection"] {
    const latest = this.db.select().from(kbSnapshots).where(eq(kbSnapshots.projectId, projectId)).orderBy(...LATEST_FIRST).limit(1).get();
    const lastRun: CollectionRun | null = latest
      ? { status: latest.status, startedAt: iso(latest.startedAt), finishedAt: latest.finishedAt != null ? iso(latest.finishedAt) : null, commitsAdded: latest.commitsAdded, error: latest.error }
      : null;
    const completed = this.db
      .select()
      .from(kbSnapshots)
      .where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed")))
      .orderBy(...LATEST_FIRST)
      .limit(1)
      .get();
    if (!completed) return { lastRun, coverage: null, limits: [] };

    const commitCounts = this.db
      .select({ reachable: kbCommits.reachable, isMerge: kbCommits.isMerge, checked: kbCommits.mergeConflictsChecked, n: count() })
      .from(kbCommits)
      .where(eq(kbCommits.projectId, projectId))
      .groupBy(kbCommits.reachable, kbCommits.isMerge, kbCommits.mergeConflictsChecked)
      .all();
    const sum = (f: (r: (typeof commitCounts)[number]) => boolean) => commitCounts.filter(f).reduce((n, r) => n + r.n, 0);
    const people = this.db.select({ isBot: kbPeople.isBot, n: count() }).from(kbPeople).where(eq(kbPeople.projectId, projectId)).groupBy(kbPeople.isBot).all();
    const refs = this.db
      .select({ kind: kbRefs.kind, n: count() })
      .from(kbRefs)
      .where(and(eq(kbRefs.projectId, projectId), eq(kbRefs.deleted, false)))
      .groupBy(kbRefs.kind)
      .all();
    const refCount = (kind: string) => refs.find((r) => r.kind === kind)?.n ?? 0;
    const nodes = this.db.select({ kind: kbNodes.kind, n: count() }).from(kbNodes).where(eq(kbNodes.projectId, projectId)).groupBy(kbNodes.kind).all();
    const nodeCount = (kind: string) => nodes.find((r) => r.kind === kind)?.n ?? 0;
    const coverage: CollectionCoverage = {
      asOf: iso(completed.finishedAt ?? completed.startedAt),
      commits: sum((r) => r.reachable),
      unreachableCommits: sum((r) => !r.reachable),
      merges: sum((r) => r.reachable && r.isMerge),
      mergesUnchecked: sum((r) => r.reachable && r.isMerge && !r.checked),
      people: people.find((r) => !r.isBot)?.n ?? 0,
      bots: people.find((r) => r.isBot)?.n ?? 0,
      branches: refCount("branch"),
      remoteBranches: refCount("remote_branch"),
      tags: refCount("tag"),
      docs: this.db.select({ n: count() }).from(kbDocs).where(eq(kbDocs.projectId, projectId)).get()?.n ?? 0,
      defaultBranch: completed.defaultBranch,
      milestones: nodeCount("milestone"),
      branchLines: nodeCount("branch_line"),
      fixes: nodeCount("fix"),
      shallow: completed.isShallow ?? false,
      head: completed.head,
    };
    const limits = [
      "Only commits that a branch or tag reaches are read: stashes, and commits dropped before Buddy first looked, aren't included.",
      "Merge commits are recorded without file changes of their own.",
      "Files with secret-looking names (.env, keys, certificates) are never recorded, and keys, tokens and passwords in commit messages are blanked.",
      `Files that change together are counted from commits touching at most ${MAX_COCHANGE_FILES} files, and only pairs seen in at least ${MIN_COCHANGE_COMMITS} commits; renamed files aren't followed.`,
      `Milestones are candidates cut by rules (tags, version changes, changelog versions, pauses of ${PAUSE_DAYS} days or more), not confirmed releases.`,
      "Fixes and reverts are only what commit messages state (fix: subjects, fixes/closes/resolves #n, Fixes: trailers, Git's revert message).",
    ];
    if (!coverage.defaultBranch) {
      limits.push("No default branch was found (no origin/HEAD, and no main, master, trunk or develop branch), so there are no milestone candidates or branch lines.");
    }
    if (completed.docsLeftOut > 0) limits.push(`Only the first ${MAX_DOCS.toLocaleString("en")} docs are registered (${completed.docsLeftOut} more weren't).`);
    if (coverage.mergesUnchecked > 0) {
      const n = coverage.mergesUnchecked;
      limits.push(`For ${n} ${n === 1 ? "merge, the files it" : "merges, the files they"} had to resolve couldn't be read: that needs Git 2.36 or newer.`);
    }
    if (coverage.shallow) limits.push("This is a shallow clone: commits older than the ones it contains aren't available.");
    if (coverage.remoteBranches > 0) limits.push("Remote branches are as of the last fetch: Buddy never fetches.");
    return { lastRun, coverage, limits };
  }

  update(projectId: string, change: UpdateIntelligenceState): IntelligenceState {
    const current = this.db.select().from(kbProjectState).where(eq(kbProjectState.projectId, projectId)).get();
    const now = this.clock();
    const enabled = change.enabled ?? current?.enabled ?? false;
    const row = {
      projectId,
      enabled,
      collectionPaused: change.collectionPaused ?? current?.collectionPaused ?? false,
      // the first time only: turning it off and on again keeps the original moment
      enabledAt: current?.enabledAt ?? (enabled ? now : null),
      updatedAt: now,
    };
    this.db.insert(kbProjectState).values(row).onConflictDoUpdate({ target: kbProjectState.projectId, set: row }).run();
    return this.state(projectId);
  }
}
