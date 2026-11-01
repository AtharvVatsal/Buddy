import { describe, expect, it } from "vitest";
import { assessRisk, isGeneratedPath, sensitiveAreaOf, structuralKindOf, wordsOf, type RiskInput } from "../src/modules/codeintel/risk";

const quiet = (over: Partial<RiskInput> = {}): RiskInput => ({
  changed: [{ path: "src/util.ts", status: "modified", added: 3, removed: 1, isTest: false, analyzed: true, supported: true }],
  dependents: { count: 0, direct: 0, examples: [] },
  sourceFilesWithoutTests: [],
  sourceFilesWithTests: 1,
  testsChanged: false,
  testRun: { observed: true, lastResult: "passed" },
  sessionsRecorded: true,
  history: { failedToolCalls: 0, sessions: 0, files: [] },
  linkedLessons: [],
  analysisStale: false,
  analysisMissing: false,
  ...over,
});

const points = (input: RiskInput) => Object.fromEntries(assessRisk(input).factors.map((f) => [f.id, f.points]));

describe("sensitiveAreaOf", () => {
  it("recognises whole words in folder and file names, in any casing style", () => {
    expect(sensitiveAreaOf("backend/middleware/auth.ts")).toBe("authentication");
    expect(sensitiveAreaOf("src/authService.ts")).toBe("authentication");
    expect(sensitiveAreaOf("src/user_session.py")).toBe("sessions");
    expect(sensitiveAreaOf("src/payments/charge.ts")).toBe("payments");
    expect(sensitiveAreaOf("lib/jwt-utils.js")).toBe("tokens");
    expect(sensitiveAreaOf("src/Security/Rules.cs")).toBe("security");
  });

  it("does not fire on words that merely contain one", () => {
    for (const p of ["src/author.ts", "src/authority/list.ts", "src/tokenizer.ts", "src/sessionless.ts", "src/payload.ts", "src/permissive.ts"]) expect(sensitiveAreaOf(p), p).toBeNull();
  });
});

describe("structuralKindOf", () => {
  it("classifies database, API, dependency and deployment files", () => {
    expect(structuralKindOf("db/migrations/001_init.sql")).toBe("database");
    expect(structuralKindOf("prisma/schema.prisma")).toBe("database");
    expect(structuralKindOf("packages/database/src/schema.ts")).toBe("database");
    expect(structuralKindOf("api/openapi.yaml")).toBe("api");
    expect(structuralKindOf("src/routes/users.ts")).toBe("api");
    expect(structuralKindOf("package.json")).toBe("dependencies");
    expect(structuralKindOf("apps/web/pnpm-lock.yaml")).toBe("dependencies");
    expect(structuralKindOf("requirements.txt")).toBe("dependencies");
    expect(structuralKindOf("Dockerfile")).toBe("build/deploy");
    expect(structuralKindOf(".github/workflows/ci.yml")).toBe("build/deploy");
    expect(structuralKindOf("src/util.ts")).toBeNull();
    expect(structuralKindOf("src/schemas.ts")).toBeNull();
  });
});

describe("wordsOf", () => {
  it("splits names into lower-case words", () => {
    expect(wordsOf("authService.ts")).toEqual(["auth", "service"]);
    expect(wordsOf("user_session-v2.py")).toEqual(["user", "session", "v2"]);
  });
});

