import { and, eq } from "drizzle-orm";
import { attentionDismissals, type BuddyDb } from "@buddy/database";
import type { AttentionDismissReason, AttentionKind } from "@buddy/shared";

export interface Dismissal {
  kind: AttentionKind;
  fingerprint: string;
  reason: AttentionDismissReason;
  dismissedAt: number;
}

/** Which version of each attention item the developer dismissed: one per project and kind. */
export class DismissalStore {
  constructor(private readonly db: BuddyDb) {}

  list(projectId: string): Map<AttentionKind, Dismissal> {
    const rows = this.db.select().from(attentionDismissals).where(eq(attentionDismissals.projectId, projectId)).all();
    // kind and reason were validated when stored (DismissAttentionInputSchema)
    return new Map(rows.map((r) => [r.kind as AttentionKind, { kind: r.kind as AttentionKind, fingerprint: r.fingerprint, reason: r.reason as AttentionDismissReason, dismissedAt: r.dismissedAt }]));
  }

  /** Replaces an earlier dismissal of the same kind. */
  put(projectId: string, d: Dismissal): void {
    this.db
      .insert(attentionDismissals)
      .values({ projectId, ...d })
      .onConflictDoUpdate({ target: [attentionDismissals.projectId, attentionDismissals.kind], set: { fingerprint: d.fingerprint, reason: d.reason, dismissedAt: d.dismissedAt } })
      .run();
  }

  remove(projectId: string, kind: AttentionKind): void {
    this.db.delete(attentionDismissals).where(and(eq(attentionDismissals.projectId, projectId), eq(attentionDismissals.kind, kind))).run();
  }
}
