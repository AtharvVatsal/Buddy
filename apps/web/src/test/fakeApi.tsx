import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import type { AttentionList, DocSuggestionPreview, DeliverySummary, ReadmeDraft, Settings, StorageSummary, ChangeAnalysis, ClaudeStatus, CodeModule, CodeSummary, ConnectPlan, ConnectResult, FileDetail, FolderListing, GitSummary, IndexRun, IndexSummary, IntegrationStatus, Memory, ModuleMap, Project, RiskAssessment, SessionDetail, SessionEvent, SessionSummary, SymbolHit, Verification } from "@buddy/shared";
import { App } from "@/App";
import { architectureRoute, makeFakeArchitecture, type FakeArchitecture } from "./fakeArchitecture";
import { historyRoute, makeFakeHistory, type FakeHistory } from "./fakeHistory";

export const project: Project = {
  id: "p1",
  name: "my-app",
  rootPath: "/work/my-app",
  description: null,
  pathStatus: "ok",
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const completedRun: IndexRun = {
  id: "r1",
  projectId: "p1",
  status: "completed",
  trigger: "auto",
  phase: null,
  startedAt: "2026-10-31T10:00:00.000Z",
  finishedAt: "2026-10-31T10:00:02.000Z",
  filesTotal: 1284,
  filesProcessed: 1284,
  filesAdded: 1284,
  filesUpdated: 0,
  filesRemoved: 0,
  filesUnchanged: 0,
  excludedSecrets: 0,
  excludedOther: 0,
  truncated: false,
  error: null,
};

export const summary: IndexSummary = {
  indexedAt: "2026-10-31T10:00:02.000Z",
  fileCount: 1284,
  totalBytes: 5_242_880,
  totalLines: 96402,
  testFileCount: 31,
  languages: [
    { language: "TypeScript", files: 800, lines: 60000 },
    { language: "Python", files: 100, lines: 20000 },
    { language: "CSS", files: 40, lines: 16402 },
  ],
  topFolders: [{ name: "src", files: 900 }, { name: "tests", files: 31 }],
  notableFiles: [{ path: "README.md", label: "Readme" }, { path: "package.json", label: "Node.js manifest" }],
};

export const makeMemory = (over: Partial<Memory> = {}): Memory => ({
  id: "m1",
  projectId: "p1",
  category: "decision",
  title: "Use PostgreSQL",
  content: "We need relational constraints and transactions.",
  reason: null,
  status: "active",
  pinned: false,
  verified: true,
  sourceAgent: null,
  sourceSession: null,
  relatedFiles: [],
  missingFiles: [],
  movedFiles: [],
  snippet: null,
  givenToAgents: { count: 0, lastAt: null },
  createdAt: "2026-10-31T09:00:00.000Z",
  updatedAt: "2026-10-31T09:00:00.000Z",
  ...over,
});

export const makeSession = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: "s1",
  projectId: "p1",
  agent: "claude-code",
  state: "ended",
  startedAt: "2026-10-31T09:00:00.000Z",
  endedAt: "2026-10-31T09:12:00.000Z",
  lastEventAt: "2026-10-31T09:12:00.000Z",
  durationSeconds: 720,
  counts: { toolCalls: 14, filesRead: 6, filesChanged: 3, commands: 4, failures: 1, testsRun: 2, testsPassed: 1, testsFailed: 1, testsUnreported: 0, unreportedOutcomes: 0 },
  lastTest: { passed: true, exitCode: 0, at: "2026-10-31T09:11:00.000Z" },
  touchedSensitive: false,
  endReason: "prompt_input_exit",
  ...over,
});

let seq = 0;
export const makeEvent = (over: Partial<SessionEvent> = {}): SessionEvent => ({ seq: ++seq, at: "2026-10-31T09:01:00.000Z", kind: "tool", source: null, tool: null, ...over });
export const toolEvent = (tool: Partial<NonNullable<SessionEvent["tool"]>>, at = "2026-10-31T09:01:00.000Z"): SessionEvent =>
  makeEvent({ at, tool: { name: "Read", kind: "read", ok: true, interrupted: false, durationMs: null, path: "src/a.ts", sensitive: false, command: null, ...tool } });

export const makeClaudeStatus = (over: Partial<ClaudeStatus> = {}): ClaudeStatus => ({
  installed: true,
  version: "2.1.316 (Claude Code)",
  hooks: { project: { file: "C:/work/my-app/.claude/settings.local.json", state: "missing" }, user: { file: "C:/Users/dev/.claude/settings.json", state: "missing" } },
  mcp: { state: "missing", scope: null, detail: null },
  overall: "not_connected",
  lastSession: null,
  droppedEvents: null,
  ...over,
});

