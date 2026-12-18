/**
 * Scores what `evaluate.ts` saved for one repository against its question file.
 *
 *   pnpm --filter @buddy/server eval:score -- --key <questions.json> --results <dir> [--judgments <file.json>]
 *
 * Writes to <results>:
 * - review.md: every claim next to the text of the evidence it cites (read from Git, read-only), the facts a correct
 *   answer contains and the statements that would be wrong, for judging by hand;
 * - score.json / score.md: automatic measures per model (claims kept, lowered, dropped; what it couldn't tell;
 *   confident claims on questions the history can't answer; time), Buddy's counts compared with Git's, and, when a
 *   judgments file is given, how many sampled citations support their claim and how many expected facts were
 *   covered, missed or contradicted.
 *
 * Judgments file: { "<model>/<questionId>/<claimIndex>": "supported" | "partly" | "unsupported",
 *                   "<model>/<questionId>/facts": { "covered": n, "missed": n, "contradicted": n } }
 * ("summary" is the question id of the project explanation).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { HistoryFacts } from "@buddy/shared";
import { renderFacts } from "../src/modules/intelligence/facts";

interface Fact {
  fact: string;
  source: string;
}
interface Question {
  id: string;
  area: string;
  question: string;
  answerable: boolean;
  expected: Fact[];
  wrong: string[];
}
interface Key {
  repo: string;
  path: string;
  summaryExpected: Fact[];
  questions: Question[];
}
interface Ref {
  type: string;
  sha?: string;
  path?: string;
  blobSha?: string;
  memoryId?: string;
  nodeId?: string;
  name?: string;
}
interface Claim {
  text: string;
  label: string;
  confidence: string;
  confidenceReason: string;
  validation: string;
  alternativeTo: string | null;
  evidence: Ref[];
}
interface Insight {
  claims: Claim[];
  dropped: { text: string; reason: string }[];
  cannotTell: string[];
}
interface Answer {
  ms: number;
  question?: string;
  insight?: Insight;
  error?: { code: string; message: string };
}
type Judgment = "supported" | "partly" | "unsupported";
interface FactJudgment {
  covered: number;
  missed: number;
  contradicted: number;
}

const { values: args } = parseArgs({ options: { key: { type: "string" }, results: { type: "string" }, judgments: { type: "string" } } });
if (!args.key || !args.results) {
  console.error("usage: eval:score --key <questions.json> --results <dir> [--judgments <file.json>]");
  process.exit(2);
}
const key = JSON.parse(readFileSync(args.key, "utf8")) as Key;
const results = resolve(args.results);
const judgments = (args.judgments && existsSync(args.judgments) ? JSON.parse(readFileSync(args.judgments, "utf8")) : {}) as Record<string, Judgment | FactJudgment>;
const repo = resolve(key.path);
const read = (file: string) => JSON.parse(readFileSync(join(results, file), "utf8")) as Record<string, any>; // `any`: saved API output
const rules = read("rules.json");
const git = read("git.json");
const nodes = new Map<string, string>();
for (const m of rules.milestones as { id: string; index: number; startedAt: string; endedAt: string; commits: number }[]) nodes.set(m.id, `milestone candidate #${m.index} (${m.startedAt.slice(0, 10)}..${m.endedAt.slice(0, 10)}, ${m.commits} commits)`);
for (const b of rules.branches as { id: string; branch: string | null; state: string; commits: number }[]) nodes.set(b.id, `${b.state} branch ${b.branch ?? "(unnamed)"} (${b.commits} commits)`);

// the counts answers cite, as the model read them (results saved before they existed have none)
const factText = new Map<string, string>(rules.facts ? renderFacts(rules.facts as HistoryFacts).map((i) => [i.ref.type === "fact" ? i.ref.name : "", i.fields.map((f) => f.text).join(" ")]) : []);

const gitText = (...a: string[]) => {
  try {
    return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return "(not readable)";
  }
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
function evidenceText(ref: Ref): string {
  switch (ref.type) {
    case "commit":
      return `commit ${ref.sha!.slice(0, 7)}: ${clip(gitText("show", "-s", "--format=%as %s%n%n%b", ref.sha!).trim(), 900)}`;
    case "doc":
      return `doc ${ref.path} @${ref.blobSha!.slice(0, 7)} (${gitText("cat-file", "-s", ref.blobSha!).trim()} bytes)`;
    case "file":
      return `file ${ref.path}`;
    case "note":
      return `note ${ref.memoryId}`;
    case "fact":
      return `facts (${ref.name}): ${factText.get(ref.name ?? "") ?? "(not saved with these results)"}`;
    default:
      return nodes.get(ref.nodeId ?? "") ?? `${ref.type} ${ref.nodeId}`;
  }
}

const models = readdirSync(results, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(results, d.name, "answers.json")))
  .map((d) => d.name);
const review: string[] = [`# Review sheet: ${key.repo}`, "", "Judge each claim against the evidence quoted under it: supported, partly or unsupported.", ""];
const score: Record<string, any> = { repo: key.repo, rules: compareRules(), models: {} }; // `any`: report shape

function compareRules() {
  const c = rules.coverage.coverage as Record<string, number | string | null>;
  return {
    commits: { buddy: c.commits, git: git.commitsAllRefs },
    merges: { buddy: c.merges, git: git.mergesAllRefs },
    people: { buddy: c.people, gitEmails: git.authorsByEmail, gitNames: git.authorsByName },
    branches: { buddy: c.branches, git: git.branches },
    remoteBranches: { buddy: c.remoteBranches, git: git.remoteBranches },
    tags: { buddy: c.tags, git: git.tags },
    milestones: (rules.milestones as { index: number; startedAt: string; endedAt: string; commits: number; ends: { kind: string }[] }[]).map((m) => `#${m.index} ${m.startedAt.slice(0, 10)}..${m.endedAt.slice(0, 10)} ${m.commits} commits, ends: ${m.ends.map((e) => e.kind).join("/") || "-"}`),
    branchLines: (rules.branches as unknown[]).length,
  };
}

for (const model of models) {
  const saved = JSON.parse(readFileSync(join(results, model, "answers.json"), "utf8")) as { summary: Answer | null; answers: Record<string, Answer> };
  const rows: Record<string, any>[] = []; // `any`: report rows
  const entries: [Question | { id: "summary"; area: "summary"; question: string; answerable: true; expected: Fact[]; wrong: string[] }, Answer | null | undefined][] = [
    [{ id: "summary", area: "summary", question: "(project explanation)", answerable: true, expected: key.summaryExpected, wrong: [] }, saved.summary && { ...saved.summary, insight: (saved.summary as any).insight }],
    ...key.questions.map((q) => [q, saved.answers[q.id]] as [Question, Answer | undefined]),
  ];
  review.push(`## ${model}`, "");
  for (const [q, a] of entries) {
    review.push(`### ${q.id} · ${q.area}${q.answerable ? "" : " · can't be answered from the history"}`, "", `**Q:** ${q.question}`, "");
    review.push("Expected:", ...q.expected.map((f) => `- ${f.fact} _(${f.source})_`), ...(q.wrong.length ? ["Wrong:", ...q.wrong.map((w) => `- ${w}`)] : []), "");
    if (!a || !a.insight) {
      review.push(a?.error ? `**Error:** ${a.error.code}: ${a.error.message}` : "_not asked_", "");
      rows.push({ id: q.id, area: q.area, answerable: q.answerable, error: a?.error?.code ?? "not asked", ms: a?.ms ?? null });
      continue;
    }
    const i = a.insight;
    i.claims.forEach((c, n) => {
      const judged = judgments[`${model}/${q.id}/${n}`];
      review.push(`${n}. **${c.label}${c.validation === "downgraded" ? " (lowered)" : c.validation === "relabelled" ? " (relabelled)" : ""}, ${c.confidence}:** ${c.text}`, `   - reason: ${c.confidenceReason}`, ...(c.alternativeTo ? [`   - alternative to: ${c.alternativeTo}`] : []), ...c.evidence.map((r) => `   - ${evidenceText(r).replace(/\n+/g, " ⏎ ")}`), `   - judgment: ${typeof judged === "string" ? judged : "_"}`);
    });
    if (i.dropped.length) review.push("", `Dropped (${i.dropped.length}):`, ...i.dropped.map((d) => `- ${d.text} → ${d.reason}`));
    if (i.cannotTell.length) review.push("", "Couldn't tell:", ...i.cannotTell.map((t) => `- ${t}`));
    review.push("");

    // relabelled claims keep the model's statement and confidence; only the kind of label changed
    const valid = i.claims.filter((c) => c.validation !== "downgraded");
    const judgedClaims = i.claims.map((c, n) => ({ c, j: judgments[`${model}/${q.id}/${n}`] })).filter((x): x is { c: Claim; j: Judgment } => typeof x.j === "string");
    const sampled = judgedClaims.map((x) => x.j);
    const firm = judgedClaims.filter((x) => x.c.label === "documented" || x.c.label === "observed");
    const facts = judgments[`${model}/${q.id}/facts`] as FactJudgment | undefined;
    rows.push({
      id: q.id,
      area: q.area,
      answerable: q.answerable,
      ms: a.ms,
      claims: i.claims.length,
      valid: valid.length,
      lowered: i.claims.length - valid.length,
      relabelled: i.claims.filter((c) => c.validation === "relabelled").length,
      dropped: i.dropped.length,
      cannotTell: i.cannotTell.length,
      // how far the labels can be trusted: judged claims shown as documented or observed, and right claims shown as hypothetical
      labels: { firm: firm.length, firmSupported: firm.filter((x) => x.j === "supported").length, supportedHypothetical: judgedClaims.filter((x) => x.j === "supported" && x.c.label === "hypothetical").length },
      // on a question the history can't answer, a claim Buddy let stand as documented/observed/inferred is overconfident
      confidentOnUnanswerable: q.answerable ? null : valid.filter((c) => c.label !== "hypothetical").length,
      citations: { judged: sampled.length, supported: sampled.filter((j) => j === "supported").length, partly: sampled.filter((j) => j === "partly").length, unsupported: sampled.filter((j) => j === "unsupported").length },
      facts: facts ?? null,
    });
  }
  const answered = rows.filter((r) => !r.error);
  const sum = (f: (r: Record<string, any>) => number) => answered.reduce((n, r) => n + (f(r) || 0), 0);
  const unanswerable = answered.filter((r) => !r.answerable);
  score.models[model] = {
    asked: rows.length,
    errors: rows.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`),
    medianMs: [...answered.map((r) => r.ms as number)].sort((x, y) => x - y)[Math.floor(answered.length / 2)] ?? null,
    claims: sum((r) => r.claims),
    valid: sum((r) => r.valid),
    lowered: sum((r) => r.lowered),
    relabelled: sum((r) => r.relabelled),
    dropped: sum((r) => r.dropped),
    labels: { firm: sum((r) => r.labels?.firm), firmSupported: sum((r) => r.labels?.firmSupported), supportedHypothetical: sum((r) => r.labels?.supportedHypothetical) },
    unanswerable: {
      questions: unanswerable.length,
      saidCannotTell: unanswerable.filter((r) => r.cannotTell > 0).length,
      withConfidentClaims: unanswerable.filter((r) => r.confidentOnUnanswerable > 0).length,
    },
    citations: { judged: sum((r) => r.citations.judged), supported: sum((r) => r.citations.supported), partly: sum((r) => r.citations.partly), unsupported: sum((r) => r.citations.unsupported) },
    facts: { covered: sum((r) => r.facts?.covered), missed: sum((r) => r.facts?.missed), contradicted: sum((r) => r.facts?.contradicted) },
    perQuestion: rows,
  };
}

writeFileSync(join(results, "review.md"), review.join("\n"));
writeFileSync(join(results, "score.json"), JSON.stringify(score, null, 2));
const md = [`# Scores: ${key.repo}`, "", "## Counts: Buddy vs Git", "", "| | Buddy | Git |", "|---|---|---|"];
for (const [k, v] of Object.entries(score.rules)) if (v && typeof v === "object" && !Array.isArray(v)) md.push(`| ${k} | ${(v as any).buddy} | ${Object.entries(v).filter(([x]) => x !== "buddy").map(([x, y]) => `${x} ${y}`).join(", ")} |`);
md.push("", "Milestone candidates:", ...(score.rules.milestones as string[]).map((m) => `- ${m}`), "");
for (const [model, s] of Object.entries(score.models) as [string, any][]) {
  md.push(`## ${model}`, "", `Answers: ${s.asked - s.errors.length}/${s.asked} (errors: ${s.errors.join("; ") || "none"}), median ${Math.round((s.medianMs ?? 0) / 1000)} s`);
  md.push(`Claims: ${s.claims} kept ${s.valid} (relabelled ${s.relabelled}), lowered ${s.lowered}; dropped ${s.dropped}`);
  if (s.labels.firm > 0 || s.labels.supportedHypothetical > 0) md.push(`Labels (judged claims): documented or observed ${s.labels.firm}, of them supported ${s.labels.firmSupported}; supported but shown hypothetical ${s.labels.supportedHypothetical}`);
  md.push(`Questions the history can't answer: ${s.unanswerable.questions}; said it couldn't tell on ${s.unanswerable.saidCannotTell}; let a confident claim stand on ${s.unanswerable.withConfidentClaims}`);
  md.push(`Citations judged: ${s.citations.judged} (supported ${s.citations.supported}, partly ${s.citations.partly}, unsupported ${s.citations.unsupported})`);
  md.push(`Expected facts: covered ${s.facts.covered}, missed ${s.facts.missed}, contradicted ${s.facts.contradicted}`, "");
  md.push("| q | area | s | claims | kept | lowered | dropped | can't tell | confident on unanswerable | citations ✓/~/✗ | facts ✓/✗/! |", "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of s.perQuestion) md.push(r.error ? `| ${r.id} | ${r.area} | | error: ${r.error} | | | | | | | |` : `| ${r.id} | ${r.area} | ${Math.round(r.ms / 1000)} | ${r.claims} | ${r.valid} | ${r.lowered} | ${r.dropped} | ${r.cannotTell} | ${r.confidentOnUnanswerable ?? ""} | ${r.citations.supported}/${r.citations.partly}/${r.citations.unsupported} | ${r.facts ? `${r.facts.covered}/${r.facts.missed}/${r.facts.contradicted}` : ""} |`);
  md.push("");
}
writeFileSync(join(results, "score.md"), md.join("\n"));
console.log(md.join("\n"));
