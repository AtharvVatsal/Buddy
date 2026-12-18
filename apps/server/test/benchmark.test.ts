/**
 * The answer-quality benchmark: Buddy's own part of answering, measured on a project whose whole history is known
 * (benchmark-repo.ts) with a scripted model (benchmark-cases.ts). No real model, no network, no private data: it runs
 * in CI. Each case checks two things Buddy controls — whether the evidence it supplies holds the answer (retrieval) and
 * what its checks do with right and wrong claims — plus the import graph, change impact and stale answers directly.
 *
 * A case marked `known` describes something Buddy doesn't do yet; the test checks it still doesn't, so a change that
 * fixes it (or a regression elsewhere) fails a test and the marker is updated on purpose. `pnpm --filter
 * @buddy/server bench` runs this file alone; with BUDDY_BENCH_REPORT=<file> it also writes the results as JSON.
 */
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AskResultSchema, ChangeAnalysisSchema, ConversationSchema, FileDetailSchema, type Claim } from "@buddy/shared";
import { createTestApp, git, waitForAnalysisDone, writeFiles, type TestApp } from "./helpers";
import { recollect, startFakeModel, type FakeModel } from "./model-fixture";
import { ledgerProject } from "./benchmark-repo";
import { ASK_CASES, CATEGORIES, type BenchCase, type Category, type Outcome } from "./benchmark-cases";

let t: TestApp;
let fake: FakeModel;
let project: Awaited<ReturnType<typeof ledgerProject>>;

beforeAll(async () => {
  fake = await startFakeModel();
  t = await createTestApp();
  project = await ledgerProject(t, fake);
  await waitForAnalysisDone(t, project.id);
}, 60_000);
afterAll(async () => {
  if (process.env.BUDDY_BENCH_REPORT) writeFileSync(process.env.BUDDY_BENCH_REPORT, `${JSON.stringify(report(), null, 2)}\n`);
  await t.close();
  await fake.close();
});

interface ClaimResult {
  case: string;
  category: Category;
  text: string;
  truth: "right" | "wrong";
  want: Outcome;
  got: Outcome;
  known: string | null;
  label: Claim["label"] | null;
  why: string;
}
interface CaseResult {
  case: string;
  category: Category;
  retrieval: { what: string; found: boolean; known: string | null };
  claims: ClaimResult[];
}
const results: CaseResult[] = [];
const extra: { check: string; category: Category; passed: boolean; detail: string }[] = [];

/** `{c:fragment}` → the short hash of the commit whose message contains it. */
const fill = (text: string) => text.replace(/\{c:([^}]+)\}/g, (_, fragment: string) => project.sha(fragment).slice(0, 7));

const outcomeOf = (c: Claim | undefined): Outcome => (!c ? "dropped" : c.label === "documented" || c.label === "observed" ? "kept" : "lowered");

async function run(bench: BenchCase): Promise<CaseResult> {
  let supplied: string[] = [];
  fake.answer = (items) => {
    const entries = [...items.entries()].map(([id, v]) => [id, JSON.stringify(v)] as const);
    supplied = entries.map(([, json]) => json);
    const pick = (needle: string) => (needle === "E999" ? needle : (entries.find(([, json]) => json.includes(needle))?.[0] ?? `missing:${needle}`));
    return {
      claims: bench.claims.map((c) => ({
        text: fill(c.text),
        label: c.label,
        confidence: c.confidence ?? "medium",
        confidenceReason: "",
        evidence: c.cite.map(pick),
        alternativeTo: null,
      })),
      cannotTell: [],
    };
  };
  const res = await t.call({ method: "POST", url: `/api/projects/${project.id}/intelligence/ask`, payload: { question: bench.question } });
  expect(res.statusCode, res.body).toBe(200);
  const answer = AskResultSchema.parse(res.json()).turn.answer;
  return {
    case: bench.id,
    category: bench.category,
    retrieval: { what: bench.needs.what, found: bench.needs.test(supplied), known: bench.needs.known ?? null },
    claims: bench.claims.map((c) => {
      const text = fill(c.text);
      const kept = answer.claims.find((k) => k.text === text);
      const dropped = answer.dropped.find((d) => d.text === text);
      return {
        case: bench.id,
        category: bench.category,
        text,
        truth: c.truth,
        want: c.want,
        got: outcomeOf(kept),
        known: c.known ?? null,
        label: kept?.label ?? null,
        why: kept ? kept.confidenceReason : (dropped?.reason ?? "not in the answer"),
      };
    }),
  };
}

/** A known gap must still be a gap: when it's fixed, the marker comes off on purpose. */
function expectWant(got: unknown, want: unknown, known: string | null, what: string) {
  if (known) expect(got, `${what}: marked known ("${known}") but now does what's wanted — remove the marker`).not.toEqual(want);
  else expect(got, what).toEqual(want);
}

describe("answers: retrieval and claim checks", () => {
  it.each(ASK_CASES.map((c) => [c.id, c] as const))("%s", async (_, bench) => {
    const r = await run(bench);
    results.push(r);
    expectWant(r.retrieval.found, true, r.retrieval.known, `retrieval: ${r.retrieval.what}`);
    for (const c of r.claims) expectWant(c.got, c.want, c.known, `"${c.text}" (${c.truth}) — ${c.why}`);
  });
});

