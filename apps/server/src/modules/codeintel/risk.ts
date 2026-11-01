import type { RiskAssessment, RiskFactor } from "@buddy/shared";

/**
 * The change-attention indicator: transparent rules, each with a weight and the evidence behind it.
 *
 * This is NOT a probability that a change will break something and is never shown as one. It is a way to
 * decide where to look first. Every point comes from a named factor with the files or numbers that caused it;
 * the factors' maximums add up to more than 100 on purpose (the total is capped), so that one very loud factor
 * cannot be hidden by the others being quiet.
 */
export interface RiskInput {
  changed: { path: string; status: string; added: number | null; removed: number | null; isTest: boolean; analyzed: boolean; supported: boolean }[];
  /** Files that depend on the changed ones (detected imports, up to three steps away), excluding the changed files. */
  dependents: { count: number; direct: number; examples: string[] };
  /** Changed non-test source files with / without a related test (detected or inferred). */
  sourceFilesWithoutTests: string[];
  sourceFilesWithTests: number;
  /** The change itself includes test files. */
  testsChanged: boolean;
  /** Test commands seen in recorded sessions after the newest change. */
  testRun: { observed: boolean; lastResult: "passed" | "failed" | "not_reported" | null };
  /** Buddy has recorded at least one agent session for this project; without any, "no test run seen" says nothing. */
  sessionsRecorded: boolean;
  history: { failedToolCalls: number; sessions: number; files: string[] };
  /** Lessons / known issues Buddy holds about the changed files. */
  linkedLessons: { title: string; path: string }[];
  /** The code analysis is missing or older than the newest change. */
  analysisStale: boolean;
  analysisMissing: boolean;
}

const SENSITIVE_WORDS: Record<string, string> = {
  auth: "authentication",
  authn: "authentication",
  authz: "authorization",
  login: "authentication",
  logout: "authentication",
  session: "sessions",
  sessions: "sessions",
  token: "tokens",
  tokens: "tokens",
  jwt: "tokens",
  oauth: "authentication",
  password: "credentials",
  passwords: "credentials",
  credential: "credentials",
  credentials: "credentials",
  secret: "secrets",
  secrets: "secrets",
  crypto: "cryptography",
  encrypt: "cryptography",
  encryption: "cryptography",
  security: "security",
  permission: "permissions",
  permissions: "permissions",
  acl: "permissions",
  rbac: "permissions",
  payment: "payments",
  payments: "payments",
  billing: "payments",
  checkout: "payments",
  invoice: "payments",
  stripe: "payments",
};

