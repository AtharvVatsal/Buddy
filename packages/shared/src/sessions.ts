import { z } from "zod";
import { ContextDeliverySchema } from "./deliveries";
import { CommandCategorySchema, EventKindSchema, ToolKindSchema } from "./events";

/** `active`: activity in the last few minutes. `quiet`: no end event, but no recent activity. `ended`: the agent said it finished. */
export const SESSION_STATES = ["active", "quiet", "ended"] as const;
export const SessionStateSchema = z.enum(SESSION_STATES);
export type SessionState = z.infer<typeof SessionStateSchema>;

export const SessionSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  agent: z.string(),
  state: SessionStateSchema,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  lastEventAt: z.iso.datetime(),
  /** Seconds from start to the last observed activity. */
  durationSeconds: z.number().int().nonnegative(),
  counts: z.object({
    toolCalls: z.number().int().nonnegative(),
    /** Distinct project files read / changed (written or edited). */
    filesRead: z.number().int().nonnegative(),
    filesChanged: z.number().int().nonnegative(),
    commands: z.number().int().nonnegative(),
    failures: z.number().int().nonnegative(),
    testsRun: z.number().int().nonnegative(),
    testsPassed: z.number().int().nonnegative(),
    testsFailed: z.number().int().nonnegative(),
    /** Test commands whose result the agent did not report (Codex). Not counted as passed or failed. */
    testsUnreported: z.number().int().nonnegative().default(0),
    /** Tool calls whose outcome the agent did not report. */
    unreportedOutcomes: z.number().int().nonnegative().default(0),
  }),
  /** The most recent command that looked like a test run, with its observed result. Null if none was observed. */
  /** `passed` is null when the agent did not report the result. */
  lastTest: z.object({ passed: z.boolean().nullable(), exitCode: z.number().int().nullable(), at: z.iso.datetime() }).nullable(),
  /** The agent touched a file whose name looks like it holds secrets (the name itself is not kept). */
  touchedSensitive: z.boolean(),
  endReason: z.string().nullable(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const SessionEventSchema = z.object({
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
  kind: EventKindSchema,
  source: z.string().nullable(),
  tool: z
    .object({
      name: z.string(),
      kind: ToolKindSchema,
      /** Null = the agent did not report whether the call succeeded. */
      ok: z.boolean().nullable(),
      interrupted: z.boolean(),
      durationMs: z.number().int().nullable(),
      /** Null when the file was outside the project or looked secret. */
      path: z.string().nullable(),
      sensitive: z.boolean(),
      command: z.object({ category: CommandCategorySchema, exitCode: z.number().int().nullable() }).nullable(),
    })
    .nullable(),
});
export type SessionEvent = z.infer<typeof SessionEventSchema>;

export const SessionListSchema = z.object({ sessions: z.array(SessionSummarySchema) });
export type SessionList = z.infer<typeof SessionListSchema>;

export const SuggestedMemorySchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  /** False while the developer has not reviewed the suggestion. */
  verified: z.boolean(),
});

export const SessionDetailSchema = z.object({
  session: SessionSummarySchema,
  events: z.array(SessionEventSchema),
  /** Notes the agent suggested during this session (matched by the session id the MCP server sends). */
  suggestedMemories: z.array(SuggestedMemorySchema).default([]),
  /** What Buddy handed this session, oldest first (matched by the agent's own session id). */
  deliveries: z.array(ContextDeliverySchema).default([]),
  /** True when the session has more events than are returned. */
  truncated: z.boolean(),
});
export type SessionDetail = z.infer<typeof SessionDetailSchema>;

export const SessionParamsSchema = z.object({ id: z.string().min(1), sessionId: z.string().min(1) });
export const SessionListQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() });
export const SessionDetailQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(5000).optional() });
