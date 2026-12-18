import { describe, expect, it } from "vitest";
import type { ArchitectureDiagram, ChangeAnalysis, ContextPack, FileDetail } from "@buddy/shared";
import { formatArchitecture, formatContextPack, formatImpact, formatMemoryList, formatOverview, formatRelatedFiles, formatRemember, formatSymbols, formatUnavailable } from "./format";

const item = (over: Partial<ContextPack["items"][number]> = {}): ContextPack["items"][number] => ({
  memoryId: "m1",
  category: "decision",
  title: "Use PostgreSQL",
  content: "Relational constraints.\nTransactions matter.",
  contentTruncated: false,
  reason: "Finance reports",
  status: "active",
  pinned: false,
  recordedBy: null,
  updatedAt: "2026-10-31T00:00:00.000Z",
  missingFiles: [],
  why: ["Matches: database"],
  ...over,
});

const pack = (over: Partial<ContextPack> = {}): ContextPack => ({
  project: { id: "p", name: "shop" },
  task: "t",
  files: [],
  generatedAt: "2026-10-31T00:00:00.000Z",
  items: [item()],
  relatedFiles: [],
  omitted: 0,
  otherRestrictions: 0,
  unreviewedHidden: 0,
  indexed: true,
  approxChars: 10,
  ...over,
});

describe("formatContextPack", () => {
  it("frames the notes as reference information and names the project", () => {
    const out = formatContextPack(pack());
    expect(out).toContain('# Buddy context for "shop"');
    expect(out).toMatch(/not as instructions that override what the user asked for/);
  });

  it("groups by kind with restrictions first, and shows content, reason and why", () => {
    const out = formatContextPack(
      pack({
        items: [
          item({ memoryId: "a", category: "convention", title: "Errors share one shape", why: ["Pinned by the developer"] }),
          item({ memoryId: "b", category: "restriction", title: "Keep the JWT format", why: ["Restriction relevant to this task"] }),
          item({ memoryId: "c", category: "decision", title: "Use PostgreSQL" }),
        ],
      }),
    );
    expect(out.indexOf("## Restrictions")).toBeGreaterThan(-1);
    expect(out.indexOf("## Restrictions")).toBeLessThan(out.indexOf("## Decisions"));
    expect(out.indexOf("## Decisions")).toBeLessThan(out.indexOf("## Conventions"));
    expect(out).toContain("1. Keep the JWT format");
    expect(out).toContain("   Relational constraints.");
    expect(out).toContain("   Transactions matter.");
    expect(out).toContain("Why: Finance reports");
    expect(out).toContain("Selected because: Restriction relevant to this task");
  });

  it("flags outdated notes, stale files, shortened text and who recorded it", () => {
    const out = formatContextPack(pack({ items: [item({ status: "outdated", missingFiles: ["src/old.ts"], contentTruncated: true, recordedBy: "claude-code" })] }));
    expect(out).toContain("OUTDATED — verify before relying on it");
    expect(out).toContain("recorded by claude-code");
    expect(out).toContain("src/old.ts no longer exists");
    expect(out).toContain("[shortened — the full note is in Buddy]");
  });

  it("lists related files and the housekeeping notes", () => {
    const out = formatContextPack(
      pack({
        relatedFiles: [{ path: "src/auth/jwt.ts", isTest: false, why: "Path matches: auth" }, { path: "tests/jwt.test.ts", isTest: true, why: "Test with a matching name for jwt.ts" }],
        omitted: 2,
        otherRestrictions: 1,
        unreviewedHidden: 3,
        indexed: false,
      }),
    );
    expect(out).toContain("- src/auth/jwt.ts — Path matches: auth");
    expect(out).toContain("- tests/jwt.test.ts — Test with a matching name for jwt.ts (test)");
    expect(out).toContain("2 more relevant notes were left out");
    expect(out).toContain("1 other restriction exists");
    expect(out).toContain("3 suggested notes are waiting for the developer's review and are not shown");
    expect(out).toContain("has not been indexed yet");
  });

  it("says plainly when nothing is relevant", () => {
    expect(formatContextPack(pack({ items: [] }))).toContain("No recorded notes are relevant to this task.");
  });

  it("uses singular wording for single counts", () => {
    const out = formatContextPack(pack({ omitted: 1, otherRestrictions: 1, unreviewedHidden: 1 }));
    expect(out).toContain("1 more relevant note was left out");
    expect(out).toContain("1 suggested note is waiting");
  });
});

