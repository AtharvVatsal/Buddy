import { eq } from "drizzle-orm";
import { kbProjectState, type BuddyDb } from "@buddy/database";
import { DataControlsSchema, type DataControls, type UpdateDataControls } from "@buddy/shared";

const ALL = (on: boolean) => ({ commitMessages: on, filePaths: on, docText: on, noteText: on, codeExcerpts: on });

/** Local endpoints keep inference on the machine, so they start with everything on; cloud starts off and not allowed. */
export const DEFAULT_DATA_CONTROLS: DataControls = { cloudAllowed: false, local: ALL(true), cloud: ALL(false), excludedPaths: [] };

/** A project's data controls, kept with its knowledge switches. Turning collection off or on never changes them. */
export class DataControlsService {
  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
  ) {}

  get(projectId: string): DataControls {
    const row = this.db.select({ value: kbProjectState.dataControls }).from(kbProjectState).where(eq(kbProjectState.projectId, projectId)).get();
    if (!row?.value) return structuredClone(DEFAULT_DATA_CONTROLS);
    try {
      return DataControlsSchema.parse(JSON.parse(row.value));
    } catch {
      // a damaged value falls back to the defaults, which never allow the cloud
      return structuredClone(DEFAULT_DATA_CONTROLS);
    }
  }

  update(projectId: string, change: UpdateDataControls): DataControls {
    const current = this.get(projectId);
    const next: DataControls = {
      cloudAllowed: change.cloudAllowed ?? current.cloudAllowed,
      local: { ...current.local, ...change.local },
      cloud: { ...current.cloud, ...change.cloud },
      excludedPaths: change.excludedPaths ? [...new Set(change.excludedPaths)] : current.excludedPaths,
    };
    const value = JSON.stringify(next);
    const now = this.clock();
    this.db
      .insert(kbProjectState)
      .values({ projectId, dataControls: value, updatedAt: now })
      .onConflictDoUpdate({ target: kbProjectState.projectId, set: { dataControls: value, updatedAt: now } })
      .run();
    return next;
  }
}