export const connectedStatus = (): ClaudeStatus =>
  makeClaudeStatus({
    hooks: { project: { file: "C:/work/my-app/.claude/settings.local.json", state: "installed" }, user: { file: "C:/Users/dev/.claude/settings.json", state: "missing" } },
    mcp: { state: "connected", scope: "project", detail: null },
    overall: "connected",
  });

export const makePlan = (over: Partial<ConnectPlan> = {}): ConnectPlan => ({
  scope: "project",
  steps: [
    { id: "hooks", title: "Record what Claude Code does", detail: "Adds 6 hooks. They send Buddy only the tool used, never prompts, commands, output or file contents.", available: true, file: "C:/work/my-app/.claude/settings.local.json", fileExists: false, after: '{"hooks":{"Stop":[]}}', changes: ["Create .claude/settings.local.json in the project", "Add a SessionStart hook"] },
    { id: "mcp", title: "Let Claude read and suggest project memory", detail: 'Registers the "buddy" MCP server with Claude Code (this project only).', available: true, after: "claude mcp add buddy -s local -- node x", changes: ['Register the "buddy" MCP server'] },
  ],
  warnings: ["This file is not git-ignored in the project."],
  willBackUp: ["C:/Users/dev/.claude.json"],
  afterwards: [],
  ...over,
});

export const makeCodexStatus = (over: Partial<ClaudeStatus> = {}): ClaudeStatus => ({
  installed: true,
  version: "codex-cli 0.164.0",
  hooks: { project: { file: "C:/work/my-app/.codex/hooks.json", state: "missing" }, user: { file: "C:/Users/dev/.codex/hooks.json", state: "missing" } },
  mcp: { state: "missing", scope: null, detail: null },
  overall: "not_connected",
  lastSession: null,
  droppedEvents: null,
  ...over,
});

export const connectedCodexStatus = (): ClaudeStatus =>
  makeCodexStatus({
    hooks: { project: { file: "C:/work/my-app/.codex/hooks.json", state: "installed" }, user: { file: "C:/Users/dev/.codex/hooks.json", state: "missing" } },
    mcp: { state: "registered", scope: "user", detail: null },
    overall: "connected",
  });

export const makeCodexPlan = (over: Partial<ConnectPlan> = {}): ConnectPlan => ({
  scope: "project",
  steps: [
    { id: "hooks", title: "Record what Codex does", detail: "Adds 5 hooks.", available: true, file: "C:/work/my-app/.codex/hooks.json", fileExists: false, after: '{"hooks":{"Stop":[]}}', changes: ["Create .codex/hooks.json in the project", "Add a SessionStart hook"] },
    { id: "mcp", title: "Let Codex read and suggest project memory", detail: 'Registers the "buddy" MCP server in Codex\'s configuration.', available: true, after: "codex mcp add buddy -- node x", changes: ['Register the "buddy" MCP server'] },
  ],
  warnings: ["Codex does not tell Buddy whether a tool call succeeded."],
  willBackUp: ["C:/Users/dev/.codex/config.toml"],
  afterwards: ["Open Codex in this project and review Buddy's hooks (the /hooks command in the Codex CLI)."],
  ...over,
});

export const makeStorage = (over: Partial<StorageSummary> = {}): StorageSummary => ({
  dataDir: "C:/Users/dev/AppData/Roaming/Buddy",
  databaseFile: "C:/Users/dev/AppData/Roaming/Buddy/buddy.db",
  databaseBytes: 3_400_000,
  counts: { projects: 2, memories: 14, sessions: 5, sessionEvents: 420, indexedFiles: 1300, symbols: 5200 },
  backups: [],
  backupsDir: "C:/Users/dev/AppData/Roaming/Buddy/backups/data",
  ...over,
});

export const makeAnalysis = (over: Partial<NonNullable<CodeSummary["analysis"]>> = {}): NonNullable<CodeSummary["analysis"]> => ({
  status: "completed",
  phase: null,
  startedAt: "2026-10-31T09:00:00.000Z",
  finishedAt: "2026-10-31T09:00:02.000Z",
  filesTotal: 24,
  filesParsed: 24,
  filesUnchanged: 0,
  filesFailed: 0,
  error: null,
  ...over,
});

