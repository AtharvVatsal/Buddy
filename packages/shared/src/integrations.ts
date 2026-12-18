import { z } from "zod";
import { SessionStateSchema } from "./sessions";

/** The coding agents Buddy can connect to. */
export const INTEGRATION_AGENTS = ["claude", "codex"] as const;
export const IntegrationAgentSchema = z.enum(INTEGRATION_AGENTS);
export type IntegrationAgent = z.infer<typeof IntegrationAgentSchema>;

/**
 * Where Buddy registers itself with an agent.
 *  - `project`: hooks only for this project. Claude Code: `<project>/.claude/settings.local.json` and the MCP server
 *    in its "local" scope. Codex: `<project>/.codex/hooks.json`; Codex has no per-project MCP registration, so its
 *    MCP server is always registered for all projects.
 *  - `user`: for every project (Claude Code: `~/.claude/settings.json`; Codex: `$CODEX_HOME/hooks.json`).
 */
export const INTEGRATION_SCOPES = ["project", "user"] as const;
export const IntegrationScopeSchema = z.enum(INTEGRATION_SCOPES);
export type IntegrationScope = z.infer<typeof IntegrationScopeSchema>;

export const HooksStateSchema = z.enum([
  "installed", // every Buddy hook is present and points at this Buddy
  "partial", // some are present
  "outdated", // present, but pointing at a different Buddy location or settings
  "missing",
  "unreadable", // the settings file exists but is not valid JSON; Buddy will not touch it
]);
export type HooksState = z.infer<typeof HooksStateSchema>;

/**
 * `connected`: the agent started the server successfully (Claude Code reports this). `registered`: the server is
 * configured and enabled but the agent offers no way to test it (Codex). `failed`/`missing`/`unknown` as named.
 */
export const McpStateSchema = z.enum(["connected", "registered", "failed", "missing", "unknown"]);
export type McpState = z.infer<typeof McpStateSchema>;

/** Events the hook couldn't keep: Buddy wasn't running and the hook's backlog (2 MB) was full. Counts only. */
export const DroppedEventsSchema = z.object({ count: z.number().int().positive(), firstAt: z.iso.datetime(), lastAt: z.iso.datetime() });
export type DroppedEvents = z.infer<typeof DroppedEventsSchema>;

export const IntegrationStatusSchema = z.object({
  /** The agent's command line (`claude` / `codex`) was found. (Hooks can still be configured without it; the MCP server cannot.) */
  installed: z.boolean(),
  version: z.string().nullable(),
  hooks: z.record(IntegrationScopeSchema, z.object({ file: z.string(), state: HooksStateSchema })),
  mcp: z.object({
    state: McpStateSchema,
    /** Which Claude Code scope the registration lives in (`other` = a scope Buddy doesn't manage, e.g. a project .mcp.json). */
    scope: z.enum(["project", "user", "other"]).nullable(),
    detail: z.string().nullable(),
  }),
  /** `connected` = hooks and MCP server both set up; `partial` = one of them. */
  overall: z.enum(["not_connected", "partial", "connected"]),
  /** The newest recorded session, so the UI can distinguish "connected" from "working right now". */
  lastSession: z.object({ state: SessionStateSchema, lastEventAt: z.iso.datetime() }).nullable(),
  /** This agent's events dropped in the last 30 days because the hook's backlog was full; null when none. */
  droppedEvents: DroppedEventsSchema.nullable(),
});
export type IntegrationStatus = z.infer<typeof IntegrationStatusSchema>;
/** Claude Code's status has the same shape as every agent's. */
export const ClaudeStatusSchema = IntegrationStatusSchema;
export type ClaudeStatus = IntegrationStatus;

export const ScopeBodySchema = z.object({ scope: IntegrationScopeSchema });
export const ConfirmedScopeBodySchema = z.object({
  scope: IntegrationScopeSchema,
  /** The UI sets this only after the user has seen the preview. */
  confirm: z.literal(true),
});

export const PlanStepSchema = z.object({
  id: z.enum(["hooks", "mcp"]),
  title: z.string(),
  detail: z.string(),
  /** False when the step cannot run (e.g. the `claude` command is missing); `detail` says why. */
  available: z.boolean(),
  file: z.string().optional(),
  fileExists: z.boolean().optional(),
  /** Exactly what will be added (the hooks block, or the registration command). */
  after: z.string().optional(),
  /** Plain-language list of changes to the file or registration. */
  changes: z.array(z.string()),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const ConnectPlanSchema = z.object({
  scope: IntegrationScopeSchema,
  steps: z.array(PlanStepSchema),
  warnings: z.array(z.string()),
  /** Files that will be copied to Buddy's backup folder first. */
  willBackUp: z.array(z.string()),
  /** Things the developer must still do in the agent itself once Buddy has made its changes (e.g. trust the hooks in Codex). */
  afterwards: z.array(z.string()).default([]),
});
export type ConnectPlan = z.infer<typeof ConnectPlanSchema>;

export const StepOutcomeSchema = z.object({ id: z.string(), ok: z.boolean(), message: z.string() });

export const VerificationSchema = z.object({
  hooks: z.object({ ok: z.boolean(), message: z.string() }),
  mcp: z.object({ ok: z.boolean(), message: z.string() }),
});
export type Verification = z.infer<typeof VerificationSchema>;

export const ConnectResultSchema = z.object({
  ok: z.boolean(),
  steps: z.array(StepOutcomeSchema),
  backups: z.array(z.string()),
  verification: VerificationSchema.nullable(),
  status: IntegrationStatusSchema,
  /** As in the plan: what is still left for the developer to do. */
  afterwards: z.array(z.string()).default([]),
});
export type ConnectResult = z.infer<typeof ConnectResultSchema>;
