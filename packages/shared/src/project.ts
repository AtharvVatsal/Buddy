import { z } from "zod";

export const PROJECT_NAME_MAX = 100;
/** A few sentences: it opens every session briefing, so it has to stay short. */
export const PROJECT_DESCRIPTION_MAX = 1500;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Canonical absolute path of the registered repository root. */
  rootPath: z.string(),
  /** What the project is, in the developer's words. Null until they write one. */
  description: z.string().nullable(),
  /** `missing` when the folder was moved/deleted since registration. */
  pathStatus: z.enum(["ok", "missing"]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectInputSchema = z.object({
  path: z.string().trim().min(1, "Enter the absolute path of a project folder"),
  name: z.string().trim().min(1).max(PROJECT_NAME_MAX).optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const ProjectIdParamsSchema = z.object({ id: z.string().min(1) });

/** Blank text clears the description. */
export const UpdateProjectInputSchema = z
  .object({
    description: z
      .string()
      .max(PROJECT_DESCRIPTION_MAX, `Keep the description under ${PROJECT_DESCRIPTION_MAX} characters`)
      .nullable()
      .transform((v) => (v === null || v.trim() === "" ? null : v.trim())),
  })
  .strict();
export type UpdateProjectInput = z.input<typeof UpdateProjectInputSchema>;

/** A starting point for the description, taken from the project's README. Nothing is saved until the developer does. */
export const ReadmeDraftSchema = z.object({
  /** The README's file name, or null when the project has none Buddy could read. */
  source: z.string().nullable(),
  text: z.string().nullable(),
});
export type ReadmeDraft = z.infer<typeof ReadmeDraftSchema>;

// ---- Git (read-only) -------------------------------------------------------

export const GitCommitSchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  subject: z.string(),
  author: z.string(),
  date: z.iso.datetime({ offset: true }),
});
export type GitCommit = z.infer<typeof GitCommitSchema>;

export const GitChangesSchema = z.object({
  staged: z.number().int().nonnegative(),
  unstaged: z.number().int().nonnegative(),
  untracked: z.number().int().nonnegative(),
  conflicted: z.number().int().nonnegative(),
});
export type GitChanges = z.infer<typeof GitChangesSchema>;

export const GitSummarySchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("ok"),
    /** `null` when HEAD is detached. */
    branch: z.string().nullable(),
    detached: z.boolean(),
    /** `null` for a repository with no commits yet. */
    head: GitCommitSchema.nullable(),
    changes: GitChangesSchema,
    recentCommits: z.array(GitCommitSchema),
  }),
  z.object({ state: z.literal("not_a_repo") }),
  z.object({ state: z.literal("git_unavailable") }),
  z.object({ state: z.literal("path_missing") }),
]);
export type GitSummary = z.infer<typeof GitSummarySchema>;
