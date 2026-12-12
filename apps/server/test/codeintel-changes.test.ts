import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChangeAnalysisSchema, type AgentEventInput, type ChangeAnalysis } from "@buddy/shared";
import { parseNumstat, parseStatus } from "../src/modules/codeintel/changes";
import { createTestApp, git, TEST_TOKEN, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

const FILES: Record<string, string> = {
  ".gitignore": "ignored.log\n",
  "src/greet.ts": "export function greet(n: string) {\n  return n;\n}\n",
  "src/main.ts": 'import { greet } from "./greet";\nexport const run = () => greet("x");\n',
  "src/app.ts": 'import { run } from "./main";\nexport const app = run;\n',
  "src/greet.test.ts": 'import { greet } from "./greet";\ntest("g", () => greet("a"));\n',
  "src/standalone.ts": "export const alone = 1;\n",
  "src/auth/login.ts": "export const login = () => true;\n",
  "src/old.ts": "export const old = 1;\n",
  "src/uses-old.ts": 'import { old } from "./old";\nexport const x = old;\n',
};

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "T");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  writeFiles(dir, FILES);
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "init");
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  id = res.json().id;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
});
afterEach(() => t.close());

const changes = async (): Promise<ChangeAnalysis> => ChangeAnalysisSchema.parse((await t.call(`/api/projects/${id}/changes`)).json());
const factor = (c: ChangeAnalysis, factorId: string) => c.risk!.factors.find((f) => f.id === factorId)!;

type ToolOver = Partial<NonNullable<AgentEventInput["tool"]>>;
function ev(over: Omit<Partial<AgentEventInput>, "tool"> & { tool?: ToolOver } = {}): AgentEventInput {
  const { tool, ...rest } = over;
  return { id: randomUUID(), agent: "claude-code", sessionId: "s1", kind: "tool", at: Date.now(), cwd: dir, tool: { name: "Edit", kind: "edit", ok: true, interrupted: false, path: "src/greet.ts", ...tool }, ...rest } as AgentEventInput;
}
const record = async (events: AgentEventInput[]) => {
  const res = await t.call({ method: "POST", url: "/api/agent/events", payload: { events }, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
  expect(res.statusCode, res.body).toBe(200);
};

describe("a clean working tree", () => {
  it("has nothing to analyse and says so without inventing a score", async () => {
    const c = await changes();
    expect(c).toMatchObject({ isGitRepo: true, changed: [], affected: [], relatedTests: [], risk: null, changedTruncated: false });
    expect(c.analysisCompletedAt).not.toBeNull();
  });
});

describe("uncommitted changes", () => {
  it("lists modified, added, untracked and deleted files with line counts from git", async () => {
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n.trim();\n}\nexport const extra = 1;\n"); // +2 -1
    writeFileSync(join(dir, "src", "fresh.ts"), "export const a = 1;\nexport const b = 2;\n"); // untracked, 2 lines
    unlinkSync(join(dir, "src", "old.ts"));
    writeFileSync(join(dir, "ignored.log"), "noise");
    const c = await changes();
    const by = (p: string) => c.changed.find((f) => f.path === p)!;
    expect(c.changed.map((f) => f.path)).toEqual(["src/fresh.ts", "src/greet.ts", "src/old.ts"]);
    expect(by("src/greet.ts")).toMatchObject({ status: "modified", added: 2, removed: 1, language: "TypeScript", analyzed: true, directDependents: 2 });
    expect(by("src/old.ts")).toMatchObject({ status: "deleted", removed: 1, directDependents: 1 });
    expect(by("src/fresh.ts")).toMatchObject({ status: "untracked", added: null, removed: null, analyzed: false }); // not indexed yet
  });

  it("finds who depends on what changed, nearest first, with the reason chain", async () => {
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '!';\n}\n");
    const c = await changes();
    expect(c.affected).toEqual([
      { path: "src/greet.test.ts", distance: 1, via: "src/greet.ts", isTest: true },
      { path: "src/main.ts", distance: 1, via: "src/greet.ts", isTest: false },
      { path: "src/app.ts", distance: 2, via: "src/greet.ts", isTest: false },
    ]);
    expect(c.affectedTruncated).toBe(false);
  });

  it("a deleted file's importers are affected: their import is now broken", async () => {
    unlinkSync(join(dir, "src", "old.ts"));
    const c = await changes();
    expect(c.affected.map((a) => a.path)).toEqual(["src/uses-old.ts"]);
    expect(c.changed[0]).toMatchObject({ path: "src/old.ts", status: "deleted", analyzed: true });
  });

  it("a deleted file nothing imported is still analysed: its (empty) set of dependents is known", async () => {
    unlinkSync(join(dir, "src", "standalone.ts"));
    const c = await changes();
    expect(c.changed[0]).toMatchObject({ path: "src/standalone.ts", status: "deleted", analyzed: true, directDependents: 0 });
    expect(c.affected).toEqual([]);
  });

  it("lists related tests, saying whether each was detected or inferred, and which changed files have none", async () => {
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '?';\n}\n");
    writeFileSync(join(dir, "src", "standalone.ts"), "export const alone = 2;\n");
    const c = await changes();
    expect(c.relatedTests).toEqual([{ path: "src/greet.test.ts", origin: "detected", reason: "this test imports the file", isTest: true, forFile: "src/greet.ts" }]);
    expect(factor(c, "no_tests").evidence[1]).toBe("src/standalone.ts");
    expect(factor(c, "no_tests").points).toBe(8); // one of two changed source files has no test: 15 / 2, rounded
  });

  it("scores sensitive code, with the files as evidence, and never shows the score without its note", async () => {
    writeFileSync(join(dir, "src", "auth", "login.ts"), "export const login = () => false;\n");
    const c = await changes();
    expect(c.risk!.factors[0]).toMatchObject({ id: "sensitive", points: 12, evidence: ["src/auth/login.ts (authentication)"] });
    expect(c.risk!.note).toMatch(/not a probability/);
    expect(c.risk!.score).toBeGreaterThanOrEqual(12);
  });

  it("says the analysis is out of date when files changed after it ran", async () => {
    const path = join(dir, "src", "greet.ts");
    writeFileSync(path, "export function greet(n: string) {\n  return n + '#';\n}\n");
    const future = new Date(Date.now() + 120_000);
    utimesSync(path, future, future);
    const c = await changes();
    expect(c.risk!.uncertainty.join(" ")).toMatch(/older than some of these changes/);
  });

  it("flags an untracked source file the analysis has not seen", async () => {
    writeFileSync(join(dir, "src", "fresh.ts"), 'import { greet } from "./greet";\nexport const f = greet("x");\n');
    const c = await changes();
    expect(c.risk!.uncertainty.join(" ")).toMatch(/1 changed code file could not be analysed \(src\/fresh\.ts\)/);
  });
});

