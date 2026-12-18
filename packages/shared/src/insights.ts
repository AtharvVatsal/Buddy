import { z } from "zod";
import { DATA_CATEGORIES, EvidenceRefSchema } from "./model-provider";

export const REVIEW_STATUSES = ["unreviewed", "confirmed", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/**
 * One checked statement. `label` says how it is known (documented, observed, inferred, hypothetical); confidence is
 * a level with a reason, never a percentage; `validation` is "relabelled" when the label didn't fit the kind of
 * evidence cited (written text is documented, the history itself observed), "downgraded" when Buddy lowered the label
 * or the confidence because the cited evidence didn't support it. A valid citation shows where to look; it doesn't prove the claim.
 */
export const ClaimSchema = z.object({
  text: z.string(),
  label: z.enum(["documented", "observed", "inferred", "hypothetical"]),
  confidence: z.enum(["low", "medium", "high"]),
  confidenceReason: z.string(),
  validation: z.enum(["valid", "relabelled", "downgraded"]),
  alternativeTo: z.string().nullable(),
  evidence: z.array(EvidenceRefSchema),
});
export type Claim = z.infer<typeof ClaimSchema>;

/** What was sent to the model for an answer: how much evidence, what was held back. Never the text itself. */
export const AnswerContextSchema = z.object({
  local: z.boolean(),
  items: z.number().int().nonnegative(),
  leftOut: z.number().int().nonnegative(),
  withheld: z.array(z.object({ category: z.enum(DATA_CATEGORIES), fields: z.number().int() })),
  excludedPaths: z.number().int().nonnegative(),
  redactions: z.number().int().nonnegative(),
  /** How long the model took. */
  ms: z.number().int().nonnegative(),
});
export type AnswerContext = z.infer<typeof AnswerContextSchema>;

/** Something the reasoning produced (an answer, the project explanation) as stored: its claims and what didn't hold up. */
export const InsightSchema = z.object({
  id: z.string(),
  kind: z.enum(["answer", "project_summary"]),
  claims: z.array(ClaimSchema),
  /** Claims Buddy threw away, with why. */
  dropped: z.array(z.object({ text: z.string(), reason: z.string() })),
  /** What the model said it couldn't establish from the evidence. */
  cannotTell: z.array(z.string()),
  context: AnswerContextSchema.nullable(),
  model: z.string(),
  createdAt: z.string().datetime(),
  reviewStatus: z.enum(REVIEW_STATUSES),
  /** Why it may no longer match the project (cited evidence changed or is gone); null while it does. Still readable. */
  stale: z.string().nullable(),
});
export type Insight = z.infer<typeof InsightSchema>;

/** A question and its answer. The answer is null only when it was removed on its own. */
export const ConversationTurnSchema = z.object({
  id: z.string(),
  question: z.string(),
  askedAt: z.string().datetime(),
  answer: InsightSchema.nullable(),
});
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;

export const ConversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  turns: z.number().int().nonnegative(),
});
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;

export const ConversationSchema = ConversationSummarySchema.omit({ turns: true }).extend({ turns: z.array(ConversationTurnSchema) });
export type Conversation = z.infer<typeof ConversationSchema>;

/** Without a conversation id the question starts a new conversation. */
export const AskQuestionSchema = z.object({ question: z.string().trim().min(1).max(2_000), conversationId: z.string().min(1).optional() }).strict();
export type AskQuestion = z.infer<typeof AskQuestionSchema>;

export const AskResultSchema = z.object({
  conversationId: z.string(),
  turn: ConversationTurnSchema.extend({ answer: InsightSchema }),
});
export type AskResult = z.infer<typeof AskResultSchema>;

export const ReviewInsightSchema = z.object({ status: z.enum(REVIEW_STATUSES) }).strict();
export type ReviewInsight = z.infer<typeof ReviewInsightSchema>;

export const ConversationParamsSchema = z.object({ id: z.string().min(1), conversationId: z.string().min(1) });
export const InsightParamsSchema = z.object({ id: z.string().min(1), insightId: z.string().min(1) });

/** The project's current explanation; null until one is made. */
export const ProjectSummarySchema = z.object({ summary: InsightSchema.nullable() });
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
