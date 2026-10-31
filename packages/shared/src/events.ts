import { z } from "zod";
import { AGENT_ID_PATTERN } from "./agent";

/**
 * Agent activity events — the **allowlist** of what may enter Buddy's database (spec §11.2, rule 3).
 *
 * A hook sees far more than this (prompts, file contents, command output, environment). Only the fields
 * below are ever extracted, and only these fields are accepted by the server: anything else in a request
 * is stripped by validation. In particular there is deliberately no field for a prompt, a command line,
 * command output, file content or an assistant message.
 */

export const EVENT_KINDS = ["session_start", "session_end", "turn_start", "turn_end", "tool"] as const;
export const EventKindSchema = z.enum(EVENT_KINDS);
export type EventKind = z.infer<typeof EventKindSchema>;

/** What a tool does, independent of the agent's own tool names. */
export const TOOL_KINDS = ["read", "write", "edit", "search", "shell", "other"] as const;
export const ToolKindSchema = z.enum(TOOL_KINDS);
export type ToolKind = z.infer<typeof ToolKindSchema>;

/**
 * A *guess* at what a shell command was for, made from its text by the hook (the text itself is not sent).
 * "test" therefore means "looked like a test command"; the exit code that goes with it is observed.
 */
export const COMMAND_CATEGORIES = ["test", "build", "git", "install", "lint", "run", "other"] as const;
export const CommandCategorySchema = z.enum(COMMAND_CATEGORIES);
export type CommandCategory = z.infer<typeof CommandCategorySchema>;

export const SESSION_SOURCES = ["startup", "resume", "clear", "compact", "fork", "other"] as const;
export const SESSION_END_REASONS = ["clear", "logout", "prompt_input_exit", "resume", "other"] as const;

const ToolSchema = z.object({
  /** The agent's tool name, e.g. "Read", "Edit", "PowerShell", "mcp__buddy__buddy_get_context". */
  name: z.string().regex(/^[\w.:-]{1,80}$/),
  kind: ToolKindSchema,
  /**
   * Did the tool call succeed? For shell commands: exit code 0. **Null = the agent did not report it** (Codex
   * sends no failure event and no exit code); Buddy never guesses an outcome.
   */
  ok: z.boolean().nullable(),
  interrupted: z.boolean().default(false),
  durationMs: z
    .number()
    .int()
    .min(0)
    .max(24 * 3600 * 1000)
    .optional(),
  /** Project-relative path the tool touched, when it was a file inside the project. */
  path: z.string().min(1).max(500).optional(),
  /** Shell commands only. The command text is never sent — just its category and, when known, its exit code. */
  command: z
    .object({
      category: CommandCategorySchema,
      /** Observed for failures ("Exit code 3"); 0 is implied for a successful call; null when not reported. */
      exitCode: z.number().int().min(-1).max(65535).nullable(),
    })
    .optional(),
});

export const AgentEventSchema = z
  .object({
    /** Client-generated; makes replays (spooled events re-sent later) harmless. */
    id: z.uuid(),
    agent: z.string().regex(AGENT_ID_PATTERN),
    /** The agent's own session id. */
    sessionId: z.string().regex(/^[\w.:-]{1,100}$/),
    kind: EventKindSchema,
    /** When it happened, epoch ms, as measured by the hook. */
    at: z.number().int().positive(),
    /** The agent's working folder; used only to find the Buddy project and then discarded. */
    cwd: z.string().min(1).max(4096),
    source: z.enum(SESSION_SOURCES).optional(),
    reason: z.enum(SESSION_END_REASONS).optional(),
    tool: ToolSchema.optional(),
  })
  .refine((e) => (e.kind === "tool") === (e.tool !== undefined), { message: "A tool event needs `tool`, and only tool events may have it", path: ["tool"] });
export type AgentEvent = z.infer<typeof AgentEventSchema>;
export type AgentEventInput = z.input<typeof AgentEventSchema>;

export const MAX_EVENTS_PER_REQUEST = 100;
export const IngestRequestSchema = z.object({ events: z.array(AgentEventSchema).min(1).max(MAX_EVENTS_PER_REQUEST) });

export const IngestResultSchema = z.object({
  /** New events stored. */
  accepted: z.number().int().nonnegative(),
  /** Events seen before (a replay); harmless. */
  duplicate: z.number().int().nonnegative(),
  /** Events from folders that are not in any registered project; deliberately not stored. */
  ignored: z.number().int().nonnegative(),
  /** Recording is switched off in Settings, so nothing was stored. */
  paused: z.boolean().default(false),
});
export type IngestResult = z.infer<typeof IngestResultSchema>;