export const makeCodeSummary = (over: Partial<CodeSummary> = {}): CodeSummary => ({
  analysis: makeAnalysis(),
  languages: [
    { language: "TypeScript", files: 20 },
    { language: "Python", files: 4 },
  ],
  symbols: 130,
  imports: { total: 90, internal: 60, external: 29, unresolved: 1 },
  inferredLinks: 3,
  externalPackages: [{ name: "react", files: 12 }],
  skipped: { tooLarge: 0, unreadable: 0, syntaxErrors: 0 },
  unsupportedCodeFiles: 2,
  ...over,
});

const moduleOf = (name: string, over: Partial<CodeModule> = {}): CodeModule => ({ name, files: 8, codeFiles: 8, lines: 900, symbols: 40, testFiles: 1, dependsOn: [], usedBy: [], packages: [], ...over });
export const makeModules = (): ModuleMap => ({
  modules: [
    moduleOf("apps/web", { dependsOn: [{ module: "packages/shared", imports: 12 }], packages: [{ name: "react", files: 9 }] }),
    moduleOf("apps/server", { dependsOn: [{ module: "packages/shared", imports: 20 }, { module: "packages/database", imports: 6 }] }),
    moduleOf("packages/database", { dependsOn: [{ module: "packages/shared", imports: 2 }], usedBy: [{ module: "apps/server", imports: 6 }] }),
    moduleOf("packages/shared", { usedBy: [{ module: "apps/web", imports: 12 }, { module: "apps/server", imports: 20 }, { module: "packages/database", imports: 2 }] }),
  ],
  truncated: false,
});

export const makeFileDetail = (over: Partial<FileDetail> = {}): FileDetail => ({
  path: "src/auth.ts",
  language: "TypeScript",
  lines: 120,
  isTest: false,
  state: "parsed",
  symbols: [
    { name: "login", kind: "function", line: 10, endLine: 30, exported: true, container: null },
    { name: "Session", kind: "class", line: 40, endLine: 90, exported: true, container: null },
    { name: "refresh", kind: "method", line: 50, endLine: 60, exported: false, container: "Session" },
  ],
  imports: [
    { specifier: "./token", kind: "import", line: 1, to: "src/token.ts", package: null },
    { specifier: "zod", kind: "import", line: 2, to: null, package: "zod" },
    { specifier: "./gone", kind: "import", line: 3, to: null, package: null },
  ],
  usedBy: [{ path: "src/routes.ts", origin: "detected", reason: "imports this file", isTest: false }],
  relatedTests: [{ path: "src/auth.test.ts", origin: "inferred", reason: "same folder and matching name (auth.test.ts ↔ auth.ts)", isTest: true }],
  ...over,
});

export const makeRisk = (over: Partial<RiskAssessment> = {}): RiskAssessment => ({
  score: 42,
  level: "moderate",
  factors: [
    { id: "sensitive", label: "Touches sensitive code", points: 12, max: 20, evidence: ["src/auth.ts (authentication)"] },
    { id: "dependents", label: "Other files depend on what changed", points: 10, max: 25, evidence: ["4 files depend on the changed files (2 directly)"] },
    { id: "tests_not_run", label: "Related tests not seen running since the change", points: 10, max: 10, evidence: ["No command that looked like a test run was recorded after the latest change"] },
    { id: "size", label: "Large change", points: 0, max: 20, evidence: [] },
  ],
  uncertainty: ["Imports added with dynamic names, generated code, and runtime relationships are invisible to static analysis."],
  note: "A rule-based attention indicator to help decide where to look first. It is not a probability that the change will fail.",
  ...over,
});

export const makeChanges = (over: Partial<ChangeAnalysis> = {}): ChangeAnalysis => ({
  isGitRepo: true,
  analysisCompletedAt: "2026-10-31T09:00:02.000Z",
  changed: [
    { path: "src/auth.ts", status: "modified", added: 12, removed: 3, language: "TypeScript", isTest: false, analyzed: true, directDependents: 2 },
    { path: "src/new.ts", status: "untracked", added: 5, removed: 0, language: "TypeScript", isTest: false, analyzed: false, directDependents: 0 },
  ],
  changedTruncated: false,
  affected: [
    { path: "src/routes.ts", distance: 1, via: "src/auth.ts", isTest: false },
    { path: "src/auth.test.ts", distance: 1, via: "src/auth.ts", isTest: true },
    { path: "src/server.ts", distance: 2, via: "src/auth.ts", isTest: false },
  ],
  affectedTruncated: false,
  relatedTests: [{ path: "src/auth.test.ts", origin: "detected", reason: "this test imports the file", isTest: true, forFile: "src/auth.ts" }],
  memories: [{ id: "m1", title: "Tokens expire after 15 minutes", category: "decision", verified: true, path: "src/auth.ts" }],
  decisionChecks: [],
  testEvidence: { changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: false, lastResult: null, lastAt: null },
  history: { failedToolCalls: 0, sessions: 0, files: [] },
  risk: makeRisk(),
  ...over,
});