/** Splits `authService`, `auth_service`, `auth-service.ts` into lower-case words. */
export function wordsOf(segment: string): string[] {
  return segment
    .replace(/\.[^.]+$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** What area of risk a path touches, by whole words in its folder and file names ("author" is not "auth"). */
export function sensitiveAreaOf(path: string): string | null {
  for (const segment of path.split("/")) {
    for (const word of wordsOf(segment)) if (SENSITIVE_WORDS[word]) return SENSITIVE_WORDS[word]!;
  }
  return null;
}

type Kind = "database" | "api" | "dependencies" | "build/deploy";
const KIND_POINTS: Record<Kind, number> = { database: 12, api: 8, dependencies: 6, "build/deploy": 6 };

/** Database, API, dependency or deployment files — the kind of change that reaches beyond the file it is in. */
export function structuralKindOf(path: string): Kind | null {
  const lower = path.toLowerCase();
  const name = lower.split("/").pop()!;
  if (/(^|\/)(migrations?|alembic|prisma|drizzle)(\/|$)/.test(lower) || /\.sql$/.test(name) || /(^|[._-])schema\.(prisma|sql|graphql|py|ts)$/.test(name)) return "database";
  if (/(openapi|swagger)/.test(name) || /\.(graphql|gql|proto)$/.test(name) || /(^|\/)(routes?|controllers?|endpoints?|api)(\/|$)/.test(lower)) return "api";
  if (/^(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|cargo\.toml|cargo\.lock|go\.mod|go\.sum|gemfile|gemfile\.lock)$/.test(name)) return "dependencies";
  if (/^(dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml)$/.test(name) || /(^|\/)\.github\/workflows\//.test(lower) || /(^|\/)(\.gitlab-ci\.yml|jenkinsfile)$/.test(lower)) return "build/deploy";
  return null;
}

/**
 * Files a tool writes, not a person: their line counts say nothing about how large the change is (a drizzle snapshot
 * or a lockfile can outweigh the real change ten to one, measured on Buddy's own history).
 */
export function isGeneratedPath(path: string): boolean {
  const lower = path.toLowerCase();
  const name = lower.split("/").pop()!;
  return (
    /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|uv\.lock|cargo\.lock|gemfile\.lock|composer\.lock|go\.sum|bun\.lockb)$/.test(name) ||
    /(^|\/)migrations?\/meta\/[^/]*snapshot\.json$/.test(lower) ||
    /\.min\.(js|css)$/.test(name)
  );
}

const list = (items: string[], max = 5) => (items.length <= max ? items : [...items.slice(0, max), `and ${items.length - max} more`]);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function assessRisk(input: RiskInput): RiskAssessment {
  const factors: RiskFactor[] = [];
  const factor = (id: string, label: string, max: number, points: number, evidence: string[]) =>
    factors.push({ id, label, max, points: Math.max(0, Math.min(max, Math.round(points))), evidence: points > 0 ? evidence : [] });

  const live = input.changed.filter((c) => c.status !== "deleted");
  const source = input.changed.filter((c) => !c.isTest);

  // 1. sensitive areas
  const sensitive = source.map((c) => ({ path: c.path, area: sensitiveAreaOf(c.path) })).filter((s): s is { path: string; area: string } => s.area !== null);
  factor("sensitive", "Touches sensitive code", 20, sensitive.length === 0 ? 0 : sensitive.length === 1 ? 12 : 20, sensitive.map((s) => `${s.path} (${s.area})`).slice(0, 5));

  // 2. database / API / dependencies / deployment
  const kinds = new Map<Kind, string[]>();
  for (const c of source) {
    const k = structuralKindOf(c.path);
    if (k) kinds.set(k, [...(kinds.get(k) ?? []), c.path]);
  }
  factor(
    "structural",
    "Changes the database, API, dependencies or deployment",
    15,
    [...kinds.keys()].reduce((sum, k) => sum + KIND_POINTS[k], 0),
    [...kinds].map(([k, paths]) => `${k}: ${list(paths, 3).join(", ")}`),
  );

  // 3. blast radius
  const n = input.dependents.count;
  factor(
    "dependents",
    "Other files depend on what changed",
    25,
    n === 0 ? 0 : n <= 2 ? 5 : n <= 9 ? 10 : n <= 24 ? 18 : 25,
    [`${plural(n, "file")} depend on the changed files${input.dependents.direct < n ? ` (${input.dependents.direct} directly)` : ""}`, ...list(input.dependents.examples, 4)],
  );

  // 4. size of the change
  const countLines = (files: typeof input.changed) => files.reduce((sum, c) => sum + (c.added ?? 0) + (c.removed ?? 0), 0);
  const lines = countLines(input.changed.filter((c) => !isGeneratedPath(c.path)));
  const generatedLines = countLines(input.changed.filter((c) => isGeneratedPath(c.path)));
  const bySize = lines < 20 ? 0 : lines < 100 ? 5 : lines < 300 ? 10 : lines < 1000 ? 15 : 20;
  const byCount = live.length >= 25 ? 10 : live.length >= 10 ? 5 : 0;
  factor("size", "Large change", 20, Math.max(bySize, byCount), [
    `${plural(lines, "line")} added or removed`,
    ...(generatedLines > 0 ? [`${plural(generatedLines, "line")} in lockfiles and generated files not counted`] : []),
    `${plural(input.changed.length, "file")} changed`,
  ]);

  // 5. no test for the changed code
  const sourceTotal = input.sourceFilesWithoutTests.length + input.sourceFilesWithTests;
  factor("no_tests", "Changed code with no related test", 15, sourceTotal === 0 ? 0 : (15 * input.sourceFilesWithoutTests.length) / sourceTotal, [
    `${plural(input.sourceFilesWithoutTests.length, "changed file")} without a test Buddy can find`,
    ...list(input.sourceFilesWithoutTests, 4),
  ]);

  // 6. tests that exist but were not seen running
  const hasTests = input.sourceFilesWithTests > 0 || input.testsChanged;
  factor("tests_not_run", "Related tests not seen running since the change", 10, hasTests && input.sessionsRecorded && !input.testRun.observed ? 10 : 0, [
    "No command that looked like a test run was recorded after the latest change",
  ]);

  // 7. a test run that failed
  factor("tests_failing", "The latest test run after the change failed", 15, input.testRun.lastResult === "failed" ? 15 : 0, ["The most recent command that looked like a test run, after the latest change, reported a failure"]);

  // 8. history
  const failPoints = input.history.failedToolCalls >= 3 ? 10 : input.history.failedToolCalls >= 1 ? 5 : 0;
  const lessonPoints = input.linkedLessons.length > 0 ? 5 : 0;
  factor("history", "Earlier problems in the same files", 15, failPoints + lessonPoints, [
    ...(input.history.failedToolCalls > 0 ? [`${plural(input.history.failedToolCalls, "failed tool call")} recorded on these files in ${plural(input.history.sessions, "earlier session")}: ${list(input.history.files, 3).join(", ")}`] : []),
    ...input.linkedLessons.slice(0, 3).map((l) => `Note about ${l.path}: ${l.title}`),
  ]);

  const score = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
  const level = score < 25 ? "low" : score < 55 ? "moderate" : "high";

  const uncertainty: string[] = [];
  const unanalyzed = input.changed.filter((c) => c.status !== "deleted" && c.supported && !c.analyzed).map((c) => c.path);
  const unsupported = input.changed.filter((c) => !c.supported && !c.isTest && structuralKindOf(c.path) === null).length;
  if (input.analysisMissing) uncertainty.push("The code has not been analysed yet, so dependents and related tests are unknown.");
  else if (input.analysisStale) uncertainty.push("The code analysis is older than some of these changes, so the dependents may be out of date. Run the analysis again.");
  if (unanalyzed.length > 0 && !input.analysisMissing) uncertainty.push(`${plural(unanalyzed.length, "changed code file")} could not be analysed (${list(unanalyzed, 3).join(", ")}), so what depends on ${unanalyzed.length === 1 ? "it" : "them"} is unknown.`);
  if (unsupported > 0) uncertainty.push(`${plural(unsupported, "changed file")} are in languages Buddy does not read yet, so their dependents are unknown.`);
  if (hasTests && !input.sessionsRecorded) uncertainty.push("No agent session has been recorded for this project, so Buddy cannot tell whether the tests were run.");
  if (input.testRun.lastResult === "not_reported") uncertainty.push("A test command was seen after the change, but the agent does not report whether it passed.");
  uncertainty.push("Imports added with dynamic names, generated code, and runtime relationships are invisible to static analysis.");

  return {
    score,
    level,
    factors: factors.filter((f) => f.points > 0).concat(factors.filter((f) => f.points === 0)),
    uncertainty,
    note: "A rule-based attention indicator to help decide where to look first. It is not a probability that the change will fail.",
  };
}
