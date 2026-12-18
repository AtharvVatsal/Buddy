import { describe, expect, it } from "vitest";
import { ANSWER_JSON_SCHEMA, AnswerSchema, validateClaims, type ModelClaim } from "../src/modules/intelligence/claims";
import type { EvidenceItem } from "../src/modules/intelligence/outbound";

const SHA = "a".repeat(40);
const SUPPLIED: EvidenceItem[] = [
  { id: "E1", ref: { type: "commit", sha: SHA }, heading: "commit", fields: [{ category: "commitMessages", label: "message", text: "feat: add Stripe payments" }] },
  { id: "E2", ref: { type: "doc", path: "docs/adr/1.md", blobSha: "b".repeat(40) }, heading: "doc", fields: [{ category: "docText", label: "text", text: "We chose Stripe to handle payments." }] },
  { id: "E3", ref: { type: "milestone", nodeId: "m1" }, heading: "milestone", fields: [{ category: "filePaths", label: "busiest modules", paths: ["src"] }] },
  // a commit whose message wasn't allowed out: it can show that something happened, not what anyone said
  { id: "E4", ref: { type: "commit", sha: "c".repeat(40) }, heading: "commit", fields: [{ category: "filePaths", label: "files", paths: ["src/a.ts"] }] },
  { id: "E5", ref: { type: "note", memoryId: "note-1" }, heading: "note", fields: [{ category: "noteText", label: "note", text: "Payments live in one module." }] },
];
const everythingExists = { exists: () => true };
const claim = (over: Partial<ModelClaim>): ModelClaim => ({ text: "Stripe handles payments.", label: "documented", confidence: "high", confidenceReason: "The ADR says so.", evidence: ["E2"], alternativeTo: null, ...over });

