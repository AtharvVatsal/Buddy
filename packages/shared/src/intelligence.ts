import { z } from "zod";

/**
 * Knowledge collection for one project. `enabled` turns knowledge collection on for the project; `collectionPaused`
 * stops collecting without forgetting anything. Neither switch ever deletes knowledge. AI reasoning is a separate,
 * app-wide switch that belongs with the model provider's settings.
 */
/** One collection run over the project's Git history. */
export const CollectionRunSchema = z.object({
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  commitsAdded: z.number().int().nonnegative(),
  /** Why a failed run failed, in words. */
  error: z.string().nullable(),
});
export type CollectionRun = z.infer<typeof CollectionRunSchema>;

/** What the collected history holds, as of the latest completed run. */
export const CollectionCoverageSchema = z.object({
  asOf: z.string().datetime(),
  commits: z.number().int().nonnegative(),
  /** Kept from earlier runs although no branch or tag reaches them any more (rebased, amended, branch deleted). */
  unreachableCommits: z.number().int().nonnegative(),
  merges: z.number().int().nonnegative(),
  /** Reachable merges whose resolved files couldn't be read (Git older than 2.36, or Git failed); retried each run. */
  mergesUnchecked: z.number().int().nonnegative(),
  people: z.number().int().nonnegative(),
  bots: z.number().int().nonnegative(),
  branches: z.number().int().nonnegative(),
  remoteBranches: z.number().int().nonnegative(),
  tags: z.number().int().nonnegative(),
  /** Docs registered from HEAD (instruction files, decision records, READMEs, other markdown docs). */
  docs: z.number().int().nonnegative(),
  shallow: z.boolean(),
  /** The commit checked out then; null in a repository without commits. */
  head: z.string().nullable(),
});
export type CollectionCoverage = z.infer<typeof CollectionCoverageSchema>;

export const IntelligenceStateSchema = z.object({
  enabled: z.boolean(),
  collectionPaused: z.boolean(),
  /** The first time it was enabled for the project, kept when it's turned off and on again. */
  enabledAt: z.string().datetime().nullable(),
  collection: z.object({
    lastRun: CollectionRunSchema.nullable(),
    coverage: CollectionCoverageSchema.nullable(),
    /** What the collected history can't contain, stated plainly. */
    limits: z.array(z.string()),
  }),
});
export type IntelligenceState = z.infer<typeof IntelligenceStateSchema>;

export const UpdateIntelligenceStateSchema = z
  .object({ enabled: z.boolean().optional(), collectionPaused: z.boolean().optional() })
  .strict()
  .refine((v) => v.enabled !== undefined || v.collectionPaused !== undefined, { message: "Nothing to change: give enabled or collectionPaused" });
export type UpdateIntelligenceState = z.infer<typeof UpdateIntelligenceStateSchema>;

/** A commit as history answers show it. */
export const CommitRefSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  authoredAt: z.string().datetime(),
  /** The author's resolved person; null when the identity isn't linked to one. */
  person: z.string().nullable(),
});
export type CommitRef = z.infer<typeof CommitRefSchema>;

export const PersonCountSchema = z.object({ personId: z.string(), name: z.string(), bot: z.boolean(), commits: z.number().int().nonnegative() });
export type PersonCount = z.infer<typeof PersonCountSchema>;

const PathCountSchema = z.object({ path: z.string(), commits: z.number().int().nonnegative() });

/**
 * How a file evolved, from the commits a branch or tag reaches. `changesWith` comes from the co-change counts (pairs
 * seen in at least two commits of at most 50 files); `renamedFrom` lists earlier names recorded by renames into it.
 */
export const FileHistorySchema = z.object({
  path: z.string(),
  commits: z.number().int().nonnegative(),
  firstCommit: CommitRefSchema.nullable(),
  lastCommit: CommitRefSchema.nullable(),
  linesAdded: z.number().int().nonnegative(),
  linesRemoved: z.number().int().nonnegative(),
  renamedFrom: z.array(z.string()),
  people: z.array(PersonCountSchema),
  changesWith: z.array(PathCountSchema),
});
export type FileHistory = z.infer<typeof FileHistorySchema>;

export const ModuleSummarySchema = z.object({
  module: z.string(),
  /** Files ever changed in it, deleted ones included. */
  files: z.number().int().nonnegative(),
  commits: z.number().int().nonnegative(),
  linesAdded: z.number().int().nonnegative(),
  linesRemoved: z.number().int().nonnegative(),
  lastChangedAt: z.string().datetime().nullable(),
  people: z.number().int().nonnegative(),
});
export type ModuleSummary = z.infer<typeof ModuleSummarySchema>;

/** A module's history; `changesWith` lists files outside the module that change with files inside it. */
export const ModuleHistorySchema = FileHistorySchema.omit({ path: true, renamedFrom: true }).extend({ module: z.string(), files: z.array(PathCountSchema) });
export type ModuleHistory = z.infer<typeof ModuleHistorySchema>;

/** Commits that touched a note's files, before and after the note was written (by commit time). */
export const MemoryCommitsSchema = z.object({
  files: z.array(z.string()),
  before: z.array(CommitRefSchema),
  after: z.array(CommitRefSchema),
  afterCount: z.number().int().nonnegative(),
});
export type MemoryCommits = z.infer<typeof MemoryCommitsSchema>;

/** A doc registered from HEAD; its content is read from Git at `blobSha` when needed, never copied. */
export const KnowledgeDocSchema = z.object({
  path: z.string(),
  blobSha: z.string(),
  kind: z.enum(["instructions", "adr", "readme", "other"]),
  title: z.string().nullable(),
  /** Decision records only: their stated status, e.g. "Accepted". */
  adrStatus: z.string().nullable(),
  lastCommit: CommitRefSchema.nullable(),
});
export type KnowledgeDoc = z.infer<typeof KnowledgeDocSchema>;

/** A project-relative path as Git records it: forward slashes, no `..` segment, not absolute. Never read from disk. */
const RelativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.includes("\\") && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.split("/").includes(".."), {
    message: "Give a path relative to the project, with forward slashes and no '..'",
  });

export const HistoryPathQuerySchema = z.object({ path: RelativePathSchema });
export const HistoryModuleQuerySchema = z.object({ module: z.union([z.literal("(root)"), RelativePathSchema]) });
export const MemoryCommitsParamsSchema = z.object({ id: z.string().min(1), memoryId: z.string().min(1) });
