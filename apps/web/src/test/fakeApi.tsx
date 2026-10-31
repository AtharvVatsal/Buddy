import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import type { IndexRun, IndexSummary, Project } from "@buddy/shared";
import { App } from "@/App";

export const project: Project = {
  id: "p1",
  name: "my-app",
  rootPath: "/work/my-app",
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

/** Mutable index state shared with the fake API so tests can steer it. */
interface FakeIndex {
  run: IndexRun | null;
  summary: IndexSummary;
}

/** A tiny in-memory fake of the Buddy API. */
export function fakeApi(initial: Project[] = [], index: Partial<FakeIndex> = {}) {
  const projects = [...initial];
  const idx: FakeIndex = { run: completedRun, summary, ...index };
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });

    if (url === "/api/health") return json({ status: "ok", version: "0.0.0", uptimeSeconds: 1, database: "ok" });
    if (url === "/api/projects" && method === "GET") return json(projects);
    if (url === "/api/projects" && method === "POST") {
      if (body.path === "/taken") return json({ error: { code: "conflict", message: 'This folder is already registered as "my-app"' } }, 409);
      if (body.path === "/nope") return json({ error: { code: "invalid_path", message: "That folder does not exist" } }, 400);
      const created: Project = { ...project, id: `p${projects.length + 1}`, name: body.name ?? "created", rootPath: body.path };
      projects.push(created);
      return json(created, 201);
    }
    if (/^\/api\/projects\/[^/]+\/index\/summary$/.test(url)) return json(idx.summary);
    if (/^\/api\/projects\/[^/]+\/index$/.test(url)) {
      if (method === "POST") {
        idx.run = { ...completedRun, id: "r-new", trigger: "manual", status: "running", phase: "scanning", finishedAt: null, filesProcessed: 10, filesTotal: 40 };
        return json(idx.run, 202);
      }
      return json({ run: idx.run });
    }
    if (/^\/api\/projects\/[^/]+\/git$/.test(url)) {
      return json({
        state: "ok",
        branch: "main",
        detached: false,
        head: null,
        changes: { staged: 0, unstaged: 1, untracked: 0, conflicted: 0 },
        recentCommits: [
          { hash: "a".repeat(40), shortHash: "aaaaaaa", subject: "feat: first thing", author: "Ada", date: new Date().toISOString() },
        ],
      });
    }
    return json({ error: { code: "not_found", message: "nope" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, idx };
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
