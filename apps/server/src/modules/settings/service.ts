import { eq } from "drizzle-orm";
import { appSettings, type BuddyDb } from "@buddy/database";
import { DEFAULT_SETTINGS, PrivacySettingsSchema, type Settings, type UpdateSettingsInput } from "@buddy/shared";

const KEY = "privacy";

/**
 * The few preferences Buddy has (what it records, and for how long). Held in memory after the first read, because
 * the "is recording on?" question is asked for every batch of agent events.
 */
export class SettingsService {
  private current: Settings;

  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
  ) {
    this.current = this.load();
  }

  get(): Settings {
    return structuredClone(this.current);
  }

  get recordSessions(): boolean {
    return this.current.privacy.recordSessions;
  }

  update(input: UpdateSettingsInput): Settings {
    const privacy = PrivacySettingsSchema.parse({ ...this.current.privacy, ...input.privacy });
    this.db
      .insert(appSettings)
      .values({ key: KEY, value: JSON.stringify(privacy), updatedAt: this.clock() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify(privacy), updatedAt: this.clock() } })
      .run();
    this.current = { privacy };
    return this.get();
  }

  /** A damaged or hand-edited value falls back to the defaults rather than stopping Buddy. */
  private load(): Settings {
    const row = this.db.select().from(appSettings).where(eq(appSettings.key, KEY)).get();
    if (!row) return structuredClone(DEFAULT_SETTINGS);
    try {
      return { privacy: PrivacySettingsSchema.parse({ ...DEFAULT_SETTINGS.privacy, ...JSON.parse(row.value) }) };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }
}
