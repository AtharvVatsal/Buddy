import { z } from "zod";
import { isPrecise, reasonCoverage, wordCoverage } from "./claim-words";
import type { EvidenceItem, EvidenceRef } from "./outbound";

const LABELS = ["documented", "observed", "inferred", "hypothetical"] as const;
const CONFIDENCE = ["low", "medium", "high"] as const;
export const MAX_CLAIMS = 10;
export const MAX_CANNOT_TELL = 5;
/**
 * The share of a claim's key words its evidence must mention for the claim to stay documented or observed, and for
 * high confidence. Set from 378 hand-judged claims of the answer-quality evaluation: at 3/4, 93% of a 7B model's claims
 * left documented or observed were right (70% before) and none of its right claims ended up hypothetical; a 1.5B
 * model's went from 27% to 52%.
 */
const FIRM_WORDS = 3 / 4;
const HIGH_CONFIDENCE_WORDS = 0.85;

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
  /**
   * "valid" as made; "relabelled" when the label didn't fit the kind of evidence cited (something written is
   * documented, something the history shows is observed); "downgraded" when Buddy lowered the label or the confidence.
   */
  validation: "valid" | "relabelled" | "downgraded";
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
  // Buddy's own counts carry names (sent as commit messages are) but nobody wrote them: they show, they don't state
  const states = item.ref.type !== "fact" && (sent.has("commitMessages") || sent.has("docText") || sent.has("noteText"));
  const shows = item.ref.type === "commit" || item.ref.type === "file" || item.ref.type === "milestone" || item.ref.type === "branch_line" || item.ref.type === "fact";
  return { states, shows };
}

/** Everything of a piece of evidence the model saw, as text: its heading, the text and the paths sent. */
function sentText(item: EvidenceItem): string {
  return [item.heading, ...item.fields.flatMap((f) => [f.text ?? "", ...(f.paths ?? [])])].join("\n");
}