describe("assessRisk: each rule, one at a time", () => {
  it("scores a small, tested, nothing-depends-on-it change as low, with no triggered factors", () => {
    const r = assessRisk(quiet());
    expect(r).toMatchObject({ score: 0, level: "low" });
    expect(r.factors.every((f) => f.points === 0 && f.evidence.length === 0)).toBe(true);
    expect(r.note).toMatch(/not a probability/);
  });

  it("sensitive code: 12 for one file, 20 for two or more", () => {
    const file = (path: string) => ({ path, status: "modified", added: 2, removed: 0, isTest: false, analyzed: true, supported: true });
    expect(points(quiet({ changed: [file("src/auth.ts")] })).sensitive).toBe(12);
    expect(points(quiet({ changed: [file("src/auth.ts"), file("src/payments.ts"), file("src/x.ts")] })).sensitive).toBe(20);
    expect(assessRisk(quiet({ changed: [file("src/auth.ts")] })).factors.find((f) => f.id === "sensitive")!.evidence).toEqual(["src/auth.ts (authentication)"]);
  });

  it("a test file in a sensitive folder is not itself sensitive code", () => {
    const t = { path: "src/auth/auth.test.ts", status: "modified", added: 2, removed: 0, isTest: true, analyzed: true, supported: true };
    expect(points(quiet({ changed: [t], testsChanged: true })).sensitive).toBe(0);
  });

  it("database, API, dependency and deployment changes add up to at most 15", () => {
    const f = (path: string) => ({ path, status: "modified", added: 1, removed: 0, isTest: false, analyzed: true, supported: false });
    expect(points(quiet({ changed: [f("db/migrations/1.sql")] })).structural).toBe(12);
    expect(points(quiet({ changed: [f("package.json")] })).structural).toBe(6);
    expect(points(quiet({ changed: [f("db/migrations/1.sql"), f("src/routes/a.ts"), f("package.json")] })).structural).toBe(15);
  });

  it("dependents: tiers by how many files depend on the change, with examples", () => {
    const at = (count: number) => points(quiet({ dependents: { count, direct: Math.min(count, 2), examples: ["a.ts", "b.ts"] } })).dependents;
    expect([0, 1, 2, 3, 9, 10, 24, 25, 200].map(at)).toEqual([0, 5, 5, 10, 10, 18, 18, 25, 25]);
    const f = assessRisk(quiet({ dependents: { count: 6, direct: 2, examples: ["a.ts", "b.ts"] } })).factors.find((x) => x.id === "dependents")!;
    expect(f.evidence).toEqual(["6 files depend on the changed files (2 directly)", "a.ts", "b.ts"]);
  });

  it("size: by lines changed, or by number of files", () => {
    const withLines = (added: number, removed = 0) => points(quiet({ changed: [{ path: "src/a.ts", status: "modified", added, removed, isTest: false, analyzed: true, supported: true }] })).size;
    expect([5, 20, 99, 100, 299, 300, 999, 1000, 5000].map((n) => withLines(n))).toEqual([0, 5, 5, 10, 10, 15, 15, 20, 20]);
    expect(withLines(60, 60)).toBe(10); // added + removed
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `src/f${i}.ts`, status: "modified", added: 1, removed: 0, isTest: false, analyzed: true, supported: true }));
    expect(points(quiet({ changed: many(10) })).size).toBe(5);
    expect(points(quiet({ changed: many(25) })).size).toBe(10);
  });

  it("size: lockfiles and generated files do not make a change large, and the evidence says so", () => {
    const file = (path: string, added: number) => ({ path, status: "modified", added, removed: 0, isTest: false, analyzed: true, supported: path.endsWith(".ts") });
    const input = quiet({ changed: [file("src/a.ts", 40), file("pnpm-lock.yaml", 2400), file("packages/database/migrations/meta/0004_snapshot.json", 800)] });
    const size = assessRisk(input).factors.find((f) => f.id === "size")!;
    expect(size.points).toBe(5); // 40 lines, not 3,240
    expect(size.evidence).toEqual(["40 lines added or removed", "3200 lines in lockfiles and generated files not counted", "3 files changed"]);
    for (const p of ["package-lock.json", "app/yarn.lock", "poetry.lock", "Cargo.lock", "go.sum", "db/migrations/meta/0001_snapshot.json", "dist/app.min.js"]) expect(isGeneratedPath(p), p).toBe(true);
    for (const p of ["src/lock.ts", "src/snapshot.json", "migrations/0001_init.sql", "docs/lockfile.md", "src/app.js"]) expect(isGeneratedPath(p), p).toBe(false);
  });

  it("no related test: proportional to how many changed source files have none", () => {
    expect(points(quiet({ sourceFilesWithoutTests: ["a.ts"], sourceFilesWithTests: 0 })).no_tests).toBe(15);
    expect(points(quiet({ sourceFilesWithoutTests: ["a.ts"], sourceFilesWithTests: 2 })).no_tests).toBe(5);
    expect(points(quiet({ sourceFilesWithoutTests: [], sourceFilesWithTests: 3 })).no_tests).toBe(0);
    expect(points(quiet({ sourceFilesWithoutTests: [], sourceFilesWithTests: 0 })).no_tests).toBe(0); // nothing to test
  });

  it("tests not seen running: only when tests exist or changed, and none was recorded after the change", () => {
    expect(points(quiet({ testRun: { observed: false, lastResult: null } })).tests_not_run).toBe(10);
    expect(points(quiet({ testRun: { observed: true, lastResult: "passed" } })).tests_not_run).toBe(0);
    expect(points(quiet({ testRun: { observed: false, lastResult: null }, sourceFilesWithTests: 0, sourceFilesWithoutTests: ["a.ts"] })).tests_not_run).toBe(0);
    expect(points(quiet({ testRun: { observed: false, lastResult: null }, sourceFilesWithTests: 0, testsChanged: true })).tests_not_run).toBe(10);
  });

  it("tests not seen running: with no session ever recorded it is unknown, not a risk, and says so", () => {
    const none = quiet({ testRun: { observed: false, lastResult: null }, sessionsRecorded: false });
    expect(points(none).tests_not_run).toBe(0);
    expect(assessRisk(none).uncertainty).toContain("No agent session has been recorded for this project, so Buddy cannot tell whether the tests were run.");
    expect(assessRisk(quiet({ testRun: { observed: false, lastResult: null } })).uncertainty.join(" ")).not.toContain("No agent session");
    // nothing to say about tests at all: no uncertainty line either
    expect(assessRisk(quiet({ sessionsRecorded: false, sourceFilesWithTests: 0 })).uncertainty.join(" ")).not.toContain("No agent session");
  });

  it("a failing test run adds 15; a run whose result isn't reported adds nothing but is flagged as uncertain", () => {
    expect(points(quiet({ testRun: { observed: true, lastResult: "failed" } })).tests_failing).toBe(15);
    const unknown = assessRisk(quiet({ testRun: { observed: true, lastResult: "not_reported" } }));
    expect(unknown.factors.find((f) => f.id === "tests_failing")!.points).toBe(0);
    expect(unknown.uncertainty.join(" ")).toMatch(/does not report whether it passed/);
  });

  it("history: earlier failed tool calls and notes about the files", () => {
    expect(points(quiet({ history: { failedToolCalls: 1, sessions: 1, files: ["src/a.ts"] } })).history).toBe(5);
    expect(points(quiet({ history: { failedToolCalls: 3, sessions: 2, files: ["src/a.ts"] } })).history).toBe(10);
    expect(points(quiet({ linkedLessons: [{ title: "Token refresh races", path: "src/a.ts" }] })).history).toBe(5);
    const both = assessRisk(quiet({ history: { failedToolCalls: 4, sessions: 2, files: ["src/a.ts"] }, linkedLessons: [{ title: "Token refresh races", path: "src/a.ts" }] }));
    expect(both.factors.find((f) => f.id === "history")).toMatchObject({ points: 15 });
    expect(both.factors.find((f) => f.id === "history")!.evidence).toEqual(["4 failed tool calls recorded on these files in 2 earlier sessions: src/a.ts", "Note about src/a.ts: Token refresh races"]);
  });
});

