import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { kbClaimEvidence, kbClaims, kbCommits, kbDocs, kbInsights, kbNodes, kbSnapshots, memories, type BuddyDb } from "@buddy/database";
import { DERIVED_VERSION } from "./ingest";

type InsightRow = Pick<typeof kbInsights.$inferSelect, "id" | "projectId" | "kind" | "createdAt" | "analysisVersion" | "snapshotId">;

/**
 * Why each insight may no longer match the project, or null while it does: evidence it cites changed or is gone, or
 * an older analysis made it. The project explanation also goes stale when new commits arrive. Stale insights stay
 * readable; this only says that making them again may give a different result.
 */
export function staleReasons(db: BuddyDb, insights: InsightRow[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (insights.length === 0) return out;
  const evidence = db
    .select({ insightId: kbClaims.insightId, e: kbClaimEvidence })
    .from(kbClaimEvidence)
    .innerJoin(kbClaims, eq(kbClaims.id, kbClaimEvidence.claimId))
    .where(inArray(kbClaims.insightId, insights.map((i) => i.id)))
    .all();
  const byInsight = new Map<string, (typeof kbClaimEvidence.$inferSelect)[]>();
  for (const { insightId, e } of evidence) byInsight.set(insightId, [...(byInsight.get(insightId) ?? []), e]);

  for (const insight of insights) {
    out.set(insight.id, reasonFor(db, insight, byInsight.get(insight.id) ?? []));
  }
  return out;
}

function reasonFor(db: BuddyDb, insight: InsightRow, evidence: (typeof kbClaimEvidence.$inferSelect)[]): string | null {
  if (insight.analysisVersion < DERIVED_VERSION) return "It was made by an earlier version of Buddy's analysis; making it again may give a different result.";
  const { projectId } = insight;
  for (const e of evidence) {
    if (e.refType === "commit" && e.sha) {
      const c = db.select({ reachable: kbCommits.reachable }).from(kbCommits).where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.sha, e.sha))).get();
      if (!c?.reachable) return `A commit it cites (${e.sha.slice(0, 7)}) is no longer on any branch.`;
    } else if (e.refType === "doc" && e.path) {
      const d = db.select({ blobSha: kbDocs.blobSha }).from(kbDocs).where(and(eq(kbDocs.projectId, projectId), eq(kbDocs.path, e.path))).get();
      if (!d) return `A doc it cites (${e.path}) was removed.`;
      if (d.blobSha !== e.blobSha) return `A doc it cites (${e.path}) has changed since.`;
    } else if (e.refType === "memory" && e.memoryId) {
      const m = db.select({ updatedAt: memories.updatedAt }).from(memories).where(and(eq(memories.projectId, projectId), eq(memories.id, e.memoryId))).get();
      if (!m) return "A note it cites was deleted.";
      if (m.updatedAt > insight.createdAt) return "A note it cites was edited since.";
    } else if (e.refType === "node" && e.nodeId) {
      const n = db.select({ id: kbNodes.id }).from(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.id, e.nodeId))).get();
      if (!n) return `A ${e.role === "branch_line" ? "branch line" : "milestone"} it cites no longer exists.`;
    }
  }
  if (insight.kind === "project_summary" && insight.snapshotId) {
    const since = newCommitsSince(db, projectId, insight.snapshotId);
    if (since > 0) return `The project has moved on: ${since} new commit${since === 1 ? "" : "s"} since it was made.`;
  }
  return null;
}

/** Reachable commits first collected by a run that started after the given one. */
function newCommitsSince(db: BuddyDb, projectId: string, snapshotId: string): number {
  const made = db.select({ startedAt: kbSnapshots.startedAt }).from(kbSnapshots).where(eq(kbSnapshots.id, snapshotId)).get();
  if (!made) return 0;
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(kbCommits)
      .innerJoin(kbSnapshots, eq(kbSnapshots.id, kbCommits.firstSeenSnapshotId))
      .where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.reachable, true), gt(kbSnapshots.startedAt, made.startedAt)))
      .get()?.n ?? 0
  );
}

/** Records every insight's staleness for the project, as of now; run after each collection. */
export function recordStaleness(db: BuddyDb, projectId: string): void {
  const rows = db
    .select({ id: kbInsights.id, projectId: kbInsights.projectId, kind: kbInsights.kind, createdAt: kbInsights.createdAt, analysisVersion: kbInsights.analysisVersion, snapshotId: kbInsights.snapshotId, stale: kbInsights.stale, staleReason: kbInsights.staleReason })
    .from(kbInsights)
    .where(eq(kbInsights.projectId, projectId))
    .all();
  const reasons = staleReasons(db, rows);
  db.transaction(() => {
    for (const r of rows) {
      const reason = reasons.get(r.id) ?? null;
      if (r.stale === (reason !== null) && r.staleReason === reason) continue;
      db.update(kbInsights).set({ stale: reason !== null, staleReason: reason }).where(eq(kbInsights.id, r.id)).run();
    }
  });
}
