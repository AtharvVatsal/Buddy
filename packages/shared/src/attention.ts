import { z } from "zod";

/**
 * The Overview's "Needs your attention" list. Every item is computed on request from data Buddy already has
 * (notes, recorded sessions, the working tree, the index), so an item disappears as soon as its cause is gone (the
 * note is reviewed, a later test run passes, the change is committed…). The only thing stored is a dismissal: which
 * version of an item (its evidence fingerprint) the developer set aside, and why.
 */
export const ATTENTION_KINDS = ["failing_test", "high_attention_change", "decisions_touched", "unreviewed_notes", "sensitive_files", "missing_files"] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** Why an item was dismissed: dealt with, not worth showing, or not true. Kept as feedback on the list itself. */
export const ATTENTION_DISMISS_REASONS = ["handled", "not_useful", "wrong"] as const;
export type AttentionDismissReason = (typeof ATTENTION_DISMISS_REASONS)[number];

/** How long a recorded session that touched a sensitive file stays on the list. */
export const ATTENTION_SENSITIVE_DAYS = 7;

export const AttentionEvidenceSchema = z.object({
  text: z.string(),
  /** An app route (e.g. `/memory?m=…`) when the evidence has its own page. */
  to: z.string().nullable(),
});
export type AttentionEvidence = z.infer<typeof AttentionEvidenceSchema>;

export const AttentionItemSchema = z.object({
  kind: z.enum(ATTENTION_KINDS),
  /** danger: something failed or scored high; warn: worth a look. Always paired with words. */
  tone: z.enum(["danger", "warn"]),
  title: z.string(),
  /** Why Buddy lists it, in one sentence. */
  detail: z.string(),
  evidence: z.array(AttentionEvidenceSchema),
  /** Where to deal with it. */
  action: z.object({ label: z.string(), to: z.string() }),
  /** When the underlying thing happened, if there is one moment. */
  at: z.iso.datetime().nullable(),
  /** Identifies this version of the item: it changes when its title, evidence or target change. */
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  /** Set when an earlier version of this item was dismissed and its evidence has changed since. */
  reopened: z.object({ reason: z.enum(ATTENTION_DISMISS_REASONS), dismissedAt: z.iso.datetime() }).nullable(),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

/** An item hidden because the developer dismissed it and its evidence hasn't changed since. */
export const DismissedAttentionSchema = z.object({
  kind: z.enum(ATTENTION_KINDS),
  title: z.string(),
  reason: z.enum(ATTENTION_DISMISS_REASONS),
  dismissedAt: z.iso.datetime(),
});
export type DismissedAttention = z.infer<typeof DismissedAttentionSchema>;

export const DismissAttentionInputSchema = z.object({
  kind: z.enum(ATTENTION_KINDS),
  /** The fingerprint of the version being dismissed, as shown; refused if the item has changed since. */
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  reason: z.enum(ATTENTION_DISMISS_REASONS),
});
export type DismissAttentionInput = z.infer<typeof DismissAttentionInputSchema>;

export const AttentionKindParamsSchema = z.object({ id: z.string().min(1), kind: z.enum(ATTENTION_KINDS) });

export const AttentionListSchema = z.object({
  items: z.array(AttentionItemSchema),
  /** Sources Buddy could not read this time (e.g. git failed); their items may be missing. */
  unavailable: z.array(z.string()),
  /** Items hidden by a dismissal, so a short list is never mistaken for everything. */
  dismissed: z.array(DismissedAttentionSchema),
});
export type AttentionList = z.infer<typeof AttentionListSchema>;