describe("the code Buddy reads directly", () => {
  it("knows every file that imports the store (architecture)", async () => {
    const res = await t.call(`/api/projects/${project.id}/codebase/file?path=${encodeURIComponent("src/store.ts")}`);
    const usedBy = FileDetailSchema.parse(res.json())
      .usedBy.filter((u) => u.origin === "detected")
      .map((u) => u.path)
      .sort();
    const want = ["src/import/csv.ts", "src/report.ts", "src/server.ts"];
    extra.push({ check: "importers of src/store.ts", category: "architecture", passed: JSON.stringify(usedBy) === JSON.stringify(want), detail: usedBy.join(", ") });
    expect(usedBy).toEqual(want);
  });

  it("follows the rename: format.ts is imported by the server, utils.ts is gone (history)", async () => {
    const format = FileDetailSchema.parse((await t.call(`/api/projects/${project.id}/codebase/file?path=${encodeURIComponent("src/format.ts")}`)).json());
    const gone = await t.call(`/api/projects/${project.id}/codebase/file?path=${encodeURIComponent("src/utils.ts")}`);
    const passed = format.usedBy.some((u) => u.path === "src/server.ts" && u.origin === "detected") && gone.statusCode === 404;
    extra.push({ check: "rename followed in the import graph", category: "history", passed, detail: `utils.ts → ${gone.statusCode}` });
    expect(passed).toBe(true);
  });

  it("lists what an uncommitted change to the store reaches (impact)", async () => {
    writeFiles(project.dir, { "src/store.ts": "export const openStore = () => ({ total: () => 1 });\n" });
    try {
      const c = ChangeAnalysisSchema.parse((await t.call(`/api/projects/${project.id}/changes`)).json());
      const direct = c.affected
        .filter((a) => a.distance === 1)
        .map((a) => a.path)
        .sort();
      const want = ["src/import/csv.ts", "src/report.ts", "src/server.ts"];
      extra.push({ check: "files a change to src/store.ts reaches", category: "impact", passed: JSON.stringify(direct) === JSON.stringify(want), detail: direct.join(", ") });
      expect(c.changed.map((f) => f.path)).toEqual(["src/store.ts"]);
      expect(direct).toEqual(want);
    } finally {
      git(project.dir, "checkout", "--", "src/store.ts");
    }
  });
});

describe("answers over time", () => {
  it("marks an answer stale when the doc it cites changes (temporal)", async () => {
    const bench = ASK_CASES.find((c) => c.id === "decision-adr")!;
    fake.answer = (items) => {
      const adr = [...items.entries()].find(([, v]) => JSON.stringify(v).includes("We chose SQLite"))![0];
      return { claims: [{ text: "SQLite was chosen over Postgres.", label: "documented", confidence: "medium", confidenceReason: "", evidence: [adr], alternativeTo: null }], cannotTell: [] };
    };
    const asked = AskResultSchema.parse((await t.call({ method: "POST", url: `/api/projects/${project.id}/intelligence/ask`, payload: { question: bench.question } })).json());
    expect(asked.turn.answer.stale).toBeNull();

    writeFiles(project.dir, { "docs/adr/0001-storage.md": "# 1. Storage\n\nStatus: superseded\n\nWe moved to Postgres when Ledger became a web service.\n" });
    git(project.dir, "commit", "-q", "-am", "docs: storage moved to Postgres");
    await recollect(t, project.id);
    const later = ConversationSchema.parse((await t.call(`/api/projects/${project.id}/intelligence/conversations/${asked.conversationId}`)).json());
    const stale = later.turns[0]!.answer!.stale;
    extra.push({ check: "answer marked stale when its doc changed", category: "temporal", passed: !!stale, detail: stale ?? "not stale" });
    expect(stale).toMatch(/0001-storage\.md/);
  });
});

/** Totals per category, for the report and the summary below. */
function report() {
  const claims = results.flatMap((r) => r.claims);
  const per = (cat: Category | null) => {
    const cs = claims.filter((c) => !cat || c.category === cat);
    const rs = results.filter((r) => !cat || r.category === cat);
    const xs = extra.filter((x) => !cat || x.category === cat);
    return {
      questions: rs.length,
      retrievalFound: rs.filter((r) => r.retrieval.found).length,
      claims: cs.length,
      asWanted: cs.filter((c) => c.got === c.want).length,
      wrongKeptFirm: cs.filter((c) => c.truth === "wrong" && c.got === "kept").length,
      rightDropped: cs.filter((c) => c.truth === "right" && c.got === "dropped" && c.want !== "dropped").length,
      directChecksPassed: `${xs.filter((x) => x.passed).length}/${xs.length}`,
    };
  };
  return {
    total: per(null),
    byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, per(c)])),
    knownGaps: [...results.filter((r) => r.retrieval.known).map((r) => `${r.case}: retrieval — ${r.retrieval.known}`), ...claims.filter((c) => c.known).map((c) => `${c.case}: "${c.text}" — ${c.known}`)],
    cases: results,
    directChecks: extra,
  };
}

describe("summary", () => {
  it("covers every category", () => {
    const covered = new Set([...results.map((r) => r.category), ...extra.map((x) => x.category)]);
    expect([...CATEGORIES].filter((c) => !covered.has(c))).toEqual([]);
  });
});