describe("what recorded sessions add", () => {
  beforeEach(() => {
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '!';\n}\n");
  });

  it("notices when no test run was seen since the change — and when one was, with its result", async () => {
    // no session recorded at all: Buddy cannot know, so it adds nothing and says so
    let c = await changes();
    expect(c.testEvidence).toMatchObject({ testRunObserved: false, lastResult: null });
    expect(factor(c, "tests_not_run").points).toBe(0);
    expect(c.risk!.uncertainty.join(" ")).toMatch(/No agent session has been recorded/);

    // a session exists (its test run predates the change): now "no test run since the change" is evidence
    await record([ev({ at: Date.now() - 3_600_000, tool: { name: "PowerShell", kind: "shell", path: undefined, ok: true, command: { category: "test", exitCode: null } } })]);
    c = await changes();
    expect(factor(c, "tests_not_run").points).toBe(10);
    expect(c.risk!.uncertainty.join(" ")).not.toMatch(/No agent session has been recorded/);

    const after = Date.now() + 5_000;
    await record([ev({ at: after, tool: { name: "PowerShell", kind: "shell", path: undefined, ok: true, command: { category: "test", exitCode: null } } })]);
    c = await changes();
    expect(c.testEvidence).toMatchObject({ testRunObserved: true, lastResult: "passed" });
    expect(factor(c, "tests_not_run").points).toBe(0);

    await record([ev({ at: after + 1000, tool: { name: "PowerShell", kind: "shell", path: undefined, ok: false, command: { category: "test", exitCode: 1 } } })]);
    c = await changes();
    expect(c.testEvidence.lastResult).toBe("failed");
    expect(factor(c, "tests_failing").points).toBe(15);
  });

  it("treats a test run from an agent that doesn't report results as 'not reported', not as a pass", async () => {
    await record([ev({ agent: "codex", sessionId: "cx", at: Date.now() + 5_000, tool: { name: "Bash", kind: "shell", path: undefined, ok: null, command: { category: "test", exitCode: null } } })]);
    const c = await changes();
    expect(c.testEvidence.lastResult).toBe("not_reported");
    expect(factor(c, "tests_failing").points).toBe(0);
    expect(c.risk!.uncertainty.join(" ")).toMatch(/does not report whether it passed/);
  });

  it("ignores test runs from before the change", async () => {
    await record([ev({ at: Date.now() - 3_600_000, tool: { name: "PowerShell", kind: "shell", path: undefined, ok: true, command: { category: "test", exitCode: null } } })]);
    expect((await changes()).testEvidence.testRunObserved).toBe(false);
  });

  it("remembers earlier failed tool calls on the same files", async () => {
    await record([ev({ tool: { ok: false } }), ev({ tool: { ok: false } }), ev({ sessionId: "s2", tool: { ok: false } })]);
    const c = await changes();
    expect(c.history).toMatchObject({ failedToolCalls: 3, sessions: 2, files: ["src/greet.ts"] });
    expect(factor(c, "history").points).toBe(10);
  });
});

