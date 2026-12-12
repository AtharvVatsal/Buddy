import { eq } from "drizzle-orm";
import { appSettings, type BuddyDb } from "@buddy/database";
import { AgentSettingsSchema, DEFAULT_SETTINGS, IndexingSettingsSchema, PrivacySettingsSchema, type Settings, type UpdateSettingsInput } from "@buddy/shared";

/** One row per section, keyed by the section name, so a damaged section can't take the others with it. */
const SECTIONS = { privacy: PrivacySettingsSchema, agents: AgentSettingsSchema, indexing: IndexingSettingsSchema } as const;
type Section = keyof typeof SECTIONS;

/**
 * The few preferences Buddy has (what it records, for how long, and what it tells agents). Held in memory after the
 * first read, because "is recording on?" is asked for every batch of agent events and "brief agents?" at every
 * session start.
 */
export class SettingsService {
  private current: Settings;

  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
  ) {
    this.current = { privacy: this.load("privacy"), agents: this.load("agents"), indexing: this.load("indexing") };
  }

  get(): Settings {
    return structuredClone(this.current);
  }

  get recordSessions(): boolean {
    return this.current.privacy.recordSessions;
  }

  get autoReindex(): boolean {
    return this.current.indexing.autoReindex;
  }

  get sessionBriefing(): boolean {
    return this.current.agents.sessionBriefing;
  }

  update(input: UpdateSettingsInput): Settings {
    const next: Settings = {
      privacy: PrivacySettingsSchema.parse({ ...this.current.privacy, ...input.privacy }),
      agents: AgentSettingsSchema.parse({ ...this.current.agents, ...input.agents }),
      indexing: IndexingSettingsSchema.parse({ ...this.current.indexing, ...input.indexing }),
    };
    for (const section of Object.keys(SECTIONS) as Section[]) {
      if (input[section] === undefined) continue;
      const value = JSON.stringify(next[section]);
      this.db
        .insert(appSettings)
        .values({ key: section, value, updatedAt: this.clock() })
        .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: this.clock() } })
        .run();
    }
    this.current = next;
    return this.get();
  }

  /** A damaged or hand-edited value falls back to the defaults rather than stopping Buddy. */
  private load<S extends Section>(section: S): Settings[S] {
    const row = this.db.select().from(appSettings).where(eq(appSettings.key, section)).get();
    if (!row) return structuredClone(DEFAULT_SETTINGS[section]);
    try {
      return SECTIONS[section].parse({ ...DEFAULT_SETTINGS[section], ...JSON.parse(row.value) }) as Settings[S];
    } catch {
      return structuredClone(DEFAULT_SETTINGS[section]);
    }
  }
}