describe("checking a model's claims", () => {
  it("keeps claims whose label their evidence supports", () => {
    const out = validateClaims(
      [
        claim({}),
        claim({ text: "Payments were added in one commit.", label: "observed", evidence: ["E1"] }),
        claim({ text: "Payments came early in the project.", label: "inferred", evidence: ["E1", "E3"], confidence: "medium" }),
        claim({ text: "PayPal could have been used.", label: "hypothetical", evidence: ["E2"], alternativeTo: "Using Stripe for payments", confidence: "low" }),
        claim({ text: "Payments live in one module.", label: "documented", evidence: ["E5"] }),
      ],
      SUPPLIED,
      everythingExists,
    );
    expect(out.dropped).toEqual([]);
    expect(out.claims.map((c) => [c.label, c.validation, c.evidence.map((e) => e.id)])).toEqual([
      ["documented", "valid", ["E2"]],
      ["observed", "valid", ["E1"]],
      ["inferred", "valid", ["E1", "E3"]],
      ["hypothetical", "valid", ["E2"]],
      ["documented", "valid", ["E5"]],
    ]);
    expect(out.claims[0]!.evidence[0]!.ref).toEqual({ type: "doc", path: "docs/adr/1.md", blobSha: "b".repeat(40) });
  });

  it("drops claims citing only ids Buddy never supplied, and strips made-up ids from the rest", () => {
    const out = validateClaims([claim({ evidence: ["E99", "E7"] }), claim({ text: "Second.", evidence: ["E2", "E42", "E2"] }), claim({ text: "No evidence.", evidence: [] })], SUPPLIED, everythingExists);
    expect(out.claims.map((c) => [c.text, c.evidence.map((e) => e.id)])).toEqual([["Second.", ["E2"]]]);
    expect(out.dropped).toEqual([
      { text: "Stripe handles payments.", reason: "It cited no evidence Buddy supplied (E99, E7)." },
      { text: "No evidence.", reason: "It cited no evidence." },
    ]);
    expect(out.unknownIds).toEqual(["E99", "E7", "E42"]);
  });

  it("drops evidence that no longer exists in the knowledge base", () => {
    const out = validateClaims([claim({ label: "observed", evidence: ["E1"] })], SUPPLIED, { exists: (ref) => ref.type !== "commit" });
    expect(out.claims).toEqual([]);
    expect(out.dropped[0]!.reason).toBe("Its evidence is no longer in the knowledge base (E1).");
  });

  it("lowers a claim whose evidence doesn't mention what it says to inferred, low, and names the missing words", () => {
    const out = validateClaims(
      [
        claim({ text: "Stripe handles payments because PayPal was too expensive.", evidence: ["E2"] }),
        claim({ text: "Payments were added for invoicing customers.", label: "observed", evidence: ["E1"] }),
      ],
      SUPPLIED,
      everythingExists,
    );
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([
      ["inferred", "downgraded", "low"],
      ["inferred", "downgraded", "low"],
    ]);
    expect(out.claims[0]!.confidenceReason).toBe('Marked documented, but its evidence doesn\'t mention "paypal", "too" or "expensive". The ADR says so.');
  });

  it("relabels a claim by the kind of evidence it cites: what someone wrote is documented, what the history shows is observed", () => {
    const out = validateClaims(
      [claim({ text: "Payments live in one module.", label: "observed", evidence: ["E5"] })], // a note is said, not seen
      SUPPLIED,
      everythingExists,
    );
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([["documented", "relabelled", "high"]]);
    expect(out.claims[0]!.confidenceReason).toBe("Marked observed, but its evidence is what someone wrote (a commit message, doc or note), so Buddy labels it documented. The ADR says so.");
  });

  it("keeps the label when a structure fact shows what a claim marked documented says", () => {
    const supplied: EvidenceItem[] = [{ id: "E1", ref: { type: "milestone", nodeId: "m2" }, heading: "milestone candidate #2 · 40 commits · busiest: src", fields: [] }];
    const out = validateClaims([claim({ text: "Milestone two had 40 commits in src.", label: "documented", evidence: ["E1"] })], supplied, everythingExists);
    expect(out.claims.map((c) => [c.label, c.validation])).toEqual([["observed", "relabelled"]]);
  });

  it("lowers a documented claim with nothing stated or shown behind it to hypothetical, as before", () => {
    const out = validateClaims([claim({ text: "The team said files change.", label: "documented", evidence: ["E4"] })], [SUPPLIED[3]!].map((i) => ({ ...i, ref: { type: "doc" as const, path: "a.md", blobSha: "d".repeat(40) } })), everythingExists);
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([["hypothetical", "downgraded", "low"]]);
  });

  it("keeps an inference from one piece of evidence as inferred, with low confidence", () => {
    const out = validateClaims([claim({ text: "Z follows.", label: "inferred", evidence: ["E1"] })], SUPPLIED, everythingExists);
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([["inferred", "downgraded", "low"]]);
    expect(out.claims[0]!.confidenceReason).toMatch(/^Marked inferred, but it rests on one piece of evidence\./);
  });

  it("lowers high confidence to medium when the evidence mentions most but not all of the claim", () => {
    const out = validateClaims([claim({ text: "Stripe handles payments and refunds.", evidence: ["E2"] })], SUPPLIED, everythingExists);
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([["documented", "downgraded", "medium"]]);
    expect(out.claims[0]!.confidenceReason).toMatch(/^High confidence, but its evidence doesn't mention "refunds"\./);
  });

  it("lowers high confidence in an inference to medium when its evidence doesn't mention what it says", () => {
    const out = validateClaims(
      [
        claim({ text: "Payments moved from PayPal to Stripe.", label: "inferred", evidence: ["E1", "E2"] }),
        claim({ text: "Stripe handles payments.", label: "inferred", evidence: ["E1", "E2"] }),
      ],
      SUPPLIED,
      everythingExists,
    );
    expect(out.claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([
      ["inferred", "downgraded", "medium"],
      ["inferred", "valid", "high"],
    ]);
    expect(out.claims[0]!.confidenceReason).toMatch(/^High confidence, but its evidence doesn't mention "moved" or "paypal"\./);
  });

  it("labels a claim resting on Buddy's own counts observed: a count is worked out from the history, not written by anyone", () => {
    const supplied: EvidenceItem[] = [
      { id: "E1", ref: { type: "fact", name: "contributors" }, heading: "facts · people by commits", fields: [{ category: "commitMessages", label: "people by commits", text: "Ada Lovelace: 40 commits, 2024-03-01 to 2025-01-12" }] },
    ];
    const out = validateClaims([claim({ text: "Ada Lovelace made 40 commits.", label: "documented", evidence: ["E1"] })], supplied, everythingExists);
    expect(out.claims.map((c) => [c.label, c.validation])).toEqual([["observed", "relabelled"]]);
  });

  it("doesn't count the project's own name as a word the evidence has to repeat", () => {
    const text = "Shopkeeper handles payments with Stripe.";
    expect(validateClaims([claim({ text })], SUPPLIED, everythingExists, { ignoreWords: ["Shopkeeper"] }).claims.map((c) => [c.label, c.validation])).toEqual([["documented", "valid"]]);
    expect(validateClaims([claim({ text })], SUPPLIED, everythingExists).claims.map((c) => [c.label, c.validation, c.confidence])).toEqual([["documented", "downgraded", "medium"]]);
  });

  it("drops a hypothetical that doesn't say what it is an alternative to", () => {
    const out = validateClaims([claim({ label: "hypothetical", alternativeTo: null }), claim({ text: "Another possibility.", label: "hypothetical", alternativeTo: "  " })], SUPPLIED, everythingExists);
    expect(out.claims).toEqual([]);
    expect(out.dropped.map((d) => d.reason)).toEqual(["It's marked hypothetical but doesn't say what it is an alternative to.", "It's marked hypothetical but doesn't say what it is an alternative to."]);
  });

  it("drops a claim that repeats an earlier one", () => {
    const out = validateClaims([claim({}), claim({ text: "  stripe handles payments. " }), claim({ text: "Something else.", evidence: ["E5"] })], SUPPLIED, everythingExists);
    expect(out.claims.map((c) => c.text)).toEqual(["Stripe handles payments.", "Something else."]);
    expect(out.dropped).toEqual([{ text: "  stripe handles payments. ", reason: "It repeats an earlier claim." }]);
  });

  it("asks for a bounded answer, so a model that repeats itself stops instead of running out of room", () => {
    const schema = ANSWER_JSON_SCHEMA.jsonSchema as { properties: { claims: { maxItems: number }; cannotTell: { maxItems: number } } };
    expect(schema.properties.claims.maxItems).toBe(10);
    expect(schema.properties.cannotTell.maxItems).toBe(5);
  });

  it("reads the model's answer strictly", () => {
    const good = { claims: [claim({})], cannotTell: ["Who approved it."] };
    expect(AnswerSchema.parse(good)).toEqual(good);
    for (const bad of [{ claims: [] }, { claims: [{ ...claim({}), label: "certain" }], cannotTell: [] }, { claims: [{ ...claim({}), confidence: "90%" }], cannotTell: [] }, { claims: "none", cannotTell: [] }]) {
      expect(AnswerSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
