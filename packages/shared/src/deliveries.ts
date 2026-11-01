import { z } from "zod";
import { MemoryCategorySchema } from "./memory";

/** How Buddy handed notes to an agent: the session-start briefing, or one of the MCP tools that return notes. */
export const DELIVERY_CHANNELS = ["briefing", "context", "search", "decisions", "impact"] as const;
export const DeliveryChannelSchema = z.enum(DELIVERY_CHANNELS);
export type DeliveryChannel = z.infer<typeof DeliveryChannelSchema>;

/**
 * One hand-over of notes to an agent. Buddy knows what it gave and when; it cannot know whether the model acted on
 * it, so nothing here claims a note was "used". The request itself (task text, search words) is never stored.
 */
export const ContextDeliverySchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  agent: z.string(),
  channel: DeliveryChannelSchema,
  /** How many notes were given at the time; `notes` can be shorter if some were deleted since. */
  noteCount: z.number().int().nonnegative(),
  notes: z.array(z.object({ id: z.string(), title: z.string(), category: MemoryCategorySchema })),
});
export type ContextDelivery = z.infer<typeof ContextDeliverySchema>;

/** Overview figures for the last `days` days. */
export const DeliverySummarySchema = z.object({
  days: z.number().int().positive(),
  deliveries: z.number().int().nonnegative(),
  /** Distinct notes given at least once. */
  notesGiven: z.number().int().nonnegative(),
  /**
   * Claude Code sessions active in the period, and how many of them were given nothing. Only Claude Code: Codex
   * doesn't tell Buddy's MCP server which session a request belongs to, so "given nothing" can't be known for it.
   */
  claudeSessions: z.number().int().nonnegative(),
  claudeSessionsWithoutContext: z.number().int().nonnegative(),
});
export type DeliverySummary = z.infer<typeof DeliverySummarySchema>;

export const DeliverySummaryQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(365).optional() });