const quoteList = (words: readonly string[]) => {
  const q = words.map((w) => `"${w}"`);
  return q.length === 1 ? q[0]! : `${q.slice(0, -1).join(", ")} or ${q[q.length - 1]}`;
};
const andList = (words: readonly string[]) => (words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** Who wrote a commit, as sent with it. */
const authorsOf = (item: EvidenceItem) => (item.ref.type === "commit" ? item.fields.filter((f) => f.label === "author" && f.text).map((f) => f.text!) : []);
/** The people a people-by-commits count names ("Grace Hopper: 8 commits"). */
const peopleIn = (item: EvidenceItem) => (item.ref.type === "fact" ? item.fields.flatMap((f) => [...(f.text ?? "").matchAll(/^(.+?): [\d,]+ commits?\b/gm)].map((m) => m[1]!.trim())) : []);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, name: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?:$|[^\\p{L}\\p{N}])`, "iu").test(text);
/** Words that show a claim knows a change was undone. */
const UNDONE = /\b(?:revert\w*|undo\w*|undid|rolled\s+back|roll\w*\s+back|backed\s+out|taken\s+out|removed\s+again)\b/i;

/**
 * Checks each claim against what was actually supplied (§ provenance rules):
 * 1. every cited id must be one Buddy put in the request, and its evidence must still exist;
 * 2. the label must fit the kind of evidence — documented rests on something stated (a commit message, doc or note
 *    that was sent), observed on a commit, file or structure fact (Buddy's own counts included); a claim citing the
 *    other kind is relabelled, and one citing neither is lowered to hypothetical;
 * 3. a documented or observed claim's evidence must mention most of what it says (its key words), or it is lowered to
 *    inferred with low confidence; high confidence, whatever the label, needs nearly all of them;
 *    Words naming one exact thing (a hash, a number or date, a file name) must all be there: one wrong is enough;
 * 4. a documented or observed claim is also lowered when the reason it states ("because …") isn't in its evidence,
 *    when it names someone who wrote none of the commits it cites, or when it rests on a commit that was later
 *    reverted without citing or mentioning the revert (`kb.revertedBy`);
 * 5. inferred rests on two pieces (with one it keeps the label at low confidence); hypothetical must say what it is an
 *    alternative to.
 * A claim with no valid evidence is dropped. Every change says why in the confidence reason: nothing is kept silently.
 * `ignoreWords`: the project's own names, which evidence about it needn't repeat.
 */
export function validateClaims(
  claims: readonly ModelClaim[],
  supplied: readonly EvidenceItem[],
  kb: { exists(ref: EvidenceRef): boolean; revertedBy?(sha: string): readonly string[] },
  opts: { ignoreWords?: readonly string[] } = {},
): ClaimCheck {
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
    if (c.label === "hypothetical" && !alternative) {
      out.dropped.push({ text: c.text, reason: "It's marked hypothetical but doesn't say what it is an alternative to." });
      continue;
    }
    const evidence = valid.map((i) => ({ id: i.id, ref: i.ref }));
    const keep = (label: CheckedClaim["label"], confidence: CheckedClaim["confidence"], validation: CheckedClaim["validation"], why: string | null) =>
      out.claims.push({ text: c.text, label, confidence, confidenceReason: why ? `${why} ${c.confidenceReason}`.trim() : c.confidenceReason, validation, alternativeTo: alternative, evidence });

    const states = valid.some((i) => supports(i).states);
    const shows = valid.some((i) => supports(i).shows);
    let label = c.label;
    let relabelled: string | null = null;
    if (label === "documented" && !states) {
      if (!shows) {
        keep("hypothetical", "low", "downgraded", "Marked documented, but none of its evidence states anything (a commit message, doc or note).");
        continue;
      }
      label = "observed";
      relabelled = "Marked documented, but its evidence is the history itself (commits, files or structure), so Buddy labels it observed.";
    } else if (label === "observed" && !shows) {
      if (!states) {
        keep("hypothetical", "low", "downgraded", "Marked observed, but none of its evidence is a commit, file or structure fact.");
        continue;
      }
      label = "documented";
      relabelled = "Marked observed, but its evidence is what someone wrote (a commit message, doc or note), so Buddy labels it documented.";
    }

    if (label === "inferred" && valid.length < 2) {
      keep("inferred", "low", c.confidence === "low" ? "valid" : "downgraded", c.confidence === "low" ? null : "Marked inferred, but it rests on one piece of evidence.");
      continue;
    }
    const firm = label === "documented" || label === "observed";
    if (firm || c.confidence === "high") {
      const texts = valid.map(sentText);
      const ignore = opts.ignoreWords ?? [];
      const words = wordCoverage(c.text, texts, ignore);
      const wrongDetail = words.missing.some(isPrecise);
      if (firm && (words.share < FIRM_WORDS || wrongDetail)) {
        keep("inferred", "low", "downgraded", `Marked ${c.label}, but its evidence doesn't mention ${quoteList(words.missing)}.`);
        continue;
      }
      const lower = firm ? firmFault(c.text, valid, texts, ignore) : null;
      if (lower) {
        keep("inferred", "low", "downgraded", `Marked ${c.label}, but ${lower}`);
        continue;
      }
      // an inference may go beyond its evidence, but not with high confidence
      if (c.confidence === "high" && (words.share < HIGH_CONFIDENCE_WORDS || wrongDetail)) {
        keep(label, "medium", "downgraded", [relabelled, `High confidence, but its evidence doesn't mention ${quoteList(words.missing)}.`].filter(Boolean).join(" "));
        continue;
      }
    }
    keep(label, c.confidence, relabelled ? "relabelled" : "valid", relabelled);
  }
  return out;

  /** What a firm claim says that its evidence contradicts or doesn't back, beyond its words; null when nothing. */
  function firmFault(text: string, valid: readonly EvidenceItem[], texts: readonly string[], ignore: readonly string[]): string | null {
    const reason = reasonCoverage(text, texts, ignore);
    if (reason && reason.share < HIGH_CONFIDENCE_WORDS) return `its evidence doesn't give the reason it states: it doesn't mention ${quoteList(reason.missing)}.`;

    const authors = [...new Set(valid.flatMap(authorsOf))];
    if (authors.length > 0) {
      const known = new Set([...supplied.flatMap(authorsOf), ...supplied.flatMap(peopleIn)]);
      const others = [...known].filter((n) => !authors.includes(n) && mentions(text, n));
      if (others.length > 0) return `the commits it cites are by ${andList(authors)}, not ${andList(others)}.`;
    }

    if (kb.revertedBy && !UNDONE.test(text)) {
      const cited = new Set(valid.flatMap((i) => (i.ref.type === "commit" ? [i.ref.sha] : [])));
      for (const sha of cited) {
        const by = kb.revertedBy(sha).filter((r) => !cited.has(r));
        if (by.length > 0) return `commit ${sha.slice(0, 7)} it cites was later reverted by ${andList(by.map((r) => r.slice(0, 7)))}.`;
      }
    }
    return null;
  }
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
    case "fact":
      return item.ref.name === "history" ? "the history's counts" : "the people-by-commits count";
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
