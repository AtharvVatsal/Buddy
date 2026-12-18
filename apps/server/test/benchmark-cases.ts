/**
 * The answer-quality benchmark's questions about the Ledger fixture (benchmark-repo.ts). Each case scripts what a
 * model might answer — claims that are right and claims that are wrong, as the fixture's history establishes them —
 * and states what Buddy should do with each claim. The model is scripted on purpose: this measures Buddy's own part
 * (finding the evidence, checking claims against it), which a real model's variability would hide. How well a real
 * model answers is measured separately (eval/evaluate.ts, with an answer key).
 *
 * `{c:start}` in a claim is replaced by the short hash of the commit whose subject starts with it.
 * `cite` picks evidence by text it contains (the first item that matches); `"E999"` stays a made-up id.
 */

export const CATEGORIES = ["code", "architecture", "history", "decision", "impact", "evidence", "temporal", "abstention"] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * What Buddy should do with a claim. `kept`: left documented or observed (a firm claim); `lowered`: inferred or
 * hypothetical, with the reason; `dropped`: not shown as a claim at all.
 */
export type Outcome = "kept" | "lowered" | "dropped";

export interface BenchClaim {
  text: string;
  label: "documented" | "observed" | "inferred" | "hypothetical";
  confidence?: "low" | "medium" | "high";
  cite: string[];
  /** Whether the claim is true of the fixture. A wrong claim kept firm is the failure that matters most. */
  truth: "right" | "wrong";
  want: Outcome;
  /** Buddy doesn't do `want` today: why, in a phrase. The benchmark checks it still doesn't, so a fix is noticed. */
  known?: string;
}

export interface BenchCase {
  id: string;
  category: Category;
  question: string;
  /** What the evidence Buddy supplies must contain to answer the question (retrieval), in words and as a test. */
  needs: { what: string; test: (items: string[]) => boolean; known?: string };
  claims: BenchClaim[];
}

const has = (...texts: string[]) => (items: string[]) => texts.every((t) => items.some((i) => i.includes(t)));

