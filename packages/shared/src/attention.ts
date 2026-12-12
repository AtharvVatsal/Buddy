import { z } from "zod";

/**
 * The Overview's "Needs your attention" list. Every item is computed on request from data Buddy already has
 * (notes, recorded sessions, the working tree, the index) — nothing is stored, so an item disappears as soon as
 * its cause is gone (the note is reviewed, a later test run passes, the change is committed…).
 */
export const ATTENTION_KINDS = ["failing_test", "high_attention_change", "decisions_touched", "unreviewed_notes", "sensitive_files", "missing_files"] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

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
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

export const AttentionListSchema = z.object({
  items: z.array(AttentionItemSchema),
  /** Sources Buddy could not read this time (e.g. git failed); their items may be missing. */
  unavailable: z.array(z.string()),
});
export type AttentionList = z.infer<typeof AttentionListSchema>;
