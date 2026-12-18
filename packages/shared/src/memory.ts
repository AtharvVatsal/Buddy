import { z } from "zod";

/** The six categories from the product spec (§4.2). */
export const MEMORY_CATEGORIES = ["architecture", "decision", "convention", "debugging_lesson", "known_issue", "restriction"] as const;
export const MemoryCategorySchema = z.enum(MEMORY_CATEGORIES);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const MEMORY_STATUSES = ["active", "outdated", "archived"] as const;
export const MemoryStatusSchema = z.enum(MEMORY_STATUSES);
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;

export const MEMORY_TITLE_MAX = 200;
export const MEMORY_CONTENT_MAX = 10_000;
export const MEMORY_REASON_MAX = 2_000;
export const MEMORY_MAX_RELATED_FILES = 20;
export const MEMORY_RELATED_FILE_MAX = 500;

/**
 * A related file is a path *inside the project*, relative to its root, e.g. "src/auth/jwt.ts".
 * Backslashes are normalised to "/" and a leading "./" is dropped. Absolute paths and ".." are rejected,
 * so a memory can never point outside the project. The file does not have to exist.
 */
export function normalizeRelatedFile(input: string): string | null {
  let p = input.trim().replaceAll("\\", "/");
  while (p.startsWith("./")) p = p.slice(2);
  p = p.replace(/\/{2,}/g, "/").replace(/\/$/, "");
  if (p === "" || p.length > MEMORY_RELATED_FILE_MAX) return null;
  if (p.includes("\0") || p.startsWith("/") || /^[a-zA-Z]:/.test(p) || p.startsWith("~")) return null;
  if (p.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) return null;
  return p;
}

const RelatedFilesSchema = z
  .array(z.string())
  .max(MEMORY_MAX_RELATED_FILES, `At most ${MEMORY_MAX_RELATED_FILES} related files`)
  .transform((files, ctx) => {
    const out = new Set<string>();
    for (const f of files) {
      const normalized = normalizeRelatedFile(f);
      if (normalized === null) {
        ctx.addIssue({ code: "custom", message: `"${f}" is not a path inside the project (use a path relative to the project root)` });
        return z.NEVER;
      }
      out.add(normalized);
    }
    return [...out];
  });