describe("what Buddy remembers about the changed files", () => {
  it("shows linked notes, and counts lessons and known issues in the history factor", async () => {
    const make = (title: string, category: string, relatedFiles: string[]) => t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { title, content: "x", category, relatedFiles } });
    await make("Greeting must trim", "debugging_lesson", ["src/greet.ts"]);
    await make("Unrelated", "decision", ["src/standalone.ts"]);
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '!';\n}\n");
    const c = await changes();
    expect(c.memories).toEqual([expect.objectContaining({ title: "Greeting must trim", category: "debugging_lesson", path: "src/greet.ts", verified: true })]);
    expect(factor(c, "history").evidence).toEqual(["Note about src/greet.ts: Greeting must trim"]);
  });
});

describe("decisions a change touches", () => {
  const make = async (payload: Record<string, unknown>) => {
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { content: "x", ...payload } });
    expect(res.statusCode, res.body).toBe(201);
    return res.json() as { id: string };
  };
  const agentImpact = async (paths?: string[]) => {
    const res = await t.call({ method: "POST", url: `/api/agent/projects/${id}/code/impact`, payload: paths ? { paths } : {}, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(res.statusCode, res.body).toBe(200);
    return ChangeAnalysisSchema.parse(res.json());
  };

  it("lists each decision-like note once, with every changed file it is about and what it says", async () => {
    const d = await make({ title: "Greetings are plain text", category: "decision", content: "Never return HTML from greet(); callers escape nothing.", relatedFiles: ["src/greet.ts", "src/main.ts"] });
    await make({ title: "Greeting must trim", category: "debugging_lesson", relatedFiles: ["src/greet.ts"] });
    await make({ title: "Unrelated", category: "restriction", relatedFiles: ["src/standalone.ts"] });
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '!';\n}\n");
    writeFileSync(join(dir, "src", "main.ts"), 'import { greet } from "./greet";\nexport const run = () => greet("y");\n');
    const c = await changes();
    expect(c.decisionChecks).toEqual([
      {
        id: d.id,
        title: "Greetings are plain text",
        category: "decision",
        status: "active",
        verified: true,
        excerpt: "Never return HTML from greet(); callers escape nothing.",
        paths: ["src/greet.ts", "src/main.ts"],
        deletedPaths: [],
      },
    ]);
  });

  it("covers restrictions, architecture and conventions; marks outdated notes; leaves archived ones out", async () => {
    await make({ title: "R", category: "restriction", relatedFiles: ["src/greet.ts"] });
    await make({ title: "A", category: "architecture", relatedFiles: ["src/greet.ts"] });
    const conv = await make({ title: "C", category: "convention", relatedFiles: ["src/greet.ts"] });
    const gone = await make({ title: "Archived", category: "decision", relatedFiles: ["src/greet.ts"] });
    await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${conv.id}`, payload: { status: "outdated" } });
    await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${gone.id}`, payload: { status: "archived" } });
    writeFileSync(join(dir, "src", "greet.ts"), "export function greet(n: string) {\n  return n + '!';\n}\n");
    const c = await changes();
    // restrictions first: they are the rules most likely to be broken by accident
    expect(c.decisionChecks.map((x) => [x.title, x.category, x.status])).toEqual([
      ["R", "restriction", "active"],
      ["A", "architecture", "active"],
      ["C", "convention", "outdated"],
    ]);
  });

  it("says when a file a decision is about was deleted", async () => {
    await make({ title: "Keep old exports", category: "decision", relatedFiles: ["src/old.ts"] });
    unlinkSync(join(dir, "src", "old.ts"));
    const c = await changes();
    expect(c.decisionChecks).toEqual([expect.objectContaining({ title: "Keep old exports", paths: ["src/old.ts"], deletedPaths: ["src/old.ts"] })]);
  });

  it("clips a long note to a short excerpt at a word boundary", async () => {
    await make({ title: "Long", category: "decision", content: `${"word ".repeat(200)}end`, relatedFiles: ["src/greet.ts"] });
    writeFileSync(join(dir, "src", "greet.ts"), "export const changed = 1;\n");
    const [check] = (await changes()).decisionChecks;
    expect(check!.excerpt.length).toBeLessThanOrEqual(281);
    expect(check!.excerpt.endsWith("…")).toBe(true);
    expect(check!.excerpt).not.toMatch(/wor…$/);
  });

  it("gives agents only reviewed decisions", async () => {
    await make({ title: "Reviewed rule", category: "restriction", relatedFiles: ["src/greet.ts"] });
    await t.call({ method: "POST", url: `/api/agent/projects/${id}/memories`, payload: { category: "decision", title: "Agent's own idea", content: "x", relatedFiles: ["src/greet.ts"] }, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    const c = await agentImpact(["src/greet.ts"]);
    expect(c.decisionChecks.map((x) => x.title)).toEqual(["Reviewed rule"]);
    // the developer sees the unreviewed one too, labelled
    writeFileSync(join(dir, "src", "greet.ts"), "export const changed = 1;\n");
    expect((await changes()).decisionChecks.map((x) => [x.title, x.verified])).toEqual([
      ["Reviewed rule", true],
      ["Agent's own idea", false],
    ]);
  });

  it("is empty when nothing changed touches a decision", async () => {
    await make({ title: "Unrelated", category: "decision", relatedFiles: ["src/standalone.ts"] });
    writeFileSync(join(dir, "src", "greet.ts"), "export const changed = 1;\n");
    expect((await changes()).decisionChecks).toEqual([]);
  });
});

