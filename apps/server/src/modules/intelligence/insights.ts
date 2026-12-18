import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { kbClaimEvidence, kbClaims, kbInsights, kbSnapshots, type BuddyDb } from "@buddy/database";
import { AnswerContextSchema, type AnswerContext, type Claim, type EvidenceRef, type Insight } from "@buddy/shared";
import type { CheckedClaim } from "./claims";
import { DERIVED_VERSION } from "./ingest";
import { staleReasons } from "./staleness";

export const PROVIDER = "openai-compatible";

export interface NewInsight {
  projectId: string;
  kind: Insight["kind"];
  conversationId: string | null;
  model: string;
  promptVersion: string;
  claims: CheckedClaim[];
  dropped: Insight["dropped"];
  cannotTell: string[];
  context: AnswerContext;
  createdAt: number;
}

/** Stores an insight with its claims and what each rests on. Call inside the caller's transaction when it has one. */
export function storeInsight(db: BuddyDb, insight: NewInsight): string {
  const id = randomUUID();
  db.transaction(() => {
    db.insert(kbInsights)
      .values({
        id,
        projectId: insight.projectId,
        kind: insight.kind,
        conversationId: insight.conversationId,
        text: insight.claims.map((c) => c.text).join("\n"),
        provider: PROVIDER,
        model: insight.model,
        promptVersion: insight.promptVersion,
        analysisVersion: DERIVED_VERSION,
        snapshotId: latestSnapshotId(db, insight.projectId),
        createdAt: insight.createdAt,
        cannotTell: JSON.stringify(insight.cannotTell),
        dropped: JSON.stringify(insight.dropped),
        context: JSON.stringify(insight.context),
      })
      .run();
    insight.claims.forEach((c, ordinal) => {
      const claimId = randomUUID();
      db.insert(kbClaims)
        .values({ id: claimId, insightId: id, ordinal, text: c.text, label: c.label, confidence: c.confidence, confidenceReason: c.confidenceReason, validation: c.validation, alternativeTo: c.alternativeTo })
        .run();
      c.evidence.forEach(({ ref }, i) => db.insert(kbClaimEvidence).values({ claimId, ordinal: i, ...evidenceColumns(ref) }).run());
    });
  });
  return id;
}

/** Insights as the API shows them, by id; ids that don't exist are missing from the map. */
export function readInsights(db: BuddyDb, ids: string[]): Map<string, Insight> {
  const out = new Map<string, Insight>();
  if (ids.length === 0) return out;
  const rows = db.select().from(kbInsights).where(inArray(kbInsights.id, ids)).all();
  // checked as it is read, so an edited note shows at once rather than after the next collection
  const stale = staleReasons(db, rows);
  const claims = db.select().from(kbClaims).where(inArray(kbClaims.insightId, ids)).orderBy(asc(kbClaims.insightId), asc(kbClaims.ordinal)).all();
  const evidence = claims.length === 0 ? [] : db.select().from(kbClaimEvidence).where(inArray(kbClaimEvidence.claimId, claims.map((c) => c.id))).orderBy(asc(kbClaimEvidence.ordinal)).all();
  const evidenceByClaim = new Map<string, EvidenceRef[]>();
  for (const e of evidence) {
    const ref = refFromColumns(e);
    if (ref) evidenceByClaim.set(e.claimId, [...(evidenceByClaim.get(e.claimId) ?? []), ref]);
  }
  const claimsByInsight = new Map<string, Claim[]>();
  for (const c of claims) {
    const claim: Claim = { text: c.text, label: c.label, confidence: c.confidence, confidenceReason: c.confidenceReason, validation: c.validation, alternativeTo: c.alternativeTo, evidence: evidenceByClaim.get(c.id) ?? [] };
    claimsByInsight.set(c.insightId, [...(claimsByInsight.get(c.insightId) ?? []), claim]);
  }
  for (const r of rows) {
    const context = r.context ? AnswerContextSchema.safeParse(JSON.parse(r.context)) : null;
    out.set(r.id, {
      id: r.id,
      kind: r.kind === "project_summary" ? "project_summary" : "answer",
      claims: claimsByInsight.get(r.id) ?? [],
      dropped: JSON.parse(r.dropped) as Insight["dropped"],
      cannotTell: JSON.parse(r.cannotTell) as string[],
      context: context?.success ? context.data : null,
      model: r.model,
      createdAt: new Date(r.createdAt).toISOString(),
      reviewStatus: r.reviewStatus,
      stale: stale.get(r.id) ?? null,
    });
  }
  return out;
}

export function latestSnapshotId(db: BuddyDb, projectId: string): string | null {
  return (
    db
      .select({ id: kbSnapshots.id })
      .from(kbSnapshots)
      .where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed")))
      .orderBy(desc(kbSnapshots.startedAt))
      .limit(1)
      .get()?.id ?? null
  );
}

function evidenceColumns(ref: EvidenceRef) {
  switch (ref.type) {
    case "commit":
      return { refType: "commit" as const, sha: ref.sha };
    case "file":
      return { refType: "file" as const, path: ref.path, sha: ref.sha ?? null };
    case "doc":
      return { refType: "doc" as const, path: ref.path, blobSha: ref.blobSha };
    case "note":
      return { refType: "memory" as const, memoryId: ref.memoryId };
    case "milestone":
    case "branch_line":
      // which of the two is in the node itself; the role keeps it for reading back
      return { refType: "node" as const, nodeId: ref.nodeId, role: ref.type };
    case "fact":
      return { refType: "fact" as const, refName: ref.name };
  }
}

function refFromColumns(e: typeof kbClaimEvidence.$inferSelect): EvidenceRef | null {
  switch (e.refType) {
    case "commit":
      return e.sha ? { type: "commit", sha: e.sha } : null;
    case "file":
      return e.path ? { type: "file", path: e.path, ...(e.sha ? { sha: e.sha } : {}) } : null;
    case "doc":
      return e.path && e.blobSha ? { type: "doc", path: e.path, blobSha: e.blobSha } : null;
    case "memory":
      return e.memoryId ? { type: "note", memoryId: e.memoryId } : null;
    case "node":
      return e.nodeId ? { type: e.role === "branch_line" ? "branch_line" : "milestone", nodeId: e.nodeId } : null;
    case "fact":
      return e.refName === "history" || e.refName === "contributors" ? { type: "fact", name: e.refName } : null;
    default:
      return null;
  }
}