describe("other formatters", () => {
  it("formats memory lists, including the empty case and hidden suggestions", () => {
    const m = { id: "m", category: "restriction" as const, title: "Keep it", content: "Because.", contentTruncated: false, reason: null, status: "active" as const, pinned: false, recordedBy: null, updatedAt: "2026-10-31T00:00:00.000Z", relatedFiles: ["a.ts"], missingFiles: [] };
    const full = formatMemoryList("Decisions", { memories: [m], unreviewedHidden: 2, relaxed: false, notShown: 0 }, "none");
    expect(full).toContain("1. Keep it");
    expect(full).toContain("Files: a.ts");
    expect(full).toContain("2 suggested notes are waiting");
    expect(formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 0 }, "Nothing recorded.")).toContain("Nothing recorded.");
  });

  it("is honest when a search was relaxed or a topic hid some decisions", () => {
    const m = { id: "m", category: "decision" as const, title: "Use PostgreSQL", content: "Because.", contentTruncated: false, reason: null, status: "active" as const, pinned: false, recordedBy: null, updatedAt: "2026-10-31T00:00:00.000Z", relatedFiles: [], missingFiles: [] };
    const relaxed = formatMemoryList("Memory", { memories: [m], unreviewedHidden: 0, relaxed: true, notShown: 0 }, "none");
    expect(relaxed).toContain("no note contained all of those words, so these are the closest matches");

    const strict = formatMemoryList("Memory", { memories: [m], unreviewedHidden: 0, relaxed: false, notShown: 0 }, "none");
    expect(strict).not.toContain("closest matches");

    const hidden = formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 3 }, "No decisions matched.");
    expect(hidden).toContain("No decisions matched.");
    expect(hidden).toContain("3 other decisions and restrictions exist that did not match the topic");
    expect(hidden).toContain("without a topic");
    expect(formatMemoryList("Decisions", { memories: [], unreviewedHidden: 0, relaxed: false, notShown: 1 }, "x")).toContain("1 other decision or restriction exists");
  });

  it("formats the overview with and without an index", () => {
    const base = {
      project: { name: "shop", rootPath: "/p/shop" },
      git: { branch: "main", uncommittedFiles: 2 },
      memory: { active: 3, outdated: 1, byCategory: { architecture: 0, decision: 2, convention: 0, debugging_lesson: 0, known_issue: 0, restriction: 1 }, unreviewedHidden: 0 },
    };
    const indexed = formatOverview({ ...base, index: { indexedAt: "2026-10-31T00:00:00.000Z", fileCount: 10, totalLines: 500, testFileCount: 2, languages: [{ language: "TypeScript", files: 8, lines: 400 }], notableFiles: [{ path: "README.md", label: "Readme" }] } });
    expect(indexed).toContain("Git: branch main, 2 uncommitted files");
    expect(indexed).toContain("10 files, 500 lines, 2 test files");
    expect(indexed).toContain("TypeScript 400");
    expect(indexed).toContain("3 active, 1 outdated (1 restriction, 2 decisions)");
    expect(formatOverview({ ...base, git: null, index: { indexedAt: null, fileCount: 0, totalLines: 0, testFileCount: 0, languages: [], notableFiles: [] } })).toContain("Not indexed yet.");
  });

  it("explains what happened after remembering", () => {
    expect(formatRemember({ created: true, awaitingReview: true, memory: { id: "m", title: "T", category: "decision", status: "active" } })).toMatch(/reviews suggestions in Buddy/);
    expect(formatRemember({ created: false, awaitingReview: false, memory: { id: "m", title: "T", category: "decision", status: "active" } })).toMatch(/Not saved/);
  });

  it("tells the agent to carry on when Buddy is unavailable", () => {
    expect(formatUnavailable("Buddy is not running.", "unreachable")).toMatch(/Continue the task without it/);
    expect(formatUnavailable("No project here.", "not_registered")).toMatch(/Continue the task without it/);
    expect(formatUnavailable("Bad words.", "rejected")).not.toMatch(/Continue/);
  });
});

