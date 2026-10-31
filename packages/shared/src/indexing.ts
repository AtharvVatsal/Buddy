import { z } from "zod";

export const IndexRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  status: z.enum(["running", "completed", "failed"]),
  trigger: z.enum(["auto", "manual"]),
  /** Only meaningful while `status` is `running`. */
  phase: z.enum(["listing", "scanning"]).nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** Known once listing has finished. */
  filesTotal: z.number().int().nonnegative().nullable(),
  filesProcessed: z.number().int().nonnegative(),
  filesAdded: z.number().int().nonnegative(),
  filesUpdated: z.number().int().nonnegative(),
  filesRemoved: z.number().int().nonnegative(),
  filesUnchanged: z.number().int().nonnegative(),
  /** Secret-looking files that were skipped. Only a count is kept, never the names. */
  excludedSecrets: z.number().int().nonnegative(),
  /** Symlinks, special files and vendored folders that were skipped. */
  excludedOther: z.number().int().nonnegative(),
  /** True when the repository exceeded the file limit and only part was indexed. */
  truncated: z.boolean(),
  error: z.string().nullable(),
});
export type IndexRun = z.infer<typeof IndexRunSchema>;

/** `run` is null for a project that has never been indexed. */
export const IndexStatusSchema = z.object({ run: IndexRunSchema.nullable() });
export type IndexStatus = z.infer<typeof IndexStatusSchema>;

export const LanguageStatSchema = z.object({
  language: z.string(),
  files: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
});
export type LanguageStat = z.infer<typeof LanguageStatSchema>;

export const IndexSummarySchema = z.object({
  /** When the last *completed* run finished; null if there has been none. */
  indexedAt: z.iso.datetime().nullable(),
  fileCount: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  totalLines: z.number().int().nonnegative(),
  testFileCount: z.number().int().nonnegative(),
  /** Code and markup languages, largest (by lines) first. */
  languages: z.array(LanguageStatSchema),
  /** Top-level folders by file count. */
  topFolders: z.array(z.object({ name: z.string(), files: z.number().int().nonnegative() })),
  /** Well-known files at the repository root (README, manifests, CI, Docker…). */
  notableFiles: z.array(z.object({ path: z.string(), label: z.string() })),
});
export type IndexSummary = z.infer<typeof IndexSummarySchema>;
