import { z } from "zod";
import { MemoryCategorySchema, MemoryStatusSchema, normalizeRelatedFile, MEMORY_MAX_RELATED_FILES } from "./memory";

export const CONTEXT_TASK_MAX = 2_000;
export const CONTEXT_DEFAULT_MAX_ITEMS = 12;
export const CONTEXT_MAX_ITEMS = 30;
export const CONTEXT_DEFAULT_MAX_CHARS = 6_000;

const FilesSchema = z
  .array(z.string())
  .max(MEMORY_MAX_RELATED_FILES, `At most ${MEMORY_MAX_RELATED_FILES} files`)
  .transform((files, ctx) => {
    const out = new Set<string>();
    for (const f of files) {
      const n = normalizeRelatedFile(f);
      if (n === null) {
        ctx.addIssue({ code: "custom", message: `"${f}" is not a path inside the project (use a path relative to the project root)` });
        return z.NEVER;
      }
      out.add(n);
    }
    return [...out];
  });

/** What the agent (or the preview in the UI) asks for. Either a task, some files, or both. */
export const ContextRequestSchema = z
  .object({
    task: z.string().trim().max(CONTEXT_TASK_MAX, `The task is limited to ${CONTEXT_TASK_MAX} characters`).default(""),
    files: FilesSchema.optional(),
    maxItems: z.number().int().min(1).max(CONTEXT_MAX_ITEMS).optional(),
    maxChars: z.number().int().min(500).max(20_000).optional(),
  })
  .refine((v) => v.task !== "" || (v.files?.length ?? 0) > 0, { message: "Describe the task or name at least one file" });
export type ContextRequest = z.input<typeof ContextRequestSchema>;

export const ContextItemSchema = z.object({
  memoryId: z.string(),
  category: MemoryCategorySchema,
  title: z.string(),
  content: z.string(),
  /** True when `content` was shortened to keep the pack small. The full text is in Buddy. */
  contentTruncated: z.boolean(),
  reason: z.string().nullable(),
  status: MemoryStatusSchema,
  pinned: z.boolean(),
  /** Who recorded it: null = the developer; otherwise the agent id. */
  recordedBy: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  /** Related files that are not in the latest index — the memory may be stale. */
  missingFiles: z.array(z.string()),
  /** Plain-language reasons this item was chosen (evidence, not a score). */
  why: z.array(z.string()),
});
export type ContextItem = z.infer<typeof ContextItemSchema>;

export const ContextPackSchema = z.object({
  project: z.object({ id: z.string(), name: z.string() }),
  task: z.string(),
  files: z.array(z.string()),
  generatedAt: z.iso.datetime(),
  items: z.array(ContextItemSchema),
  /** Files in the project that look related to the task, from the file index. */
  relatedFiles: z.array(z.object({ path: z.string(), isTest: z.boolean(), why: z.string() })),
  /** Relevant memories that did not fit the size limits. */
  omitted: z.number().int().nonnegative(),
  /** Restrictions that exist but were judged not relevant to this task. */
  otherRestrictions: z.number().int().nonnegative(),
  /** Agent-written memories waiting for the developer's review. Never included in a pack. */
  unreviewedHidden: z.number().int().nonnegative(),
  /** False when the project has not been indexed (so related files and staleness are unknown). */
  indexed: z.boolean(),
  approxChars: z.number().int().nonnegative(),
});
export type ContextPack = z.infer<typeof ContextPackSchema>;

// ---- session briefing ------------------------------------------------------------------------------

/**
 * Upper bound for the briefing text. Claude Code caps hook context at 10,000 characters and Codex at roughly
 * 2,500 tokens; staying well under both means neither ever truncates it into a file the model won't read.
 */
export const BRIEFING_MAX_CHARS = 6_000;

/** What a connected agent is handed when a session starts. `text` is null when there is nothing to say. */
export const AgentBriefingSchema = z.object({ text: z.string().nullable() });
export type AgentBriefing = z.infer<typeof AgentBriefingSchema>;

/** The browser preview of the same text, plus whether briefings are switched on. */
export const BriefingPreviewSchema = z.object({ enabled: z.boolean(), text: z.string().nullable() });
export type BriefingPreview = z.infer<typeof BriefingPreviewSchema>;