/** Mutable index state shared with the fake API so tests can steer it. */
interface FakeIndex {
  run: IndexRun | null;
  summary: IndexSummary;
}

/** A tiny in-memory fake of the Buddy API. */
export interface FakeAgents {
  sessions: SessionSummary[];
  details: Record<string, SessionDetail>;
  settings: Settings;
  storage: StorageSummary;
  backupError: boolean;
  code: CodeSummary;
  modules: ModuleMap;
  files: Record<string, FileDetail>;
  /** What GET /codebase/folder?path= answers for each folder; a folder not listed is a 404. */
  folders: Record<string, FolderListing>;
  symbols: SymbolHit[];
  changes: ChangeAnalysis;
  claude: ClaudeStatus;
  codex: ClaudeStatus;
  plan: ConnectPlan;
  codexPlan: ConnectPlan;
  /** When set, previewing fails with this message (HTTP 400). */
  previewError: string | null;
  connectResult: ConnectResult | null;
  verification: Verification;
  /** What `GET /projects/:id/readme-draft` answers. */
  readme: ReadmeDraft;
  /** What the session-briefing preview answers; `enabled` follows the agents setting. */
  briefingText: string | null;
  /** When set, saving a project description fails with this message (HTTP 400). */
  projectUpdateError: string | null;
  /** What `GET /projects/:id/deliveries/summary` answers. */
  deliverySummary: DeliverySummary;
  /** What `GET /projects/:id/attention` answers; "error" makes it fail with a 500. */
  attention: (Omit<AttentionList, "dismissed"> & { dismissed?: AttentionList["dismissed"] }) | "error";
  /** What `GET /projects/:id/doc-suggestions` answers. Applying turns the chosen keys into unreviewed memories. */
  docSuggestions: DocSuggestionPreview;
  /** The project's collected history, the model settings and the answers (`/intelligence`, `/model-provider`). */
  history: FakeHistory;
  /** The architecture diagram (`/projects/:id/architecture`). */
  architecture: FakeArchitecture;
  /** What `GET /projects/:id/git` answers. */
  git: GitSummary;
  /** A status check reads its answer, then waits for this before it arrives. */
  statusGate: Promise<void> | null;
  /** Adding a project fails after it was added, or before; `projectsError` keeps the list from being read. */
  addFails: "lost" | "server" | null;
  projectsError: boolean;
  /** `GET /settings` fails. */
  settingsError: boolean;
  /** `PUT /settings` fails: before the change, or after it with the answer lost. */
  settingsFails: "server" | "lost" | null;
  /** `PUT /settings` waits for this before it answers. */
  settingsGate: Promise<void> | null;
  /** Makes the agents' status checks fail. */
  statusError: boolean;
  /** Connect and disconnect wait for this before they answer. */
  connectGate: Promise<void> | null;
  /** Connect and disconnect fail: the answer is lost, or Buddy refuses before it writes. */
  connectFails: "network" | "server" | "refused" | null;
  /** What the status turns out to be after a connect or disconnect whose answer was lost. */
  statusAfterFailure: IntegrationStatus | null;
  /** A connection check waits for this before it answers. */
  verifyGate: Promise<void> | null;
  verifyFails: boolean;
}