describe("assessRisk: the whole", () => {
  const loud = quiet({
    changed: [
      { path: "src/auth/session.ts", status: "modified", added: 800, removed: 400, isTest: false, analyzed: true, supported: true },
      { path: "src/payments/token.ts", status: "modified", added: 5, removed: 0, isTest: false, analyzed: true, supported: true },
      { path: "db/migrations/002.sql", status: "added", added: 20, removed: 0, isTest: false, analyzed: true, supported: false },
    ],
    dependents: { count: 30, direct: 8, examples: ["a.ts"] },
    sourceFilesWithoutTests: ["src/auth/session.ts"],
    sourceFilesWithTests: 0,
    testRun: { observed: true, lastResult: "failed" },
    history: { failedToolCalls: 5, sessions: 3, files: ["src/auth/session.ts"] },
  });

  it("caps the total at 100 and calls it high; every point is explained by evidence", () => {
    const r = assessRisk(loud);
    expect(r.score).toBe(100);
    expect(r.level).toBe("high");
    expect(r.factors.reduce((sum, f) => sum + f.points, 0)).toBeGreaterThan(100); // the cap is real
    for (const f of r.factors) expect(f.points > 0 ? f.evidence.length > 0 : f.evidence.length === 0, f.id).toBe(true);
  });

  it("lists the factors that fired first", () => {
    const ids = assessRisk(loud).factors.map((f) => f.id);
    const firstQuiet = assessRisk(loud).factors.findIndex((f) => f.points === 0);
    expect(firstQuiet === -1 || assessRisk(loud).factors.slice(firstQuiet).every((f) => f.points === 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("moves through low, moderate and high at 25 and 55", () => {
    const withScore = (dependents: number, failing: boolean) => assessRisk(quiet({ dependents: { count: dependents, direct: 1, examples: [] }, testRun: { observed: true, lastResult: failing ? "failed" : "passed" } }));
    expect(withScore(2, false)).toMatchObject({ score: 5, level: "low" });
    expect(withScore(30, false)).toMatchObject({ score: 25, level: "moderate" });
    expect(withScore(30, true)).toMatchObject({ score: 40, level: "moderate" });
    expect(assessRisk(loud).level).toBe("high");
  });

  it("is honest about what it could not see", () => {
    expect(assessRisk(quiet({ analysisMissing: true })).uncertainty[0]).toMatch(/not been analysed yet/);
    expect(assessRisk(quiet({ analysisStale: true })).uncertainty[0]).toMatch(/older than some of these changes/);
    const unread = assessRisk(quiet({ changed: [{ path: "src/x.ts", status: "modified", added: 1, removed: 0, isTest: false, analyzed: false, supported: true }] }));
    expect(unread.uncertainty.join(" ")).toMatch(/1 changed code file could not be analysed \(src\/x\.ts\)/);
    const other = assessRisk(quiet({ changed: [{ path: "tool.rb", status: "modified", added: 1, removed: 0, isTest: false, analyzed: false, supported: false }] }));
    expect(other.uncertainty.join(" ")).toMatch(/languages Buddy does not read yet/);
    expect(assessRisk(quiet()).uncertainty.at(-1)).toMatch(/dynamic names, generated code/);
  });
});
