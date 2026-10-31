import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import type { IndexRun, IndexSummary, Memory, Project } from "@buddy/shared";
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
  snippet: null,
  createdAt: "2026-10-31T09:00:00.000Z",
  updatedAt: "2026-10-31T09:00:00.000Z",
  ...over,
});

/** Mutable index state shared with the fake API so tests can steer it. */
interface FakeIndex {
  run: IndexRun | null;
  summary: IndexSummary;
}

/** A tiny in-memory fake of the Buddy API. */
export function fakeApi(initial: Project[] = [], index: Partial<FakeIndex> = {}, initialMemories: Memory[] = []) {
  const memories: Memory[] = [...initialMemories];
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
          .filter((m) => (!query.get("status") || m.status === query.get("status")) && (!query.get("category") || m.category === query.get("category")) && (query.get("verified") === null || String(m.verified) === query.get("verified")))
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
        return json({ total: memories.length, pinned: memories.filter((m) => m.pinned).length, unreviewed: memories.filter((m) => !m.verified && m.status !== "archived").length, byStatus, byCategory });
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
  return { calls, idx, memories };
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
