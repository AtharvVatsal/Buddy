import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, makeSession, project, renderApp } from "@/test/fakeApi";
import { architectureState, makeFakeArchitecture } from "@/test/fakeArchitecture";
import { makeFakeHistory, makeMilestone, offState } from "@/test/fakeHistory";

/** jsdom lays nothing out: give every element a width so the map and the timeline draw. */
let width = 1200;
beforeEach(() => {
  width = 1200;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => 440);
});
afterEach(() => vi.restoreAllMocks());

const noDiagram = (over: Partial<Parameters<typeof architectureState>[0]> = {}) => makeFakeArchitecture({ state: architectureState({ diagram: null, ...over }) });

describe("the architecture on the Overview", () => {
  it("draws the map small, says what it holds and who drew it, and opens it on the Codebase page", async () => {
    fakeApi([project]);
    renderApp("/");
    // the file's first render pays the cold start; under a parallel run it can pass the 1s default
    const map = await screen.findByRole("region", { name: "Architecture" }, { timeout: 3000 });
    const open = await within(map).findByRole("link", { name: /^Open the map\. The map: 5 components, 4 arrows/ });
    expect(open).toHaveAttribute("href", "/codebase");
    expect(map).toHaveTextContent(/Drawn by mistral:latest/);
    expect(within(map).getByRole("link", { name: "Open the map" })).toHaveAttribute("href", "/codebase");
  });

  it("lists the components by group instead when there isn't room to read a drawing", async () => {
    width = 380;
    fakeApi([project]);
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Components on the map" });
    const backend = within(list).getByText("Backend").closest("li")!;
    expect(backend).toHaveTextContent("HTTP API");
    expect(backend).toHaveTextContent("Order store");
  });

  it("once the project is read, offers a map as optional, with the reason one can't be made yet", async () => {
    fakeApi([project], {}, [], { architecture: noDiagram({ blocked: "Turn on AI reasoning in Settings to have a model propose one." }), sessions: [makeSession()] });
    renderApp("/");
    const map = await screen.findByRole("region", { name: "Architecture" });
    await waitFor(() => expect(map).toHaveTextContent("No architecture map yet"));
    expect(map).toHaveTextContent("Optional. Turn on AI reasoning in Settings to have a model propose one.");
    expect(within(map).getByRole("link", { name: "See how" })).toHaveAttribute("href", "/codebase");
    // a working project isn't shown as unfinished: no checklist, no agent or history steps beside the map
    expect(screen.queryByRole("list", { name: "Indexing" })).not.toBeInTheDocument();
    expect(screen.queryByText("Connect an agent")).not.toBeInTheDocument();
  });

  it("indexes a project that never was from the indexing steps, and offers it only there", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], { run: null }, [], { architecture: noDiagram() });
    renderApp("/");
    const steps = await screen.findByRole("list", { name: "Indexing" });
    expect(within(steps).getAllByRole("listitem").map((s) => s.querySelector("p")?.textContent)).toEqual(["Reading the files: Not started.", "Reading the code: Not started."]);
    expect(screen.getAllByRole("button", { name: "Index this project" })).toHaveLength(1);
    // the map is mentioned as optional, apart from the steps
    expect(screen.getByRole("region", { name: "Architecture" })).toHaveTextContent("No architecture map yet");
    await user.click(within(steps).getByRole("button", { name: "Index this project" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/projects/p1/index")).toBe(true));
    expect((await screen.findByText(/Reading the files:/)).closest('[role="status"]')).toHaveTextContent("Reading the files: 10 of 40");
  });
});

describe("a folder that isn't a Git repository", () => {
  const notARepo = () => {
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      /\/git$/.test(String(url)) ? Promise.resolve(new Response(JSON.stringify({ state: "not_a_repo" }), { headers: { "content-type": "application/json" } })) : inner(url, init),
    );
  };

  it("says what was checked, that uncommitted changes don't apply, and offers no way to turn the history on", async () => {
    fakeApi([project], {}, [], { attention: { items: [], unavailable: [] }, history: makeFakeHistory({ state: offState() }), sessions: [makeSession()] });
    notARepo();
    renderApp("/");
    const needs = await screen.findByRole("region", { name: "Needs you" });
    await waitFor(() => expect(needs).toHaveTextContent("Uncommitted changes don't apply: this folder isn't a Git repository."));
    expect(needs).toHaveTextContent("Buddy checked recorded test runs, sensitive files, notes awaiting review and notes about missing files.");
    expect(needs).not.toHaveTextContent(/checked[^.]*uncommitted changes/);
    expect(screen.getByRole("heading", { level: 1 }).closest("header")!).toHaveTextContent("Not a Git repository");
    const timeline = screen.getByRole("region", { name: /The last \d+ days|Since|Activity/ });
    await waitFor(() => expect(timeline).toHaveTextContent(/This folder isn't a Git repository/));
    // commits don't apply here: the lane says so, and the summary doesn't count zero commits
    expect(timeline).not.toHaveTextContent(/newest commit/);
    expect(screen.queryByRole("link", { name: /^Turn (it )?on$/ })).not.toBeInTheDocument();
  });
});

describe("the project's identity", () => {
  it("shows the whole folder path and copies it", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fakeApi([project]);
    renderApp("/");
    const header = (await screen.findByRole("heading", { level: 1 })).closest("header")!;
    expect(within(header).getByText(project.rootPath)).toBeInTheDocument();
    await user.click(within(header).getByRole("button", { name: "Copy the folder path" }));
    expect(writeText).toHaveBeenCalledWith(project.rootPath);
    expect(await within(header).findByRole("status")).toHaveTextContent("Copied");
  });
});

