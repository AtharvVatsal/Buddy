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
  /** The branch milestones and branch lines follow (a full ref name); null when none was found. */
  defaultBranch: z.string().nullable(),
  milestones: z.number().int().nonnegative(),
  branchLines: z.number().int().nonnegative(),
  /** Commits whose message states that they fix or revert something. */
  fixes: z.number().int().nonnegative(),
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

/** Why a milestone candidate ends: seen in Git's structure (observed) or stated in a file (documented). */
export const MilestoneEndSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tag"), name: z.string(), label: z.literal("observed") }),
  z.object({ kind: z.literal("version"), version: z.string(), path: z.string(), label: z.literal("documented") }),
  z.object({ kind: z.literal("changelog"), version: z.string(), path: z.string(), label: z.literal("documented") }),
  z.object({ kind: z.literal("pause"), days: z.number().int().positive(), label: z.literal("observed") }),
]);
export type MilestoneEnd = z.infer<typeof MilestoneEndSchema>;

/**
 * A stretch of the default branch's history, cut by rules: a candidate for a milestone, never a confirmed one.
 * `commits` counts what merges brought in too; `lineCommits` only the default branch's own commits.
 */
export const MilestoneCandidateSchema = z.object({
  id: z.string(),
  index: z.number().int().positive(),
  from: CommitRefSchema,
  to: CommitRefSchema,
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  commits: z.number().int().nonnegative(),
  lineCommits: z.number().int().nonnegative(),
  /** The latest stretch, which nothing ends yet. */
  ongoing: z.boolean(),
  ends: z.array(MilestoneEndSchema),
  modules: z.array(z.object({ module: z.string(), commits: z.number().int().nonnegative() })),
  people: z.array(z.object({ name: z.string(), commits: z.number().int().nonnegative() })),
  /** At most 20 of each are listed; the counts are complete. */
  events: z.object({
    merges: z.array(z.object({ sha: z.string(), branch: z.string().nullable(), commits: z.number().int().nonnegative() })),
    mergeCount: z.number().int().nonnegative(),
    newModules: z.array(z.object({ sha: z.string(), module: z.string() })),
    newModuleCount: z.number().int().nonnegative(),
  }),
});
export type MilestoneCandidate = z.infer<typeof MilestoneCandidateSchema>;

/** Work merged into the default branch, or a current branch not merged yet. */
export const BranchLineSchema = z.object({
  id: z.string(),
  state: z.enum(["merged", "open"]),
  /** From the merge message (documented) or the ref's name; null when neither says. */
  branch: z.string().nullable(),
  nameFrom: z.enum(["message", "ref"]).nullable(),
  ref: z.string().nullable(),
  merge: CommitRefSchema.nullable(),
  tip: CommitRefSchema,
  commits: z.number().int().nonnegative(),
  divergedAt: z.array(z.string()),
  /** The walk reached the edge of a shallow clone: there may be more. */
  partial: z.boolean(),
});
export type BranchLine = z.infer<typeof BranchLineSchema>;

/**
 * Commits per day, week (from Monday) or month over the project's life, by author date in UTC: contiguous buckets from
 * the first commit's to the collection time's (or the latest commit's, if later). Only commits a branch or tag reaches.
 */
export const HistoryActivitySchema = z.object({
  unit: z.enum(["day", "week", "month"]),
  /** The start of the first bucket; null when there are no commits. */
  from: z.string().datetime().nullable(),
  counts: z.array(z.number().int().nonnegative()),
});
export type HistoryActivity = z.infer<typeof HistoryActivitySchema>;

/** One person's part of the history: commits a branch or tag reaches, and when the first and last were made. */
export const ContributorFactSchema = z.object({
  name: z.string(),
  bot: z.boolean(),
  commits: z.number().int().nonnegative(),
  firstAt: z.string().datetime(),
  lastAt: z.string().datetime(),
});
export type ContributorFact = z.infer<typeof ContributorFactSchema>;

/**
 * Counts Buddy works out from the whole collected history (commits a branch or tag reaches), so that questions such
 * as who made the most commits or whether merges are used rest on the history itself and not on a few commits whose
 * messages happen to match the question. Dates are author dates.
 */