export const MemorySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  category: MemoryCategorySchema,
  title: z.string(),
  content: z.string(),
  /** Why this is true or was decided. */
  reason: z.string().nullable(),
  status: MemoryStatusSchema,
  pinned: z.boolean(),
  /** False for suggestions an agent made that the user has not reviewed yet. */
  verified: z.boolean(),
  /** Who recorded it: null means the user typed it in; otherwise an agent id such as "claude-code". */
  sourceAgent: z.string().nullable(),
  sourceSession: z.string().nullable(),
  relatedFiles: z.array(z.string()),
  /**
   * Related files that are not in the project's file index. Computed on read (not stored);
   * always empty while the project has no index, because then nothing is known.
   */
  missingFiles: z.array(z.string()),
  /**
   * The missing files the collected Git history shows were renamed, with the name each has now (following renames
   * of renames). Empty while the history hasn't been collected: then a rename can't be told from a deletion.
   */
  movedFiles: z.array(z.object({ from: z.string(), to: z.string() })),
  /** Search hits only: a short excerpt with matches wrapped in U+0002 … U+0003. Never contains HTML. */
  snippet: z.string().nullable(),
  /** How often Buddy has handed this note to an agent (not whether the agent acted on it). */
  givenToAgents: z.object({ count: z.number().int().nonnegative(), lastAt: z.iso.datetime().nullable() }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Memory = z.infer<typeof MemorySchema>;

const title = z.string().trim().min(1, "Give the memory a title").max(MEMORY_TITLE_MAX, `Title is limited to ${MEMORY_TITLE_MAX} characters`);
const content = z.string().trim().min(1, "Write what should be remembered").max(MEMORY_CONTENT_MAX, `Content is limited to ${MEMORY_CONTENT_MAX} characters`);
const reason = z
  .string()
  .trim()
  .max(MEMORY_REASON_MAX, `The reason is limited to ${MEMORY_REASON_MAX} characters`)
  .transform((v) => (v === "" ? null : v))
  .nullable();

export const CreateMemoryInputSchema = z.object({
  category: MemoryCategorySchema,
  title,
  content,
  reason: reason.optional(),
  relatedFiles: RelatedFilesSchema.optional(),
  pinned: z.boolean().optional(),
});
export type CreateMemoryInput = z.input<typeof CreateMemoryInputSchema>;

/** Every field optional; at least one must be present. */
export const UpdateMemoryInputSchema = z
  .object({
    category: MemoryCategorySchema,
    title,
    content,
    reason,
    status: MemoryStatusSchema,
    pinned: z.boolean(),
    verified: z.boolean(),
    relatedFiles: RelatedFilesSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });
export type UpdateMemoryInput = z.input<typeof UpdateMemoryInputSchema>;

export const MemoryParamsSchema = z.object({ id: z.string().min(1), memoryId: z.string().min(1) });

/** Query string for listing/searching. Everything optional. */
export const MemoryListQuerySchema = z.object({
  q: z.string().max(500).optional(),
  category: MemoryCategorySchema.optional(),
  status: MemoryStatusSchema.optional(),
  pinned: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  /** `false` lists agent suggestions that are still waiting for review. */
  verified: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  /** `never`: only notes Buddy has never handed to an agent. */
  given: z.enum(["never"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
export type MemoryListQuery = z.input<typeof MemoryListQuerySchema>;

export const MemorySummarySchema = z.object({
  total: z.number().int().nonnegative(),
  pinned: z.number().int().nonnegative(),
  /** Agent-written memories the developer has not reviewed yet. */
  unreviewed: z.number().int().nonnegative(),
  /** Reviewed, active notes Buddy has never handed to an agent. */
  neverGiven: z.number().int().nonnegative(),
  byStatus: z.object({ active: z.number().int(), outdated: z.number().int(), archived: z.number().int() }),
  byCategory: z.record(MemoryCategorySchema, z.number().int().nonnegative()),
});
export type MemorySummary = z.infer<typeof MemorySummarySchema>;

/** Advisory duplicate check, used while the user is writing a new memory. */
export const SimilarMemoriesInputSchema = z.object({
  title: z.string().max(MEMORY_TITLE_MAX * 2),
  content: z.string().max(MEMORY_CONTENT_MAX).optional(),
  /** When editing, the memory itself must not be reported as a duplicate of itself. */
  excludeId: z.string().optional(),
});
export type SimilarMemoriesInput = z.infer<typeof SimilarMemoriesInputSchema>;

export const SimilarMemoriesSchema = z.object({
  matches: z.array(z.object({ memory: MemorySchema, exact: z.boolean() })),
});
export type SimilarMemories = z.infer<typeof SimilarMemoriesSchema>;

// ---- suggestions from the project's own docs -----------------------------------------------------

/** Where Buddy looks, relative to the project root. Folders are read for `*.md` decision records. */
export const DOC_SUGGESTION_FILES = ["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md", "CONTRIBUTING.md", ".github/copilot-instructions.md", "README.md"] as const;
export const DOC_SUGGESTION_ADR_DIRS = ["docs/adr", "doc/adr", "docs/decisions", "docs/architecture/decisions", "adr"] as const;
/** The `sourceAgent` of a note suggested from the docs, so it can be told apart from an agent's suggestion. */
export const DOC_SUGGESTION_SOURCE = "buddy-docs";

export const DocSuggestionSchema = z.object({
  /** Stable for the same file and section, so a selection survives a re-read. */
  key: z.string(),
  source: z.string(),
  category: MemoryCategorySchema,
  title: z.string(),
  content: z.string(),
  reason: z.string(),
});
export type DocSuggestion = z.infer<typeof DocSuggestionSchema>;

export const DocSuggestionPreviewSchema = z.object({
  /** Every place Buddy looked, and what it found there. */
  sources: z.array(z.object({ path: z.string(), found: z.boolean(), suggestions: z.number().int().nonnegative(), note: z.string().nullable() })),
  suggestions: z.array(
    DocSuggestionSchema.extend({
      /** An existing note with the same title (any status); adding would create a duplicate, so it is not offered by default. */
      existing: z.object({ id: z.string(), title: z.string() }).nullable(),
    }),
  ),
});
export type DocSuggestionPreview = z.infer<typeof DocSuggestionPreviewSchema>;

/** Only keys travel: the server re-reads the docs, so a request can't put arbitrary text into a note. */
export const ApplyDocSuggestionsSchema = z.strictObject({ keys: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(200) });
export const ApplyDocSuggestionsResultSchema = z.object({ created: z.number().int().nonnegative(), skipped: z.number().int().nonnegative() });
export type ApplyDocSuggestionsResult = z.infer<typeof ApplyDocSuggestionsResultSchema>;