describe("when there is no git repository", () => {
  it("says so instead of pretending the tree is clean", async () => {
    const plain = join(t.workDir, "plain");
    mkdirSync(plain, { recursive: true });
    writeFiles(plain, { "a.ts": "export const a = 1;\n" });
    const project = (await t.call({ method: "POST", url: "/api/projects", payload: { path: plain } })).json();
    const c = ChangeAnalysisSchema.parse((await t.call(`/api/projects/${project.id}/changes`)).json());
    expect(c).toMatchObject({ isGitRepo: false, changed: [], risk: null });
  });

  it("404s for an unknown project", async () => {
    expect((await t.call("/api/projects/nope/changes")).statusCode).toBe(404);
  });
});

describe("parsing git output", () => {
  it("reads status records, including renames (which carry the old path) and odd names", () => {
    const out = [" M src/a.ts", "A  src/b.ts", "?? src/c d.ts", " D src/e.ts", "R  src/new.ts", "src/old.ts", "MM src/f.ts", ""].join("\0");
    expect(parseStatus(out).map((c) => `${c.status}:${c.path}`)).toEqual(["modified:src/a.ts", "added:src/b.ts", "untracked:src/c d.ts", "deleted:src/e.ts", "renamed:src/new.ts", "modified:src/f.ts"]);
  });

  it("reads numstat, skipping binary files and following renames to the new path", () => {
    const out = ["3\t1\tsrc/a.ts", "-\t-\timg.png", "0\t0\t", "src/old.ts", "src/new.ts", "10\t0\tdir/with space.ts", ""].join("\0");
    const m = parseNumstat(out);
    expect(m.get("src/a.ts")).toEqual({ added: 3, removed: 1 });
    expect(m.has("img.png")).toBe(false);
    expect(m.get("src/new.ts")).toEqual({ added: 0, removed: 0 });
    expect(m.get("dir/with space.ts")).toEqual({ added: 10, removed: 0 });
  });
});
