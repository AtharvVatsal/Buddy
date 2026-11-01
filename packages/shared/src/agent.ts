import { z } from "zod";
import { MemoryCategorySchema, MemoryStatusSchema, MEMORY_CONTENT_MAX, MEMORY_REASON_MAX, MEMORY_TITLE_MAX, CreateMemoryInputSchema } from "./memory";
import { IndexSummarySchema } from "./indexing";

/**
 * The agent-facing API (`/api/agent/*`, bearer-token protected). It is deliberately narrower than the
 * browser API: agents can read verified project knowledge and *suggest* memories — nothing else.
 */

export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const AGENT_ID_HEADER = "x-buddy-agent";
export const AGENT_SESSION_HEADER = "x-buddy-session";

export const AgentIdSchema = z.string().regex(AGENT_ID_PATTERN, "Agent id must be 1–40 lowercase letters, digits, '.', '_' or '-'");

export const ResolveQuerySchema = z.object({ path: z.string().min(1).max(4096) });

/** The session id format agents use (Claude Code's UUIDs, Codex's ids); anything else is treated as unknown. */
export const AGENT_SESSION_PATTERN = /^[\w.:-]{1,80}$/;

/**
 * The hook asks for the briefing with the agent and its session, so the hand-over can be shown on that session.
 * Malformed values are dropped (the briefing is still given), never an error: the hook must not fail over them.
 */
export const BriefingQuerySchema = ResolveQuerySchema.extend({
  agent: AgentIdSchema.optional().catch(undefined),
  session: z.string().regex(AGENT_SESSION_PATTERN).optional().catch(undefined),
});
export const ResolvedProjectSchema = z.object({
  project: z.object({ id: z.string(), name: z.string(), rootPath: z.string() }),
});
export type ResolvedProject = z.infer<typeof ResolvedProjectSchema>;

/** A memory as agents see it: no ids of internal tables, no review state, bounded size. */
export const AgentMemorySchema = z.object({
  id: z.string(),
  category: MemoryCategorySchema,
  title: z.string(),
  content: z.string(),
  contentTruncated: z.boolean(),
  reason: z.string().nullable(),
  status: MemoryStatusSchema,
  pinned: z.boolean(),
  recordedBy: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  relatedFiles: z.array(z.string()),
  missingFiles: z.array(z.string()),
});
export type AgentMemory = z.infer<typeof AgentMemorySchema>;

export const AgentSearchQuerySchema = z.object({
  q: z.string().trim().min(1, "Give some words to search for").max(500),
  category: MemoryCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});
export const AgentMemoryListSchema = z.object({
  memories: z.array(AgentMemorySchema),
  /** Agent-written memories waiting for the developer's review (not shown). */
  unreviewedHidden: z.number().int().nonnegative(),
  /** True when no note contained *all* the words, so these are the closest matches on *any* word. */
  relaxed: z.boolean().default(false),
  /** Decisions/restrictions that exist but did not match the requested topic. */
  notShown: z.number().int().nonnegative().default(0),
});
export type AgentMemoryList = z.infer<typeof AgentMemoryListSchema>;

export const AgentDecisionsQuerySchema = z.object({
  topic: z.string().trim().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional(),
});

export const AgentOverviewSchema = z.object({
  project: z.object({ name: z.string(), rootPath: z.string() }),
  git: z.object({ branch: z.string().nullable(), uncommittedFiles: z.number().int().nonnegative() }).nullable(),
  index: IndexSummarySchema.pick({ indexedAt: true, fileCount: true, totalLines: true, testFileCount: true, languages: true, notableFiles: true }),
  memory: z.object({
    active: z.number().int().nonnegative(),
    outdated: z.number().int().nonnegative(),
    byCategory: z.record(MemoryCategorySchema, z.number().int().nonnegative()),
    unreviewedHidden: z.number().int().nonnegative(),
  }),
});
export type AgentOverview = z.infer<typeof AgentOverviewSchema>;

/** What an agent may submit. It cannot set status, pinning, verification or authorship. */
export const RememberInputSchema = CreateMemoryInputSchema.pick({ category: true, title: true, content: true, reason: true, relatedFiles: true });
export type RememberInput = z.input<typeof RememberInputSchema>;

export const RememberResultSchema = z.object({
  /** False when a memory with the same title already exists; nothing was written. */
  created: z.boolean(),
  memory: z.object({ id: z.string(), title: z.string(), category: MemoryCategorySchema, status: MemoryStatusSchema }),
  /** True while the developer has not reviewed it yet (always the case for a new agent memory). */
  awaitingReview: z.boolean(),
});
export type RememberResult = z.infer<typeof RememberResultSchema>;

export const AGENT_LIMITS = { title: MEMORY_TITLE_MAX, content: MEMORY_CONTENT_MAX, reason: MEMORY_REASON_MAX } as const;