describe("the timeline on the Overview", () => {
  const two = () =>
    makeFakeHistory({
      milestones: [
        makeMilestone(),
        makeMilestone({ id: "n2", index: 2, startedAt: "2026-11-02T09:00:00.000Z", endedAt: "2026-11-04T18:00:00.000Z", commits: 39, ongoing: true, ends: [], modules: [{ module: "apps/web", commits: 25 }] }),
      ],
    });

  it("selects a period to read what happened in it, moves between periods with the arrow keys, and lets go with Escape", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { history: two() });
    renderApp("/");
    const periods = await screen.findByRole("group", { name: "Periods" });
    const first = within(periods).getByRole("button", { name: /^Period 1: .*47 commits/ });
    await user.click(first);
    expect(first).toHaveAttribute("aria-pressed", "true");
    const timeline = screen.getByRole("region", { name: /The last \d+ days|Since/ });
    expect(timeline).toHaveTextContent("47 commits");
    expect(timeline).toHaveTextContent("Ended at version 0.1.0 (documented in CHANGELOG.md)");
    expect(within(timeline).getByRole("link", { name: "Open History" })).toHaveAttribute("href", "/history?period=1");

    await user.keyboard("{ArrowRight}");
    const second = within(periods).getByRole("button", { name: /^Period 2:/ });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(timeline).toHaveTextContent("Still going");
    expect(timeline).toHaveTextContent(/Most work in\s*apps\/web 25/);

    await user.keyboard("{Escape}");
    expect(second).toHaveAttribute("aria-pressed", "false");
    expect(timeline).toHaveTextContent("Select a period to see what happened in it.");
  });

  it("says how much happened in the stretch it covers, and lists the newest commits", async () => {
    fakeApi([project], {}, [], { sessions: [makeSession()] });
    renderApp("/");
    const timeline = await screen.findByRole("region", { name: /The last \d+ days|Since/ });
    await waitFor(() => expect(timeline).toHaveTextContent("86 commits · 1 agent session · 0 notes · periods are History's milestone candidates"));
    expect(within(timeline).getByRole("heading", { name: "Newest commits on main" })).toBeInTheDocument();
    expect(timeline).toHaveTextContent("first thing");
  });

  it("without project history, draws only the newest commits and says how to turn it on", async () => {
    fakeApi([project], {}, [], { history: makeFakeHistory({ state: offState() }) });
    renderApp("/");
    const timeline = await screen.findByRole("region", { name: /The last \d+ days|Since/ });
    await waitFor(() => expect(timeline).toHaveTextContent(/Project history is off for this project/));
    expect(within(timeline).getByRole("link", { name: "Turn it on" })).toHaveAttribute("href", "/history");
    expect(within(timeline).queryByRole("group", { name: "Periods" })).not.toBeInTheDocument();
    expect(timeline).toHaveTextContent("the 1 newest commit");
  });
});

describe("the figures on the Overview", () => {
  it("counts the agent sessions and opens the Sessions page", async () => {
    fakeApi([project], {}, [], { sessions: [makeSession({ id: "a" }), makeSession({ id: "b" })] });
    renderApp("/");
    const cell = await screen.findByRole("region", { name: "Agent sessions" });
    const link = await within(cell).findByRole("link", { name: /^2\s*agent sessions, last/ });
    expect(link).toHaveAttribute("href", "/sessions");
  });

  it("shows a real zero as 0", async () => {
    fakeApi([project]);
    renderApp("/");
    const sessions = await screen.findByRole("region", { name: "Agent sessions" });
    await waitFor(() => expect(sessions).toHaveTextContent(/^0\s*agent sessions recorded/));
    await waitFor(() => expect(screen.getByRole("region", { name: "Notes" })).toHaveTextContent(/^0\s*notes/));
    await waitFor(() => expect(screen.getByRole("region", { name: "Notes given to agents" })).toHaveTextContent(/^0\s*notes given to agents/));
  });

  it("shows a dash, not a zero, when the sessions couldn't be read", async () => {
    fakeApi([project]);
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      /\/sessions(\?|$)/.test(String(url)) ? Promise.resolve(new Response(JSON.stringify({ error: { code: "internal", message: "x" } }), { status: 500, headers: { "content-type": "application/json" } })) : inner(url, init),
    );
    renderApp("/");
    const sessions = await screen.findByRole("region", { name: "Agent sessions" });
    await waitFor(() => expect(sessions).toHaveTextContent(/^—\s*Couldn't load agent activity\./), { timeout: 4000 });
  });
});