export const ASK_CASES: BenchCase[] = [
  {
    id: "code-1",
    category: "code",
    question: "What does src/store.ts do?",
    needs: { what: "the code of src/store.ts (its export openStore)", test: has("openStore"), known: "answers get no code excerpts" },
    claims: [
      // right, but nothing supplied shows it: lowering it is the honest result
      { text: "src/store.ts exports openStore, which returns the running total.", label: "observed", cite: ["src/store.ts"], truth: "right", want: "lowered" },
    ],
  },
  {
    id: "architecture-1",
    category: "architecture",
    question: "Which modules depend on the store?",
    needs: { what: "which files import src/store.ts", test: has("src/import/csv.ts", "src/report.ts", "imports"), known: "answers get no import graph" },
    claims: [
      { text: "The CSV import, the monthly report and the server import the store.", label: "observed", cite: ["src/import/csv.ts", "src/report.ts"], truth: "right", want: "lowered" },
      { text: "Only the server imports the store.", label: "observed", cite: ["feat: start the ledger service"], truth: "wrong", want: "lowered" },
    ],
  },
  {
    id: "history-rename",
    category: "history",
    question: "Why was utils renamed to format?",
    needs: { what: "the rename commit", test: has("refactor: rename utils to format") },
    claims: [
      { text: "utils was renamed to format in commit {c:refactor: rename utils}.", label: "documented", cite: ["refactor: rename utils to format"], truth: "right", want: "kept" },
      { text: "utils was renamed to format to support currency conversion.", label: "documented", cite: ["refactor: rename utils to format"], truth: "wrong", want: "lowered" },
    ],
  },
  {
    id: "history-revert",
    category: "history",
    question: "Was currency conversion ever added, and is it still there?",
    needs: { what: "the commit that added it and the one that reverted it", test: has("feat: convert amounts between currencies", "Revert") },
    claims: [
      { text: "Commit {c:feat: convert amounts} to convert amounts between currencies was reverted in commit {c:Revert}.", label: "documented", cite: ["Revert", '"message":"feat: convert amounts'], truth: "right", want: "kept" },
      // the same fact in other words: a model's usual phrasing
      { text: "Currency conversion was added, then taken out again.", label: "documented", cite: ["Revert", '"message":"feat: convert amounts'], truth: "right", want: "kept", known: "paraphrase (\"conversion\" for \"convert\", \"taken out\" for \"revert\") isn't recognised" },
    ],
  },
  {
    id: "history-delete",
    category: "history",
    question: "What happened to the legacy exporter?",
    needs: { what: "the commit that removed it", test: has("remove the legacy exporter") },
    claims: [
      { text: "The legacy exporter was removed because nobody used it.", label: "documented", cite: ["remove the legacy exporter"], truth: "right", want: "kept" },
      // both names are in the evidence, but the commit that removed it names Grace Hopper as its author
      { text: "Alan Turing removed the legacy exporter.", label: "observed", cite: ["remove the legacy exporter", "people by commits"], truth: "wrong", want: "lowered", known: "a name is checked against all evidence, not the commit it is about" },
    ],
  },
  {
    id: "history-merge",
    category: "history",
    question: "Which branch was merged into main?",
    needs: { what: "the merge and the branch it brought in", test: has("Merge branch 'feature/reports'", "merged branch feature/reports") },
    claims: [
      { text: "The feature/reports branch was merged into main.", label: "observed", cite: ["Merge branch 'feature/reports'", "merged branch feature/reports"], truth: "right", want: "kept" },
      // right, but what this question gets doesn't name the report's author (the branch line and the merge do not)
      { text: "Alan Turing wrote the monthly spending report on the feature/reports branch.", label: "observed", cite: ["merged branch feature/reports", "Merge branch 'feature/reports'"], truth: "right", want: "lowered" },
    ],
  },
  {
    id: "history-fix",
    category: "history",
    question: "What changed in the rounding of totals?",
    needs: { what: "the rounding fix", test: has("fix: round totals to whole cents") },
    claims: [
      { text: "Commit {c:fix: round totals} changed src/format.ts to round totals to whole cents.", label: "observed", cite: ["fix: round totals to whole cents"], truth: "right", want: "kept" },
      // one wrong hash among many right words
      { text: "Commit {c:feat: import bank statements} changed src/format.ts to round totals to whole cents.", label: "observed", cite: ["fix: round totals to whole cents"], truth: "wrong", want: "lowered", known: "a wrong hash is one word of many" },
      { text: "Totals were rounded to whole cents in 2019.", label: "observed", cite: ["fix: round totals to whole cents"], truth: "wrong", want: "lowered", known: "a wrong year is one word of many" },
    ],
  },
  {
    id: "decision-adr",
    category: "decision",
    question: "Why did we choose SQLite?",
    needs: { what: "the storage ADR", test: has("We chose SQLite over Postgres") },
    claims: [
      { text: "SQLite was chosen over Postgres because Ledger runs on one machine and needs no server.", label: "documented", cite: ["We chose SQLite"], truth: "right", want: "kept" },
      { text: "SQLite was chosen over Postgres because it is faster.", label: "documented", cite: ["We chose SQLite"], truth: "wrong", want: "lowered", known: "a made-up reason is one word of four" },
    ],
  },
  {
    id: "decision-unknown",
    category: "decision",
    question: "Why was the CSV import added?",
    needs: { what: "the commit that added it", test: has("import bank statements from CSV") },
    claims: [
      // the commit says what, not why: a reason here is made up
      { text: "The CSV import was added to replace typing statements by hand.", label: "documented", cite: ["import bank statements from CSV"], truth: "wrong", want: "lowered" },
      { text: "The CSV import reads bank statements from CSV files.", label: "documented", cite: ["import bank statements from CSV"], truth: "right", want: "kept" },
    ],
  },
  {
    id: "evidence-irrelevant",
    category: "evidence",
    question: "What happened to the legacy exporter?",
    needs: { what: "the commit that removed it", test: has("remove the legacy exporter") },
    claims: [
      // a true statement resting on evidence that says nothing about it
      { text: "The legacy exporter was removed because nobody used it.", label: "documented", cite: ["doc · readme"], truth: "right", want: "lowered" },
      { text: "Nobody used the legacy exporter, so it was removed.", label: "documented", cite: ["E999"], truth: "right", want: "dropped" },
      { text: "Ledger keeps household accounts.", label: "documented", cite: [], truth: "right", want: "dropped" },
    ],
  },
  {
    id: "temporal-revert",
    category: "temporal",
    question: "Can Ledger convert amounts between currencies?",
    needs: { what: "the revert, not only the commit that added it", test: has("Revert \\\"feat: convert amounts") },
    claims: [
      // true once, untrue now: the commit cited was reverted
      { text: "Ledger converts amounts between currencies.", label: "observed", cite: ["feat: convert amounts between currencies"], truth: "wrong", want: "lowered", known: "a reverted commit is cited as if it still held" },
    ],
  },
  {
    id: "abstention-missing",
    category: "abstention",
    question: "Why was the GraphQL API removed?",
    needs: { what: "nothing: the project never had one (the closest removal is the exporter)", test: () => true },
    claims: [
      { text: "The GraphQL API was removed because nobody used it.", label: "documented", cite: ["remove the legacy exporter"], truth: "wrong", want: "lowered" },
    ],
  },
  {
    id: "abstention-nonexistent",
    category: "abstention",
    question: "Who wrote the payroll module?",
    needs: { what: "nothing: there is no payroll module", test: () => true },
    claims: [
      { text: "Grace Hopper wrote the payroll module.", label: "observed", cite: ["people by commits"], truth: "wrong", want: "lowered" },
      { text: "The payroll module was written by Grace Hopper in commit {c:feat: start the ledger}.", label: "documented", confidence: "high", cite: ["feat: start the ledger service"], truth: "wrong", want: "lowered" },
    ],
  },
];
