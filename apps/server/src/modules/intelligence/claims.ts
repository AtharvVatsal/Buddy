import { z } from "zod";
import type { EvidenceItem, EvidenceRef } from "./outbound";

const LABELS = ["documented", "observed", "inferred", "hypothetical"] as const;
const CONFIDENCE = ["low", "medium", "high"] as const;
export const MAX_CLAIMS = 10;
export const MAX_CANNOT_TELL = 5;

/** One statement as the model makes it: its label, confidence with a reason, and the evidence ids it rests on. */
export const ModelClaimSchema = z.object({
  text: z.string().trim().min(1).max(2_000),
  label: z.enum(LABELS),
  confidence: z.enum(CONFIDENCE),
  confidenceReason: z.string().trim().max(500),
  evidence: z.array(z.string()).max(20),
  alternativeTo: z.string().nullable(),
});
export type ModelClaim = z.infer<typeof ModelClaimSchema>;

/**
 * The whole answer: claims only — no free-standing summary, because every statement must carry its own evidence —
 * and what the model says it can't establish from the evidence.
 */
export const AnswerSchema = z.object({
  claims: z.array(ModelClaimSchema).max(40),
  cannotTell: z.array(z.string().trim().min(1).max(500)).max(20),
});
export type Answer = z.infer<typeof AnswerSchema>;

/** The same shape as a JSON schema, for endpoints that enforce one (strict mode: every property required). */
export const ANSWER_JSON_SCHEMA = {
  name: "answer",
  jsonSchema: {
    type: "object",
    properties: {
      // bounded so a model that starts repeating itself is stopped by the grammar instead of running out of room
      claims: {
        type: "array",
        maxItems: MAX_CLAIMS,
        items: {
          type: "object",
          properties: {
            text: { type: "string" },
            label: { type: "string", enum: [...LABELS] },
            confidence: { type: "string", enum: [...CONFIDENCE] },
            confidenceReason: { type: "string" },
            evidence: { type: "array", items: { type: "string" } },
            alternativeTo: { type: ["string", "null"] },
          },
          required: ["text", "label", "confidence", "confidenceReason", "evidence", "alternativeTo"],
          additionalProperties: false,
        },
      },
      cannotTell: { type: "array", maxItems: MAX_CANNOT_TELL, items: { type: "string" } },
    },
    required: ["claims", "cannotTell"],
    additionalProperties: false,
  },
};

export interface CheckedClaim {
  text: string;
  label: (typeof LABELS)[number];
  confidence: (typeof CONFIDENCE)[number];
  confidenceReason: string;
  /** "valid" as made, or "downgraded" to hypothetical because the evidence didn't support its label. */
  validation: "valid" | "downgraded";
  alternativeTo: string | null;
  evidence: { id: string; ref: EvidenceRef }[];
}

export interface ClaimCheck {
  claims: CheckedClaim[];
  dropped: { text: string; reason: string }[];
  /** Ids the model cited that Buddy never supplied: made up. */
  unknownIds: string[];
}

/** What a piece of evidence can support: something stated (text someone wrote) and/or something seen (structure). */
function supports(item: EvidenceItem): { states: boolean; shows: boolean } {
  const sent = new Set(item.fields.map((f) => f.category));
  const states = sent.has("commitMessages") || sent.has("docText") || sent.has("noteText");
  const shows = item.ref.type === "commit" || item.ref.type === "file" || item.ref.type === "milestone" || item.ref.type === "branch_line";
  return { states, shows };
}

/**
 * Checks each claim against what was actually supplied (§ provenance rules):
 * 1. every cited id must be one Buddy put in the request, and its evidence must still exist;
 * 2. the label must fit the evidence — documented needs something stated (a commit message, doc or note that was
 *    sent), observed needs a commit, file or structure fact, inferred needs two pieces, hypothetical must say what it
 *    is an alternative to.
 * A claim with no valid evidence is dropped; one whose label doesn't fit is downgraded to hypothetical with low
 * confidence and the reason. Nothing is kept silently.
 */
export function validateClaims(claims: readonly ModelClaim[], supplied: readonly EvidenceItem[], kb: { exists(ref: EvidenceRef): boolean }): ClaimCheck {
  const byId = new Map(supplied.map((i) => [i.id, i]));
  const out: ClaimCheck = { claims: [], dropped: [], unknownIds: [] };
  const seen = new Set<string>();
  for (const c of claims) {
    const key = c.text.trim().toLowerCase();
    if (seen.has(key)) {
      out.dropped.push({ text: c.text, reason: "It repeats an earlier claim." });
      continue;
    }
    seen.add(key);
    const cited = [...new Set(c.evidence.map((e) => e.trim()))];
    const unknown = cited.filter((id) => !byId.has(id));
    out.unknownIds.push(...unknown.filter((id) => !out.unknownIds.includes(id)));
    const known = cited.filter((id) => byId.has(id));
    const gone = known.filter((id) => !kb.exists(byId.get(id)!.ref));
    const valid = known.filter((id) => !gone.includes(id)).map((id) => byId.get(id)!);

    if (cited.length === 0) {
      out.dropped.push({ text: c.text, reason: "It cited no evidence." });
      continue;
    }
    if (valid.length === 0) {
      out.dropped.push({
        text: c.text,
        reason: known.length === 0 ? `It cited no evidence Buddy supplied (${unknown.join(", ")}).` : `Its evidence is no longer in the knowledge base (${gone.join(", ")}).`,
      });
      continue;
    }

    const alternative = c.alternativeTo?.trim() || null;
    let problem: string | null = null;
    if (c.label === "documented" && !valid.some((i) => supports(i).states)) problem = "Marked documented, but none of its evidence states anything (a commit message, doc or note).";
    else if (c.label === "observed" && !valid.some((i) => supports(i).shows)) problem = "Marked observed, but none of its evidence is a commit, file or structure fact.";
    else if (c.label === "inferred" && valid.length < 2) problem = "Marked inferred, but it cites only one piece of evidence.";
    else if (c.label === "hypothetical" && !alternative) {
      out.dropped.push({ text: c.text, reason: "It's marked hypothetical but doesn't say what it is an alternative to." });
      continue;
    }

    const evidence = valid.map((i) => ({ id: i.id, ref: i.ref }));
    out.claims.push(
      problem
        ? { text: c.text, label: "hypothetical", confidence: "low", confidenceReason: `${problem} ${c.confidenceReason}`.trim(), validation: "downgraded", alternativeTo: alternative, evidence }
        : { text: c.text, label: c.label, confidence: c.confidence, confidenceReason: c.confidenceReason, validation: "valid", alternativeTo: alternative, evidence },
    );
  }
  return out;
}

/** How a reader knows a piece of evidence: the ids (E1, E2…) only mean something inside one request. */
function evidenceName(item: EvidenceItem): string {
  switch (item.ref.type) {
    case "commit":
      return `commit ${item.ref.sha.slice(0, 7)}`;
    case "doc":
    case "file":
      return item.ref.path;
    case "note":
      return "a note";
    case "milestone":
    case "branch_line":
      return item.heading.split(" · ")[0]!;
  }
}

/**
 * Models write the ids they were given into their sentences ("the first commit (E6)"). Swaps each id Buddy supplied
 * for the evidence's name; an id Buddy never supplied is left as written, so a made-up one stays visible.
 */
export function nameEvidence(text: string, supplied: readonly EvidenceItem[]): string {
  const byId = new Map(supplied.map((i) => [i.id, i]));
  return text.replace(/\bE\d+\b/g, (id) => {
    const item = byId.get(id);
    return item ? evidenceName(item) : id;
  });
}