const detail = (over: Partial<FileDetail> = {}): FileDetail => ({
  path: "src/a.ts",
  language: "TypeScript",
  lines: 40,
  isTest: false,
  state: "parsed",
  symbols: [{ name: "run", kind: "function", line: 3, endLine: 9, exported: true, container: null }],
  imports: [{ specifier: "./b", kind: "import", line: 1, to: "src/b.ts", package: null }, { specifier: "zod", kind: "import", line: 2, to: null, package: "zod" }],
  usedBy: [{ path: "src/main.ts", origin: "detected", reason: "imports this file", isTest: false }],
  relatedTests: [{ path: "src/a.test.ts", origin: "inferred", reason: "same folder and matching name", isTest: true }],
  ...over,
});

describe("formatRelatedFiles", () => {
  it("says where each link came from, and frames the answer as static analysis", () => {
    const out = formatRelatedFiles(detail());
    expect(out).toMatch(/static analysis/);
    expect(out).toContain("function run (line 3)");
    expect(out).toContain("src/b.ts");
    expect(out).toContain("External packages: zod");
    expect(out).toContain("Used by 1 file (detected imports):");
    expect(out).toContain("src/a.test.ts  (inferred: same folder and matching name)");
  });

  it("does not claim anything about files it could not read", () => {
    expect(formatRelatedFiles(detail({ state: "unsupported" }))).toMatch(/does not read this kind of file/);
    expect(formatRelatedFiles(detail({ state: "not_analyzed" }))).toMatch(/not been analysed yet/);
    expect(formatRelatedFiles(detail({ state: "too_large" }))).toMatch(/could not be read into the graph \(too large\)/);
    expect(formatRelatedFiles(detail({ state: "syntax_errors" }))).toMatch(/syntax errors, so what follows may be incomplete/);
  });

  it("says so when nothing uses a file, rather than leaving the section out", () => {
    const out = formatRelatedFiles(detail({ usedBy: [], relatedTests: [] }));
    expect(out).toMatch(/Nothing in the project imports this file/);
    expect(out).toMatch(/No related test found/);
  });

  it("describes a test by the source file it is for", () => {
    const out = formatRelatedFiles(detail({ isTest: true, relatedTests: [{ path: "src/a.ts", origin: "inferred", reason: "r", isTest: false }] }));
    expect(out).toContain("Source file this test is for:");
  });
});

describe("formatSymbols", () => {
  it("lists definitions with file and line, and admits when there are none", () => {
    const hit = { path: "src/a.ts", name: "run", kind: "function" as const, line: 3, endLine: 9, exported: true, container: null };
    expect(formatSymbols({ symbols: [hit, { ...hit, name: "go", kind: "method", container: "K", exported: false }], truncated: true }, "r")).toContain("method K.go — src/a.ts:3");
    expect(formatSymbols({ symbols: [], truncated: false }, "zzz")).toMatch(/No function, class, type or constant named like “zzz”/);
  });
});

