import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@buddy/shared";
import { App } from "./App";
import { useSelection } from "./store/selection";
import { useUi } from "./store/ui";

const project: Project = {
  id: "p1",
  name: "my-app",
  rootPath: "/work/my-app",
  pathStatus: "ok",
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A tiny in-memory fake of the Buddy API. */
function fakeApi(initial: Project[] = []) {
  const projects = [...initial];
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
  return { calls };
}

function renderApp(route = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useSelection.setState({ selectedProjectId: null });
  useUi.setState({ addProjectOpen: false });
});
afterEach(() => vi.unstubAllGlobals());

describe("first run", () => {
  it("shows the welcome screen when no project is registered", async () => {
    fakeApi([]);
    renderApp();
    expect(await screen.findByRole("heading", { name: /your projects have history/i })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Project" })).not.toBeInTheDocument();
  });

  it("registers a project through the dialog and lands on its overview", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([]);
    renderApp();

    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    const dialog = await screen.findByRole("dialog", { name: /add a project/i });
    expect(dialog).toBeInTheDocument();

    await user.type(screen.getByLabelText(/project folder/i), "/work/created-app");
    await user.click(screen.getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("heading", { level: 1, name: "created" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ path: "/work/created-app" });
    expect(await screen.findByText("feat: first thing")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the server's message inside the dialog and keeps it open when registration fails", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    renderApp();

    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    await user.type(await screen.findByLabelText(/project folder/i), "/nope");
    await user.click(screen.getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That folder does not exist");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("disables submit until a path is entered", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    renderApp();
    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    expect(await screen.findByRole("button", { name: "Add project" })).toBeDisabled();
  });
});

describe("with a registered project", () => {
  it("shows live repository data and the project in the switcher", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByRole("heading", { level: 1, name: "my-app" })).toBeInTheDocument();
    expect(await screen.findByText("1 modified")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(await screen.findByText("Buddy service running")).toBeInTheDocument();
  });

  it("is honest about modules that aren't built yet", async () => {
    fakeApi([project]);
    renderApp("/memory");
    expect(await screen.findByRole("heading", { name: "No memories yet" })).toBeInTheDocument();
    expect(screen.getByText(/isn't available yet/i)).toBeInTheDocument();
  });

  it("redirects / to the overview and renders a not-found page for unknown routes", async () => {
    fakeApi([project]);
    const first = renderApp("/");
    expect(await screen.findByRole("heading", { level: 1, name: "my-app" })).toBeInTheDocument();
    first.unmount();

    renderApp("/does-not-exist");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("warns when the project folder has gone missing", async () => {
    fakeApi([{ ...project, pathStatus: "missing" }]);
    renderApp("/overview");
    expect(await screen.findByRole("alert")).toHaveTextContent(/can no longer be found/i);
  });
});

describe("when the service is down", () => {
  it("explains how to start it and offers a retry", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    renderApp();

    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach the buddy service/i);
    expect(screen.getByText("pnpm dev")).toBeInTheDocument();

    // Retrying while still down keeps the error visible rather than crashing.
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});