export const HistoryFactsSchema = z.object({
  commits: z.number().int().nonnegative(),
  firstAt: z.string().datetime().nullable(),
  lastAt: z.string().datetime().nullable(),
  /** People and bots who authored commits. */
  people: z.number().int().nonnegative(),
  bots: z.number().int().nonnegative(),
  merges: z.number().int().nonnegative(),
  /** Years with at least one merge commit, oldest first. */
  mergesByYear: z.array(z.object({ year: z.number().int(), merges: z.number().int().positive() })),
  /** Branch names, the default branch first, then local and remote ones; at most 20. */
  branches: z.array(z.string()),
  branchCount: z.number().int().nonnegative(),
  tags: z.number().int().nonnegative(),
  latestTag: z.object({ name: z.string(), at: z.string().datetime() }).nullable(),
  /** Most commits first; at most 10. */
  contributors: z.array(ContributorFactSchema),
  contributorsLeftOut: z.number().int().nonnegative(),
});
export type HistoryFacts = z.infer<typeof HistoryFactsSchema>;

/** Full commit ids to describe, e.g. the commits an answer cites. */
export const CommitRefsQuerySchema = z.object({
  sha: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : [v]))
    .pipe(z.array(z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, "Give full commit ids")).min(1).max(100, "At most 100 commits at a time")),
});

/** One commit with what Buddy knows about it. */
export const CommitDetailSchema = z.object({
  commit: CommitRefSchema.extend({
    body: z.string(),
    committedAt: z.string().datetime(),
    parents: z.array(z.string()),
    isMerge: z.boolean(),
    /** False for a commit kept from an earlier run that no branch or tag reaches any more. */
    reachable: z.boolean(),
  }),
  files: z.array(
    z.object({ path: z.string(), changeKind: z.string(), oldPath: z.string().nullable(), added: z.number().int().nullable(), removed: z.number().int().nullable() }),
  ),
  /** What the message states it fixes, when it does; ids that matched no single commit are `unresolved`. */
  fix: z.object({ rules: z.array(z.string()), issues: z.array(z.string()), unresolved: z.array(z.string()) }).nullable(),
  fixes: z.array(CommitRefSchema),
  fixedBy: z.array(CommitRefSchema),
  reverts: z.array(CommitRefSchema),
  revertedBy: z.array(CommitRefSchema),
  milestone: z.object({ id: z.string(), index: z.number().int().positive() }).nullable(),
  branchLines: z.array(z.object({ id: z.string(), state: z.enum(["merged", "open"]), branch: z.string().nullable() })),
});
export type CommitDetail = z.infer<typeof CommitDetailSchema>;

export const CommitParamsSchema = z.object({
  id: z.string().min(1),
  sha: z
    .string()
    .regex(/^[0-9a-fA-F]{4,40}$/, { message: "Give a commit id: 4 to 40 hexadecimal characters" })
    .transform((v) => v.toLowerCase()),
});

/** A project-relative path as Git records it: forward slashes, no `..` segment, not absolute. Never read from disk. */
const RelativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.includes("\\") && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.split("/").includes(".."), {
    message: "Give a path relative to the project, with forward slashes and no '..'",
  });

export const HistoryPathQuerySchema = z.object({ path: RelativePathSchema });
export const DocAtQuerySchema = z.object({ path: RelativePathSchema, blob: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, "Give a full blob id") });

/** A doc's text at the version Buddy recorded, as it was when an answer cited it. */
export const DocTextSchema = z.object({
  path: z.string(),
  blobSha: z.string(),
  /** Whether this is still the doc's current version. */
  current: z.boolean(),
  text: z.string(),
  /** Very long docs are cut; the rest is in the repository. */
  truncated: z.boolean(),
});
export type DocText = z.infer<typeof DocTextSchema>;
export const HistoryModuleQuerySchema = z.object({ module: z.union([z.literal("(root)"), RelativePathSchema]) });
export const MemoryCommitsParamsSchema = z.object({ id: z.string().min(1), memoryId: z.string().min(1) });