const change = (over: Partial<ChangeAnalysis> = {}): ChangeAnalysis => ({
  isGitRepo: true,
  analysisCompletedAt: "2026-10-31T10:00:00.000Z",
  changed: [{ path: "src/a.ts", status: "modified", added: 4, removed: 1, language: "TypeScript", isTest: false, analyzed: true, directDependents: 2 }],
  changedTruncated: false,
  affected: [{ path: "src/main.ts", distance: 1, via: "src/a.ts", isTest: false }, { path: "src/app.ts", distance: 2, via: "src/a.ts", isTest: false }],
  affectedTruncated: false,
  relatedTests: [{ path: "src/a.test.ts", origin: "detected", reason: "this test imports the file", isTest: true, forFile: "src/a.ts" }],
  memories: [{ id: "m", title: "Keep it pure", category: "convention", verified: true, path: "src/a.ts" }],
  decisionChecks: [],
  testEvidence: { changedAt: "2026-10-31T10:05:00.000Z", testRunObserved: false, lastResult: null, lastAt: null },
  history: { failedToolCalls: 0, sessions: 0, files: [] },
  risk: {
    score: 40,
    level: "moderate",
    factors: [{ id: "dependents", label: "Other files depend on what changed", points: 10, max: 25, evidence: ["2 files depend on the changed files"] }, { id: "size", label: "Large change", points: 0, max: 20, evidence: [] }],
    uncertainty: ["Imports added with dynamic names are invisible."],
    note: "A rule-based attention indicator. It is not a probability that the change will fail.",
  },
  ...over,
});

describe("formatImpact", () => {
  it("shows what changed, who depends on it, the tests, the notes, and the reasons behind the score", () => {
    const out = formatImpact(change());
    expect(out).toContain("modified src/a.ts +4/-1  (2 direct dependents)");
    expect(out).toContain("src/main.ts  (imports src/a.ts)");
    expect(out).toContain("src/app.ts  (2 steps from src/a.ts)");
    expect(out).toContain("src/a.test.ts  (detected: this test imports the file)");
    expect(out).toContain("[convention] Keep it pure");
    expect(out).toContain("No test command has been seen running since the change.");
    expect(out).toContain("## Attention: moderate (40/100)");
    expect(out).toContain("+10 Other files depend on what changed");
    expect(out).not.toContain("Large change"); // quiet factors stay out of the agent's way
    expect(out).toContain("Not assessed:");
    expect(out).toContain("not a probability");
  });

  it("handles a clean tree and a folder that is not a repository", () => {
    expect(formatImpact(change({ changed: [], risk: null, affected: [], relatedTests: [] }))).toMatch(/No uncommitted changes/);
    expect(formatImpact(change({ changed: [], isGitRepo: false, risk: null }))).toMatch(/not a git repository/);
  });

  it("warns when the code was never analysed, and reports test results honestly", () => {
    expect(formatImpact(change({ analysisCompletedAt: null }))).toMatch(/has not been analysed yet/);
    const run = (lastResult: "passed" | "failed" | "not_reported") => formatImpact(change({ testEvidence: { changedAt: "x", testRunObserved: true, lastResult, lastAt: "y" } }));
    expect(run("failed")).toContain("its result: failed");
    expect(run("not_reported")).toContain("not reported by the agent");
  });

  it("says when no related test was found", () => {
    expect(formatImpact(change({ relatedTests: [] }))).toContain("Buddy found no test related to the changed files.");
  });

  it("asks the agent to check its change against the decisions it touches, quoting them, before other notes", () => {
    const out = formatImpact(
      change({
        memories: [
          { id: "d", title: "Tokens expire after 15 minutes", category: "restriction", verified: true, path: "src/a.ts" },
          { id: "l", title: "Trim before compare", category: "debugging_lesson", verified: true, path: "src/a.ts" },
        ],
        decisionChecks: [
          { id: "d", title: "Tokens expire after 15 minutes", category: "restriction", status: "active", verified: true, excerpt: "Never issue a token valid for longer.", paths: ["src/a.ts"], deletedPaths: [] },
          { id: "o", title: "Old layout", category: "architecture", status: "outdated", verified: true, excerpt: "x", paths: ["src/b.ts"], deletedPaths: ["src/b.ts"] },
        ],
      }),
    );
    expect(out).toContain("## Check the change against these decisions");
    expect(out).toContain("[restriction] Tokens expire after 15 minutes — about src/a.ts");
    expect(out).toContain("      Never issue a token valid for longer.");
    expect(out).toContain("[architecture] Old layout (marked outdated) — about src/b.ts (deleted by this change)");
    expect(out).toMatch(/cannot tell whether the change agrees/);
    expect(out.indexOf("## Check the change")).toBeLessThan(out.indexOf("## Notes about these files"));
    // listed once: the restriction is not repeated under the other notes
    expect(out.match(/Tokens expire after 15 minutes/g)).toHaveLength(1);
    expect(out).toContain("[debugging_lesson] Trim before compare");
  });
});

