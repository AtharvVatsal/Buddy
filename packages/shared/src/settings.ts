import { z } from "zod";

/** Retention choices offered in the UI; the API accepts any whole number of days from 1 to 3650, or null (keep). */
export const RETENTION_CHOICES = [7, 30, 90, 365] as const;

export const PrivacySettingsSchema = z.object({
  /** When false, Buddy ignores agent activity events instead of recording them. */
  recordSessions: z.boolean(),
  /** Recorded sessions whose last activity is older than this many days are deleted. Null keeps them until deleted by hand. */
  sessionRetentionDays: z.number().int().min(1).max(3650).nullable(),
});
export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export const AgentSettingsSchema = z.object({
  /** When true, Buddy's hook hands a connected agent a short project briefing as each session starts. */
  sessionBriefing: z.boolean(),
});
export type AgentSettings = z.infer<typeof AgentSettingsSchema>;

export const IndexingSettingsSchema = z.object({
  /** When true, Buddy watches project folders and re-indexes (and re-analyses) after files change. */
  autoReindex: z.boolean(),
});
export type IndexingSettings = z.infer<typeof IndexingSettingsSchema>;

export const SettingsSchema = z.object({ privacy: PrivacySettingsSchema, agents: AgentSettingsSchema, indexing: IndexingSettingsSchema });
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = { privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } };

export const UpdateSettingsSchema = z.object({ privacy: PrivacySettingsSchema.partial().optional(), agents: AgentSettingsSchema.partial().optional(), indexing: IndexingSettingsSchema.partial().optional() }).strict();
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

export const BackupFileSchema = z.object({
  name: z.string(),
  path: z.string(),
  createdAt: z.iso.datetime(),
  sizeBytes: z.number().int().nonnegative(),
});
export type BackupFile = z.infer<typeof BackupFileSchema>;

export const StorageSummarySchema = z.object({
  dataDir: z.string(),
  databaseFile: z.string(),
  /** Database plus its write-ahead log. */
  databaseBytes: z.number().int().nonnegative(),
  counts: z.object({
    projects: z.number().int().nonnegative(),
    memories: z.number().int().nonnegative(),
    sessions: z.number().int().nonnegative(),
    sessionEvents: z.number().int().nonnegative(),
    indexedFiles: z.number().int().nonnegative(),
    symbols: z.number().int().nonnegative(),
  }),
  backups: z.array(BackupFileSchema),
  backupsDir: z.string(),
});
export type StorageSummary = z.infer<typeof StorageSummarySchema>;

export const PurgeResultSchema = z.object({ deletedSessions: z.number().int().nonnegative() });
export type PurgeResult = z.infer<typeof PurgeResultSchema>;
