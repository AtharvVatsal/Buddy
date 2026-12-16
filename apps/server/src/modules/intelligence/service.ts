import { eq } from "drizzle-orm";
import { kbProjectState, type BuddyDb } from "@buddy/database";
import type { IntelligenceState, UpdateIntelligenceState } from "@buddy/shared";

/**
 * Per-project switches for the project knowledge base. Collecting the knowledge comes later; this service only
 * records whether a project takes part. Turning it off or pausing never deletes anything.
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
      enabledAt: row?.enabledAt != null ? new Date(row.enabledAt).toISOString() : null,
    };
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