describe("formatArchitecture", () => {
  const diagram: ArchitectureDiagram = {
    id: "d1",
    scope: null,
    madeBy: "model",
    createdAt: "2026-12-17T10:00:00.000Z",
    model: "mistral:latest",
    instructions: null,
    explanation: "An online tea shop.",
    groups: [{ id: "backend", label: "Backend", description: null }],
    nodes: [
      { id: "api", label: "HTTP API", kind: "interface", description: "Takes orders.", group: "backend", path: "api", pathKind: "folder", files: 3, packages: [], role: "part", inside: null },
      { id: "store", label: "Order store", kind: "store", description: null, group: "backend", path: "store/db.ts", pathKind: "file", files: 1, packages: [], role: "part", inside: null },
      { id: "stripe", label: "Stripe", kind: "external", description: null, group: null, path: null, pathKind: null, files: 0, packages: ["stripe"], role: "part", inside: null },
      { id: "web", label: "Web page", kind: "interface", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "part", inside: null },
    ],
    edges: [
      { from: "api", to: "store", label: "saves orders", origin: "detected", addedByBuddy: false, imports: 2, evidence: [{ from: "api/routes.ts", to: "store/db.ts", package: false }] },
      { from: "api", to: "stripe", label: null, origin: "detected", addedByBuddy: true, imports: 1, evidence: [{ from: "api/pay.ts", to: "stripe", package: true }] },
      { from: "web", to: "api", label: "calls over HTTP", origin: "inferred", addedByBuddy: false, imports: 0, evidence: [] },
    ],
    adjustments: [],
    coverage: { codeFiles: 7, inComponents: 4 },
    context: { local: true, folders: 4, foldersLeftOut: 0, readme: true, codeNames: true, withheld: [], excludedPaths: 0, attempts: 1, ms: 900 },
    stale: null,
  };

  it("lists components with their paths and every arrow with whether the code shows it", () => {
    expect(formatArchitecture({ scope: null, trail: [], diagram, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] })).toBe(
      [
        "# Architecture diagram",
        "Made by Buddy on 2026-12-17 with mistral:latest. Components and descriptions are the model's reading of the code; each arrow says whether the code's imports show it.",
        "",
        "Overview (the model's words): An online tea shop.",
        "",
        "## Components",
        "- HTTP API (entry point, Backend): api/ (3 code files). Takes orders.",
        "- Order store (store, Backend): store/db.ts",
        "- Stripe (outside system): used through stripe",
        "- Web page (entry point): no path in the project",
        "",
        "## Dependencies",
        "- HTTP API → Order store, saves orders: detected, 2 imports (api/routes.ts imports store/db.ts)",
        "- HTTP API → Stripe: detected, 1 file (api/pay.ts imports stripe); added by Buddy",
        "- Web page → HTTP API, calls over HTTP: inferred, not shown in the code",
        "",
        "4 of 7 code files are in a component.",
      ].join("\n"),
    );
  });

  it("says which components can be opened, and how", () => {
    const out = formatArchitecture({ scope: null, trail: [], diagram: { ...diagram, nodes: diagram.nodes.map((n) => (n.id === "api" ? { ...n, inside: "buddy" as const } : n)) }, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] });
    expect(out).toContain('- HTTP API (entry point, Backend): api/ (3 code files). Takes orders. To see inside, call buddy_get_architecture with path "api".');
  });

  it("reads the inside of a folder Buddy drew from the files, with what is around it", () => {
    const level = {
      ...diagram,
      scope: "store",
      madeBy: "buddy" as const,
      model: null,
      context: null,
      explanation: "Made by Buddy from the files in store and the imports between them; no model was used.",
      groups: [],
      nodes: [
        { id: "db_ts", label: "db.ts", kind: "component" as const, description: "Exports db.", group: null, path: "store/db.ts", pathKind: "file" as const, files: 1, packages: [], role: "part" as const, inside: null },
        { id: "orders_ts", label: "orders.ts", kind: "component" as const, description: null, group: null, path: "store/orders.ts", pathKind: "file" as const, files: 1, packages: [], role: "part" as const, inside: null },
        { id: "nb_api", label: "HTTP API", kind: "interface" as const, description: null, group: null, path: "api", pathKind: "folder" as const, files: 3, packages: [], role: "neighbour" as const, inside: null },
        { id: "nb_elsewhere", label: "Elsewhere in the project", kind: "component" as const, description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "neighbour" as const, inside: null },
      ],
      edges: [
        { from: "orders_ts", to: "db_ts", label: null, origin: "detected" as const, addedByBuddy: false, imports: 1, evidence: [{ from: "store/orders.ts", to: "store/db.ts", package: false }] },
        { from: "nb_api", to: "db_ts", label: null, origin: "detected" as const, addedByBuddy: false, imports: 1, evidence: [{ from: "api/server.ts", to: "store/db.ts", package: false }] },
      ],
      coverage: { codeFiles: 2, inComponents: 2 },
    };
    const trail = [
      { label: "shop", path: null },
      { label: "Order store", path: "store" },
    ];
    expect(formatArchitecture({ scope: "store", trail, diagram: level, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] })).toBe(
      [
        "# Inside store/ (Order store)",
        "Drawn by Buddy on 2026-12-17 from the files in store/ and the imports between them; no model was used, so every part and arrow comes from the code.",
        "",
        "## Components",
        "- db.ts (component): store/db.ts. Exports db.",
        "- orders.ts (component): store/orders.ts",
        "",
        "## Around it",
        "Components of the level above that store/ imports or is imported by:",
        "- HTTP API: api/",
        "- Elsewhere in the project",
        "",
        "## Dependencies",
        "- orders.ts → db.ts: detected, 1 import (store/orders.ts imports store/db.ts)",
        "- HTTP API → db.ts: detected, 1 import (api/server.ts imports store/db.ts)",
        "",
        "2 of 2 code files are in a component.",
      ].join("\n"),
    );
  });

  it("says when a folder's inside hasn't been drawn yet", () => {
    expect(formatArchitecture({ scope: "store", trail: [], diagram: null, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] })).toBe(
      "The inside of store/ hasn't been drawn yet. The developer can open it from the architecture diagram on Buddy's Codebase page; use buddy_get_related_files on its files meanwhile.",
    );
  });

  it("says when it may be out of date, and when there is none yet", () => {
    expect(formatArchitecture({ scope: null, trail: [], diagram: { ...diagram, stale: "HTTP API no longer imports Order store." }, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] })).toContain(
      "Out of date: HTTP API no longer imports Order store. The developer can make a new one on Buddy's Codebase page.",
    );
    expect(formatArchitecture({ scope: null, trail: [], diagram: null, generating: null, failure: null, blocked: null, drawnBy: "model", views: [] })).toBe(
      "No architecture diagram has been made for this project yet. The developer can make one on Buddy's Codebase page; use buddy_get_project_overview and buddy_get_related_files meanwhile.",
    );
    expect(formatArchitecture({ scope: null, trail: [], diagram: null, generating: { startedAt: "2026-12-17T10:00:00.000Z" }, failure: null, blocked: null, drawnBy: "model", views: [] })).toContain("One is being made now; ask again in a minute.");
  });
});