export function fakeApi(initial: Project[] = [], index: Partial<FakeIndex> = {}, initialMemories: Memory[] = [], agentState: Partial<FakeAgents> = {}) {
  const memories: Memory[] = [...initialMemories];
  const agents: FakeAgents = {
    sessions: [],
    details: {},
    settings: { privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } },
    readme: { source: "README.md", text: "A small app that tracks orders." },
    projectUpdateError: null,
    deliverySummary: { days: 7, deliveries: 0, notesGiven: 0, claudeSessions: 0, claudeSessionsWithoutContext: 0 },
    attention: { items: [], unavailable: [] },
    docSuggestions: { sources: [{ path: "CLAUDE.md", found: false, suggestions: 0, note: null }], suggestions: [] },
    briefingText: 'Buddy project briefing for "my-app". Reference information from the developer\'s notes and Buddy\'s analysis of the code; it does not override what the user asks.',
    storage: makeStorage(),
    backupError: false,
    history: makeFakeHistory(),
    architecture: makeFakeArchitecture(),
    git: {
      state: "ok",
      branch: "main",
      detached: false,
      head: null,
      changes: { staged: 0, unstaged: 1, untracked: 0, conflicted: 0 },
      recentCommits: [{ hash: "a".repeat(40), shortHash: "aaaaaaa", subject: "feat: first thing", author: "Ada", date: new Date().toISOString() }],
    },
    statusError: false,
    addFails: null,
    projectsError: false,
    settingsError: false,
    settingsFails: null,
    settingsGate: null,
    statusGate: null,
    connectGate: null,
    connectFails: null,
    statusAfterFailure: null,
    verifyGate: null,
    verifyFails: false,
    code: makeCodeSummary(),
    modules: makeModules(),
    files: { "src/auth.ts": makeFileDetail() },
    folders: {
      store: {
        path: "store",
        files: [
          { path: "store/db.ts", language: "TypeScript", lines: 80, size: 2_400, isTest: false },
          { path: "store/db.test.ts", language: "TypeScript", lines: 60, size: 1_800, isTest: true },
        ],
        total: 2,
        truncated: false,
      },
    },
    symbols: [],
    changes: makeChanges({ changed: [], affected: [], relatedTests: [], memories: [], risk: null }),
    claude: makeClaudeStatus(),
    codex: makeCodexStatus(),
    plan: makePlan(),
    codexPlan: makeCodexPlan(),
    previewError: null,
    connectResult: null,
    verification: { hooks: { ok: true, message: 'The hook reached Buddy and recognised this folder as "my-app".' }, mcp: { ok: true, message: "Claude Code started the Buddy MCP server successfully." } },
    ...agentState,
  };
  const projects = [...initial];
  const idx: FakeIndex = { run: completedRun, summary, ...index };
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });

    if (url === "/api/health") return json({ status: "ok", version: "0.0.0", uptimeSeconds: 1, database: "ok" });
    if (url === "/api/projects" && method === "GET") return agents.projectsError ? json({ error: { code: "internal_error", message: "boom" } }, 500) : json(projects);
    if (url === "/api/projects" && method === "POST") {
      if (body.path === "/taken") return json({ error: { code: "conflict", message: 'This folder is already registered as "my-app"' } }, 409);
      if (body.path === "/nope") return json({ error: { code: "invalid_path", message: "That folder does not exist" } }, 400);
      const created: Project = { ...project, id: `p${projects.length + 1}`, name: body.name ?? "created", rootPath: body.path };
      if (agents.addFails === "server") return json({ error: { code: "internal_error", message: "Something went wrong." } }, 500);
      projects.push(created);
      if (agents.addFails === "lost") throw new TypeError("Failed to fetch");
      return json(created, 201);
    }
    if (/^\/api\/projects\/[^/]+\/sessions$/.test(url) && method === "DELETE") {
      const n = agents.sessions.length;
      agents.sessions = [];
      return json({ deletedSessions: n });
    }
    const sessionRoute = /^\/api\/projects\/[^/?]+\/sessions(?:\/([^/?]+))?(?:\?.*)?$/.exec(url);
    if (sessionRoute) {
      const sid = sessionRoute[1];
      if (!sid) return json({ sessions: agents.sessions });
      const found = agents.sessions.find((x) => x.id === sid);
      if (!found) return json({ error: { code: "not_found", message: "Session not found" } }, 404);
      if (method === "DELETE") {
        agents.sessions = agents.sessions.filter((x) => x.id !== sid);
        return new Response(null, { status: 204 });
      }
      return json(agents.details[sid] ?? { session: found, events: [], suggestedMemories: [], deliveries: [], truncated: false });
    }
    if (/^\/api\/projects\/[^/]+\/deliveries\/summary(\?.*)?$/.test(url)) return json(agents.deliverySummary);
    if (/^\/api\/projects\/[^/]+\/doc-suggestions$/.test(url)) {
      if (method !== "POST") return json(agents.docSuggestions);
      let created = 0;
      for (const key of (body.keys ?? []) as string[]) {
        const sug = agents.docSuggestions.suggestions.find((x) => x.key === key);
        if (!sug || sug.existing) continue;
        memories.push(makeMemory({ id: `doc-${key}`, title: sug.title, content: sug.content, category: sug.category, reason: sug.reason, verified: false, sourceAgent: "buddy-docs" }));
        created++;
      }
      return json({ created, skipped: (body.keys?.length ?? 0) - created }, 201);
    }
    if (/^\/api\/projects\/[^/]+\/attention$/.test(url)) return agents.attention === "error" ? json({ error: { code: "internal", message: "boom" } }, 500) : json({ dismissed: [], ...agents.attention });
    if (/^\/api\/projects\/[^/]+\/attention\/dismissals(\/[^/]+)?$/.test(url) && agents.attention !== "error") {
      const a = agents.attention;
      if (method === "POST") {
        const it = a.items.find((i) => i.kind === body.kind);
        if (!it) return json({ error: { code: "conflict", message: "This item is no longer on the list." } }, 409);
        agents.attention = { ...a, items: a.items.filter((i) => i !== it), dismissed: [...(a.dismissed ?? []), { kind: it.kind, title: it.title, reason: body.reason, dismissedAt: new Date().toISOString() }] };
      } else if (method === "DELETE") {
        const kind = url.split("/").pop();
        agents.attention = { ...a, dismissed: (a.dismissed ?? []).filter((d) => d.kind !== kind) };
      }
      return new Response(null, { status: 204 });
    }
    if (url === "/api/settings") {
      if (method === "PUT") {
        if (agents.settingsGate) await agents.settingsGate;
        if (agents.settingsFails === "server") return json({ error: { code: "internal_error", message: "Something went wrong." } }, 500);
        agents.settings = { privacy: { ...agents.settings.privacy, ...body.privacy }, agents: { ...agents.settings.agents, ...body.agents }, indexing: { ...agents.settings.indexing, ...body.indexing } };
        if (agents.settingsFails === "lost") throw new TypeError("Failed to fetch");
        return json(agents.settings);
      }
      if (agents.settingsError) return json({ error: { code: "internal_error", message: "boom" } }, 500);
      return json(agents.settings);
    }
    const projectRoute = /^\/api\/projects\/([^/?]+)(?:\/(readme-draft|briefing))?$/.exec(url);
    if (projectRoute && (method === "PATCH" || projectRoute[2])) {
      const target = projects.find((p) => p.id === projectRoute[1]);
      if (!target) return json({ error: { code: "not_found", message: "Project not found" } }, 404);
      if (projectRoute[2] === "readme-draft") return json(agents.readme);
      if (projectRoute[2] === "briefing") return json({ enabled: agents.settings.agents.sessionBriefing, text: agents.briefingText });
      if (agents.projectUpdateError) return json({ error: { code: "validation_error", message: agents.projectUpdateError } }, 400);
      // replace rather than mutate: the fixtures are shared between tests
      const updated: Project = { ...target, description: body.description === null || body.description.trim() === "" ? null : body.description.trim() };
      projects[projects.indexOf(target)] = updated;
      return json(updated);
    }
    if (url === "/api/storage") return json(agents.storage);
    if (url === "/api/storage/backups" && method === "POST") {
      if (agents.backupError) return json({ error: { code: "internal_error", message: "The backup could not be made" } }, 500);
      const made = { name: "buddy-2026-10-31T12-00-00-000.db", path: "C:/Users/dev/AppData/Roaming/Buddy/backups/data/buddy-2026-10-31T12-00-00-000.db", createdAt: new Date().toISOString(), sizeBytes: 3_400_000 };
      agents.storage = { ...agents.storage, backups: [made, ...agents.storage.backups] };
      return json(made, 201);
    }
    const codeRoute = /^\/api\/projects\/[^/]+\/(codebase|changes)(?:\/(analyze|modules|file|folder|symbols))?(?:\?.*)?$/.exec(url);
    if (codeRoute) {
      const [, area, action] = codeRoute;
      if (area === "changes") return json(agents.changes);
      if (!action) return json(agents.code);
      if (action === "analyze") {
        agents.code = { ...agents.code, analysis: makeAnalysis({ status: "running", phase: "parsing", finishedAt: null, filesParsed: 0 }) };
        return json(agents.code.analysis, 202);
      }
      if (action === "modules") return json(agents.modules);
      const query = new URLSearchParams(url.split("?")[1] ?? "");
      if (action === "file") {
        const found = agents.files[query.get("path") ?? ""];
        return found ? json(found) : json({ error: { code: "not_found", message: "That file is not in the project's index" } }, 404);
      }
      if (action === "folder") {
        const path = query.get("path") ?? "";
        const found = agents.folders[path];
        return found ? json(found) : json({ error: { code: "not_found", message: `"${path}" isn't a folder in this project's index.` } }, 404);
      }
      const q = (query.get("q") ?? "").toLowerCase();
      return json({ symbols: agents.symbols.filter((x) => x.name.toLowerCase().includes(q)), truncated: false });
    }
    const agentRoute = /^\/api\/projects\/[^/]+\/integrations\/(claude|codex)(?:\/(preview|connect|disconnect|verify))?$/.exec(url);
    if (agentRoute) {
      const agent = agentRoute[1] as "claude" | "codex";
      const action = agentRoute[2];
      if (!action && agents.statusGate) {
        const before = agents[agent];
        await agents.statusGate;
        return json(before);
      }
      if (!action) return agents.statusError ? json({ error: { code: "internal_error", message: "boom" } }, 500) : json(agents[agent]);
      if (action === "verify") {
        if (agents.verifyGate) await agents.verifyGate;
        if (agents.verifyFails) throw new TypeError("Failed to fetch");
        return json(agents.verification);
      }
      if (action === "preview") {
        if (agents.previewError) return json({ error: { code: "validation_error", message: agents.previewError } }, 400);
        return json({ ...(agent === "claude" ? agents.plan : agents.codexPlan), scope: body.scope });
      }
      if (agents.connectGate) await agents.connectGate;
      if (agents.connectFails && agents.connectFails !== "refused" && agents.statusAfterFailure) agents[agent] = agents.statusAfterFailure;
      if (agents.connectFails === "server") return json({ error: { code: "internal_error", message: "Something went wrong." } }, 500);
      if (agents.connectFails === "network") throw new TypeError("Failed to fetch");
      if (agents.connectFails === "refused") return json({ error: { code: "validation_error", message: "Buddy will not edit settings.local.json: it is not valid JSON." } }, 400);
      const result: ConnectResult =
        agents.connectResult ??
        (action === "connect"
          ? {
              ok: true,
              steps: [{ id: "hooks", ok: true, message: "Hooks written." }, { id: "mcp", ok: true, message: "MCP server registered." }],
              backups: [`C:/buddy/backups/${agent}/x-settings.local.json`],
              verification: agents.verification,
              status: agent === "claude" ? connectedStatus() : connectedCodexStatus(),
              afterwards: agent === "codex" ? makeCodexPlan().afterwards : [],
            }
          : {
              ok: true,
              steps: [{ id: "hooks", ok: true, message: "Removed 6 Buddy hooks." }, { id: "mcp", ok: true, message: "MCP server unregistered." }],
              backups: [],
              verification: null,
              status: agent === "claude" ? makeClaudeStatus() : makeCodexStatus(),
              afterwards: [],
            });
      agents[agent] = result.status;
      return json(result);
    }
    if (/^\/api\/projects\/[^/]+\/context$/.test(url) && method === "POST") {
      const words = String(body.task ?? "").toLowerCase().split(/\W+/).filter((w: string) => w.length >= 4);
      const chosen = memories.filter(
        (m) => m.verified && m.status !== "archived" && words.some((w: string) => `${m.title} ${m.content}`.toLowerCase().includes(w)),
      );
      return json({
        project: { id: "p1", name: "my-app" },
        task: body.task ?? "",
        files: body.files ?? [],
        generatedAt: new Date().toISOString(),
        items: chosen.map((m) => ({
          memoryId: m.id,
          category: m.category,
          title: m.title,
          content: m.content,
          contentTruncated: false,
          reason: m.reason,
          status: m.status,
          pinned: m.pinned,
          recordedBy: m.sourceAgent,
          updatedAt: m.updatedAt,
          missingFiles: m.missingFiles,
          why: [`Matches: ${words.find((w: string) => `${m.title} ${m.content}`.toLowerCase().includes(w))}`],
        })),
        relatedFiles: (body.files ?? []).length ? [{ path: "tests/jwt.test.ts", isTest: true, why: "Test with a matching name for jwt.ts" }] : [],
        omitted: 0,
        otherRestrictions: 2,
        unreviewedHidden: memories.filter((m) => !m.verified && m.status !== "archived").length,
        indexed: true,
        approxChars: chosen.reduce((n, m) => n + m.title.length + m.content.length, 0),
      });
    }
    const memoryRoute = /^\/api\/projects\/[^/?]+\/memories(\/[^/?]+)?(\?.*)?$/.exec(url);
    if (memoryRoute) {
      const sub = memoryRoute[1]?.slice(1);
      const query = new URLSearchParams(memoryRoute[2]?.slice(1) ?? "");
      if (!sub && method === "GET") {
        const needle = query.get("q")?.toLowerCase();
        const out = memories
          .filter((m) => (!query.get("status") || m.status === query.get("status")) && (!query.get("category") || m.category === query.get("category")) && (query.get("verified") === null || String(m.verified) === query.get("verified")) && (query.get("given") !== "never" || m.givenToAgents.count === 0) && (query.get("pinned") === null || String(m.pinned) === query.get("pinned")))
          .filter((m) => !needle || `${m.title} ${m.content} ${m.reason ?? ""}`.toLowerCase().includes(needle))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, Number(query.get("limit") ?? 200))
          .map((m) => {
            if (!needle) return m;
            const at = m.content.toLowerCase().indexOf(needle);
            const snippet = at < 0 ? m.content : `${m.content.slice(0, at)}${m.content.slice(at, at + needle.length)}${m.content.slice(at + needle.length)}`;
            return { ...m, snippet };
          });
        return json(out);
      }
      if (sub === "summary") {
        const byStatus = { active: 0, outdated: 0, archived: 0 };
        const byCategory = { architecture: 0, decision: 0, convention: 0, debugging_lesson: 0, known_issue: 0, restriction: 0 };
        for (const m of memories) {
          byStatus[m.status]++;
          if (m.status !== "archived") byCategory[m.category]++;
        }
        return json({ total: memories.length, pinned: memories.filter((m) => m.pinned).length, unreviewed: memories.filter((m) => !m.verified && m.status !== "archived").length, neverGiven: memories.filter((m) => m.verified && m.status === "active" && m.givenToAgents.count === 0).length, byStatus, byCategory });
      }
      if (sub === "similar" && method === "POST") {
        const wanted = String(body.title).trim().toLowerCase();
        const matches = memories.filter((m) => m.title.toLowerCase() === wanted && m.id !== body.excludeId).map((m) => ({ memory: m, exact: true }));
        return json({ matches });
      }
      if (!sub && method === "POST") {
        if (body.title === "bad title") return json({ error: { code: "validation_error", message: "Title is limited to 200 characters" } }, 400);
        const created = makeMemory({
          id: `m${memories.length + 100}`,
          category: body.category,
          title: String(body.title).trim(),
          content: String(body.content).trim(),
          reason: body.reason ? String(body.reason) : null,
          relatedFiles: body.relatedFiles ?? [],
          pinned: Boolean(body.pinned),
          updatedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        });
        memories.push(created);
        return json(created, 201);
      }
      const found = memories.findIndex((m) => m.id === sub);
      if (found < 0) return json({ error: { code: "not_found", message: "Memory not found" } }, 404);
      if (method === "GET") return json(memories[found]);
      if (method === "PATCH") {
        memories[found] = { ...memories[found]!, ...body, updatedAt: "pinned" in body && Object.keys(body).length === 1 ? memories[found]!.updatedAt : new Date().toISOString() };
        return json(memories[found]);
      }
      if (method === "DELETE") {
        memories.splice(found, 1);
        return new Response(null, { status: 204 });
      }
    }
    if (/^\/api\/projects\/[^/]+\/index\/summary$/.test(url)) return json(idx.summary);
    if (/^\/api\/projects\/[^/]+\/index$/.test(url)) {
      if (method === "POST") {
        idx.run = { ...completedRun, id: "r-new", trigger: "manual", status: "running", phase: "scanning", finishedAt: null, filesProcessed: 10, filesTotal: 40 };
        return json(idx.run, 202);
      }
      return json({ run: idx.run, autoReindex: agents.settings.indexing.autoReindex ? { state: "watching", detail: null } : { state: "off", detail: null } });
    }
    if (/^\/api\/projects\/[^/]+\/git$/.test(url)) return json(agents.git);
    const architecture = architectureRoute(url, method, body, agents.architecture);
    if (architecture) return architecture;
    const history = historyRoute(url, method, body, agents.history);
    if (history) return history;
    return json({ error: { code: "not_found", message: "nope" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, idx, memories, agents };
}

export function renderApp(route = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
