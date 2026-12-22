import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { toMermaid } from "@buddy/shared";
import { architectureState, makeArchitectureDiagram, makeFakeArchitecture, makeStoreLevel, makeStoreProfile, makeTrace, traceState, viewSummary } from "@/test/fakeArchitecture";
import { completedRun, fakeApi, project, renderApp } from "@/test/fakeApi";

const open = (architecture = makeFakeArchitecture(), route = "/codebase") => {
  const api = fakeApi([project], { run: completedRun }, [], { architecture });
  renderApp(route);
  return api;
};
/** The overview with some components that can be opened. */
const openable = (inside: Record<string, "buddy" | "model">) => {
  const d = makeArchitectureDiagram();
  return architectureState({ diagram: { ...d, nodes: d.nodes.map((n) => ({ ...n, inside: inside[n.id] ?? null })) } });
};
const shapeOf = (d: HTMLElement, id: string) => d.querySelector(`[data-node="${id}"] .arch-shape`)!;
const levels = () => screen.getByRole("navigation", { name: "Architecture levels" });
const diagram = async () => screen.findByRole("group", { name: "Architecture diagram" });
const details = () => screen.getByRole("complementary", { name: "Diagram details" });

describe("architecture on the Codebase page", () => {
  it("opens on the architecture view, with the files and module map one tab away", async () => {
    const user = userEvent.setup();
    open();
    await diagram();
    const tabs = screen.getByRole("tablist", { name: "Codebase views" });
    expect(within(tabs).getByRole("tab", { name: "Architecture" })).toHaveAttribute("aria-selected", "true");
    await user.click(within(tabs).getByRole("tab", { name: "Files and structure" }));
    expect(await screen.findByRole("region", { name: /code structure/i })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Architecture diagram" })).not.toBeInTheDocument();
  });

  it("draws each component as something to select, and says which arrows the code shows", async () => {
    open();
    const d = await diagram();
    expect(within(d).getByRole("button", { name: "HTTP API: entry point in Backend, api/, 3 code files" })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Stripe: outside system, used through stripe" })).toBeInTheDocument();
    expect(screen.getByText("Imports found in the code")).toBeInTheDocument();
    expect(screen.getByText("Inferred, not in the code")).toBeInTheDocument();
    expect(screen.getByText(/Made 2 hours ago with mistral:latest/)).toBeInTheDocument();
  });

  it("before anything is selected, explains the diagram, what Buddy changed, and what was sent", async () => {
    open();
    await diagram();
    const panel = details();
    expect(within(panel).getByText(/An online tea shop/)).toBeInTheDocument();
    expect(within(panel).getByText("In the model's words")).toBeInTheDocument();
    expect(within(panel).getByText("Buddy added 1 arrow the code shows and the model left out.")).toBeInTheDocument();
    expect(within(panel).getByText("6 of 7 code files are in a component.")).toBeInTheDocument();
    expect(within(panel).getByText(/Sent to a model on this computer: 4 folder descriptions, the README's opening, exported and package names\./)).toBeInTheDocument();
  });

  it("says when Buddy drew a view from the files alone, and that nothing was sent", async () => {
    open(makeFakeArchitecture({ state: architectureState({ diagram: makeArchitectureDiagram({ madeBy: "buddy", model: null, context: null, explanation: "Made by Buddy from the files in store and the imports between them; no model was used." }) }) }));
    await diagram();
    expect(screen.getByText(/Made 2 hours ago by Buddy from the files/)).toBeInTheDocument();
    const panel = details();
    expect(within(panel).getByRole("heading", { name: "How it was made" })).toBeInTheDocument();
    expect(within(panel).getByText("Made by Buddy from the files in store and the imports between them; no model was used.")).toBeInTheDocument();
    expect(within(panel).getByText("Nothing was sent to a model: Buddy drew it from the file index and the imports it found.")).toBeInTheDocument();
    expect(within(panel).queryByRole("heading", { name: "In the model's words" })).not.toBeInTheDocument();
    expect(panel).not.toHaveTextContent(/model's reading/);
    expect(within(panel).getByText(/Each component is a file, named after it; select one to see the evidence behind its arrows\./)).toBeInTheDocument();
  });

  it("shows a selected component's arrows with their evidence, and opens the files behind them", async () => {
    const user = userEvent.setup();
    open();
    const d = await diagram();
    const api = within(d).getByRole("button", { name: /^HTTP API:/ });
    await user.click(api);
    expect(api).toHaveAttribute("aria-pressed", "true");
    const panel = details();
    expect(within(panel).getByRole("heading", { name: "HTTP API" })).toBeInTheDocument();
    expect(within(panel).getByText("Takes orders.")).toBeInTheDocument();

    const uses = within(panel).getByRole("list", { name: "Uses" });
    expect(within(uses).getByText("Found in the code: 2 imports")).toBeInTheDocument();
    expect(within(uses).getByText("Found in the code: 1 file, added by Buddy")).toBeInTheDocument();
    const usedBy = within(panel).getByRole("list", { name: "Used by" });
    expect(within(usedBy).getByText("Inferred, not in the code")).toBeInTheDocument();

    await user.click(within(uses).getByRole("button", { name: "api/routes.ts" }));
    expect(await screen.findByRole("dialog", { name: "api/routes.ts" })).toBeInTheDocument();
  });

  it("follows an arrow to the component at its other end, and Escape clears the selection", async () => {
    const user = userEvent.setup();
    open();
    const d = await diagram();
    await user.click(within(d).getByRole("button", { name: /^HTTP API:/ }));
    await user.click(within(within(details()).getByRole("list", { name: "Uses" })).getByRole("button", { name: "Order store" }));
    expect(within(details()).getByRole("heading", { name: "Order store" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(within(details()).getByText("In the model's words")).toBeInTheDocument();
  });

  it("zooms, fits and opens full screen", async () => {
    const user = userEvent.setup();
    open();
    await diagram();
    await user.click(screen.getByRole("button", { name: "Actual size" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("120%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Full screen" }));
    const dialog = await screen.findByRole("dialog", { name: "Architecture diagram" });
    expect(within(dialog).getByRole("group", { name: "Architecture diagram" })).toBeInTheDocument();
  });

  it("copies the diagram as Mermaid", async () => {
    const user = userEvent.setup();
    open();
    await diagram();
    await user.click(screen.getByRole("button", { name: "Copy Mermaid" }));
    expect(await navigator.clipboard.readText()).toBe(toMermaid(makeArchitectureDiagram(), "my-app"));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("makes a new diagram with optional instructions, and says it is working on it", async () => {
    const user = userEvent.setup();
    const { calls } = open(makeFakeArchitecture({ state: architectureState({ diagram: null }) }));
    expect(await screen.findByText("No architecture diagram yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add instructions" }));
    await user.type(screen.getByRole("textbox", { name: "Instructions for the model (optional)" }), "Focus on payments");
    await user.click(screen.getByRole("button", { name: "Make a diagram" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/architecture"))?.body).toEqual({ instructions: "Focus on payments" }));
    expect((await screen.findByText(/Making the diagram, started/)).closest('[role="status"]')).not.toBeNull();
  });

  it("says why a diagram can't be made, pointing to Settings and the module map", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ state: architectureState({ diagram: null, blocked: "AI reasoning is switched off. Switch it on in Settings to make an architecture diagram." }) }));
    expect(await screen.findByText(/AI reasoning is switched off/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#ai-heading");
    expect(screen.queryByRole("button", { name: "Make a diagram" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "See the module map" }));
    expect(await screen.findByRole("region", { name: /code structure/i })).toBeInTheDocument();
  });

  it("marks a diagram that no longer matches the code, and one whose last update failed", async () => {
    open(makeFakeArchitecture({ state: architectureState({ diagram: makeArchitectureDiagram({ stale: "HTTP API no longer imports Order store." }), failure: { message: "The model endpoint answered HTTP 500.", at: new Date().toISOString() } }) }));
    await diagram();
    expect(screen.getByText(/Out of date: HTTP API no longer imports Order store\./)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The last attempt to make a new diagram failed: The model endpoint answered HTTP 500.");
  });

  it("marks each group's components with that group's colour", async () => {
    open();
    const d = await diagram();
    const spineOf = (id: string) => d.querySelector(`[data-node="${id}"] .arch-spine`);
    // groups take colours in their order: Backend first, Frontend second; the colour is the spine, the outline stays neutral
    expect(spineOf("api")?.getAttribute("stroke")).toBe("var(--color-layer-1)");
    expect(spineOf("store")?.getAttribute("stroke")).toBe("var(--color-layer-1)");
    expect(spineOf("web")?.getAttribute("stroke")).toBe("var(--color-layer-2)");
    expect(spineOf("customer")).toBeNull(); // in no group
    expect(shapeOf(d, "api").getAttribute("stroke")).toBe("var(--color-line-strong)");
  });

  it("goes inside a component and back through the breadcrumb", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ state: openable({ store: "buddy" }), levels: { store: makeStoreLevel() } }));
    const d = await diagram();
    expect(within(d).getByRole("button", { name: /^Order store: store in Backend, store\/, 2 code files; can be opened$/ })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: /^HTTP API: entry point in Backend/ }).getAttribute("aria-label")).not.toContain("can be opened");
    await user.click(within(d).getByRole("button", { name: /^Order store/ }));
    await user.click(within(details()).getByRole("button", { name: "Go inside Order store" }));

    const crumbs = await screen.findByRole("navigation", { name: "Architecture levels" });
    expect(within(crumbs).getByRole("link", { name: "my-app" })).toBeInTheDocument();
    expect(within(crumbs).getByText("Order store")).toHaveAttribute("aria-current", "page");
    const inside = await diagram();
    expect(within(inside).getByRole("button", { name: /^db\.ts: component, store\/db\.ts$/ })).toBeInTheDocument();
    expect(screen.getByText(/Made 2 hours ago by Buddy from the files/)).toBeInTheDocument();

    await user.click(within(levels()).getByRole("link", { name: "my-app" }));
    expect(await screen.findByRole("button", { name: /^HTTP API: entry point/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Architecture levels" })).not.toBeInTheDocument();
  });

  it("opens a level with a double-click, and goes back up from a box around it", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ state: openable({ store: "buddy" }), levels: { store: makeStoreLevel() } }));
    await user.dblClick(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    const inside = await screen.findByRole("button", { name: "HTTP API: around this folder. Opens the level above" });
    await user.click(inside);
    expect(await screen.findByRole("button", { name: /^HTTP API: entry point/ })).toBeInTheDocument();
  });

  it("draws a small folder from its files the first time it is opened", async () => {
    const user = userEvent.setup();
    const api = open(makeFakeArchitecture({ state: openable({ store: "buddy" }), levels: { store: makeStoreLevel({ diagram: null }) }, drawn: { store: makeStoreLevel() } }));
    await user.dblClick(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    expect(await screen.findByRole("button", { name: /^db\.ts: component/ })).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST" && c.url.endsWith("/architecture"))).toEqual([{ method: "POST", url: "/api/projects/p1/architecture", body: { path: "store" } }]);
  });

  it("says a level can't be made with AI reasoning off, and makes nothing", async () => {
    const user = userEvent.setup();
    const blocked = "AI reasoning is switched off. Switch it on in Settings to make an architecture diagram.";
    const big = makeStoreLevel({ scope: "api", trail: [{ label: "my-app", path: null }, { label: "HTTP API", path: "api" }], diagram: null, blocked, drawnBy: "model" });
    const api = open(makeFakeArchitecture({ state: openable({ api: "model" }), levels: { api: big } }));
    await user.dblClick(within(await diagram()).getByRole("button", { name: /^HTTP API/ }));
    expect(await screen.findByText(blocked)).toBeInTheDocument();
    expect(within(levels()).getByText("HTTP API")).toHaveAttribute("aria-current", "page");
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("asks the model for a large folder's parts when asked to", async () => {
    const user = userEvent.setup();
    const big = makeStoreLevel({ scope: "api", trail: [{ label: "my-app", path: null }, { label: "HTTP API", path: "api" }], diagram: null, drawnBy: "model" });
    const api = open(makeFakeArchitecture({ state: openable({ api: "model" }), levels: { api: big } }));
    await user.dblClick(within(await diagram()).getByRole("button", { name: /^HTTP API/ }));
    await user.click(await screen.findByRole("button", { name: "Make a diagram of HTTP API" }));
    expect(await screen.findByText(/Making the diagram, started/)).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([{ method: "POST", url: "/api/projects/p1/architecture", body: { path: "api" } }]);
  });

  it("keeps a folder with spaces, # and non-ASCII letters in the address", async () => {
    const odd = "my files#1/ü";
    const api = open(makeFakeArchitecture({ levels: { [odd]: makeStoreLevel({ scope: odd, trail: [{ label: "my-app", path: null }, { label: "ü", path: odd }] }) } }), `/codebase?path=${encodeURIComponent(odd)}`);
    expect(await screen.findByRole("navigation", { name: "Architecture levels" })).toHaveTextContent("ü");
    const asked = api.calls.find((c) => c.url.includes("/architecture?"))!.url;
    expect(new URL(asked, "http://x").searchParams.get("path")).toBe(odd);
  });

  it("shows a component's profile with the model's words labelled and computed facts", async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    const profile = await within(details()).findByRole("region", { name: "About Order store" });
    const p = within(profile);
    expect(p.getByRole("heading", { name: "In the model's words" })).toBeInTheDocument();
    expect(within(details()).getByText("Keeps orders.")).toBeInTheDocument();
    expect(p.getByText("2 code files, 140 lines, TypeScript")).toBeInTheDocument();
    expect(within(p.getByRole("list", { name: "Key files" })).getByRole("button", { name: "store/db.ts" })).toBeInTheDocument();
    expect(p.getByText("imported by 3 files outside it")).toBeInTheDocument();
    expect(p.getByRole("heading", { name: "Likely entry points inferred from imports" })).toBeInTheDocument();
    expect(within(p.getByRole("list", { name: "Likely entry points" })).getByRole("button", { name: "store/migrate.ts" })).toBeInTheDocument();
    expect(p.getByText("nothing in the project imports it")).toBeInTheDocument();
    expect(p.getByText("db, saveOrder and 3 more")).toBeInTheDocument();
    expect(p.getByText("better-sqlite3")).toBeInTheDocument();
    expect(p.getByText("1 test file inside it; 2 elsewhere named after its files (inferred)")).toBeInTheDocument();
    expect(p.getByText("4 commits in the last 30 days; the last 3 days ago")).toBeInTheDocument();
    const notes = within(p.getByRole("list", { name: "Notes and decisions" }));
    expect(notes.getByText("Orders are never deleted")).toBeInTheDocument();
    expect(notes.getByText("Decision")).toBeInTheDocument();
    expect(notes.getByText("Reviewed")).toBeInTheDocument();
  });

  it("says when History hasn't been collected, and what a Buddy-drawn box's words are", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ levels: { store: makeStoreLevel() }, profiles: { "store/db.ts": makeStoreProfile({ path: "store/db.ts", kind: "file", codeFiles: 1, recent: { collected: false, commits30d: 0, lastAt: null }, notes: [] }) } }), "/codebase?path=store");
    await user.click(within(await diagram()).getByRole("button", { name: /^db\.ts/ }));
    const p = within(await within(details()).findByRole("region", { name: "About db.ts" }));
    expect(p.getByRole("heading", { name: "From the code" })).toBeInTheDocument();
    expect(await p.findByText("History hasn't been collected for this project.")).toBeInTheDocument();
    expect(p.getByRole("link", { name: "Open History" })).toHaveAttribute("href", "/history");
    expect(p.getByText("No notes or decisions mention its files.")).toBeInTheDocument();
  });

  it("says when a component's profile can't be loaded", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ profiles: {} }));
    await user.click(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    expect(await within(details()).findByText(/"store" isn't in this project's index\./)).toBeInTheDocument();
  });

  it("opens a folder component in Files and structure, and a file in the inspector", async () => {
    const user = userEvent.setup();
    open(makeFakeArchitecture({ state: openable({ store: "buddy" }), levels: { store: makeStoreLevel() } }));
    await user.click(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    await user.click(within(details()).getByRole("button", { name: "Open the code of Order store" }));
    expect(await screen.findByRole("tab", { name: "Files and structure", selected: true })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "store/" })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Architecture" }));
    await user.click(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    await user.dblClick(within(await diagram()).getByRole("button", { name: /^Order store/ }));
    await user.click(await screen.findByRole("button", { name: /^db\.ts/ }));
    await user.click(within(details()).getByRole("button", { name: "Open the code of db.ts" }));
    expect(await screen.findByRole("dialog", { name: "store/db.ts" })).toBeInTheDocument();
  });

  it("says when the diagram can't be loaded", async () => {
    const api = fakeApi([project], { run: completedRun });
    api.agents.architecture.state = null as never; // the fake then answers with something that doesn't parse
    renderApp("/codebase");
    expect(await screen.findByText("Couldn't load the architecture diagram")).toBeInTheDocument();
  });
});

describe("kept diagrams", () => {
  const newest = viewSummary("d1", 2);
  const older = viewSummary("d0", 72);
  const olderState = () => architectureState({ diagram: makeArchitectureDiagram({ id: "d0", createdAt: older.createdAt, explanation: "An older reading of the shop." }), views: [newest, older] });
  const twoKept = (over: Partial<ReturnType<typeof makeFakeArchitecture>> = {}) =>
    makeFakeArchitecture({ state: architectureState({ views: [newest, older] }), kept: { d0: olderState() }, ...over });

  it("lists the kept diagrams and shows an older one", async () => {
    const user = userEvent.setup();
    open(twoKept());
    await diagram();
    const picker = screen.getByRole("combobox", { name: "Diagram shown" });
    const options = within(picker).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([expect.stringMatching(/^Made .+ with mistral:latest \(newest\)$/), expect.stringMatching(/^Made .+ with mistral:latest$/)]);
    await user.selectOptions(picker, "d0");
    expect(await screen.findByText("An older diagram, made 3 days ago.")).toBeInTheDocument();
    expect(within(details()).getByText(/An older reading of the shop/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show the newest" }));
    await waitFor(() => expect(screen.queryByText(/An older diagram/)).not.toBeInTheDocument());
    expect(within(details()).getByText(/An online tea shop/)).toBeInTheDocument();
  });

  it("deletes a diagram after asking, and shows the one before", async () => {
    const user = userEvent.setup();
    const api = open(twoKept({ afterDelete: { d1: architectureState({ diagram: makeArchitectureDiagram({ id: "d0", explanation: "An older reading of the shop." }), views: [older] }) } }));
    await diagram();
    const deletes = () => api.calls.filter((c) => c.method === "DELETE");
    await user.click(screen.getByRole("button", { name: "Delete this diagram" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this diagram?" });
    expect(within(dialog).getByText("The diagram made 2 hours ago and the flows traced on it are deleted for good. The code isn't touched. This can't be undone.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(deletes()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Delete this diagram" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete diagram" }));
    await waitFor(() => expect(within(details()).getByText(/An older reading of the shop/)).toBeInTheDocument());
    expect(deletes().map((c) => c.url)).toEqual([expect.stringMatching(/\/architecture\/views\/d1$/)]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("compares with an older diagram: lists the changes and marks them on the diagram", async () => {
    const user = userEvent.setup();
    const d = makeArchitectureDiagram();
    const job = { ...d.nodes.find((n) => n.id === "store")!, id: "gone:jobs", label: "Job queue", kind: "queue" as const, path: "jobs" };
    open(
      twoKept({
        comparisons: {
          "d0>d1": {
            from: older,
            to: newest,
            added: ["store"],
            removed: [job],
            renamed: [{ id: "api", before: "Order API" }],
            gained: [{ from: "api", to: "store" }],
            lost: [{ from: "api", to: "gone:jobs" }],
          },
        },
      }),
    );
    const canvas = await diagram();
    await user.selectOptions(screen.getByRole("combobox", { name: "Compare with an older diagram" }), "d0");
    expect(await screen.findByText("Comparing with the diagram made 3 days ago.")).toBeInTheDocument();
    const changes = await screen.findByRole("region", { name: "What changed" });
    expect(within(changes).getByRole("list", { name: "Added" })).toHaveTextContent("Order store");
    expect(within(changes).getByRole("list", { name: "Removed" })).toHaveTextContent("Job queue");
    expect(within(changes).getByRole("list", { name: "Renamed" })).toHaveTextContent("Order API → HTTP API");
    expect(within(changes).getByRole("list", { name: "Dependencies gained" })).toHaveTextContent("HTTP API → Order store");
    expect(within(changes).getByRole("list", { name: "Dependencies lost" })).toHaveTextContent("HTTP API → Job queue");
    const ghost = canvas.querySelector('[data-node="gone:jobs"]')!;
    expect(ghost).toHaveTextContent("Job queue");
    expect(ghost).not.toHaveAttribute("role");
    expect(shapeOf(canvas, "store")).toHaveAttribute("stroke", "var(--color-ok)");
    expect(shapeOf(canvas, "api")).toHaveAttribute("stroke", "var(--color-signal)");
    await user.click(screen.getByRole("button", { name: "Stop comparing" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "What changed" })).not.toBeInTheDocument());
    expect(canvas.querySelector('[data-node="gone:jobs"]')).toBeNull();
  });

  it("says when a kept diagram is gone", async () => {
    const user = userEvent.setup();
    open(twoKept(), "/codebase?diagram=zzz");
    expect(await screen.findByText("That diagram isn't kept any more.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show the newest" }));
    expect(await diagram()).toBeInTheDocument();
    expect(within(details()).getByText(/An online tea shop/)).toBeInTheDocument();
  });

  it("offers no picker or comparison when there is only one diagram", async () => {
    open(makeFakeArchitecture({ state: architectureState({ views: [newest] }) }));
    await diagram();
    expect(screen.queryByRole("combobox", { name: "Diagram shown" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Compare with an older diagram" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete this diagram" })).toBeInTheDocument();
  });
});

describe("tracing a flow", () => {
  const flows = () => screen.getByRole("region", { name: "Trace a flow" });
  const edgeOf = (d: HTMLElement, key: string) => d.querySelector(`[data-edge="${key}"]`)!;

  it("traces a flow and lights its path on the diagram", async () => {
    const user = userEvent.setup();
    const api = open(makeFakeArchitecture({ traced: traceState({ traces: [makeTrace()] }) }));
    const canvas = await diagram();
    await user.type(within(flows()).getByRole("textbox", { name: "Question about a flow" }), "How is an order saved?");
    await user.click(within(flows()).getByRole("button", { name: "Trace" }));
    expect(api.calls.find((c) => c.method === "POST" && c.url.endsWith("/views/d1/traces"))!.body).toEqual({ question: "How is an order saved?" });
    await user.click(await within(flows()).findByRole("button", { name: "How is an order saved?" }));

    expect(within(details()).getByRole("heading", { name: "How is an order saved?" })).toBeInTheDocument();
    expect(edgeOf(canvas, "api>store").querySelector("path")).toHaveAttribute("stroke", "var(--color-accent)");
    expect(edgeOf(canvas, "api>store")).toHaveTextContent("2");
    expect(edgeOf(canvas, "web>api")).toHaveTextContent("1");
    expect(edgeOf(canvas, "api>stripe")).toHaveAttribute("opacity", "0.18");
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("opacity", "0.45");
    expect(canvas.querySelector('[data-node="store"]')).toHaveAttribute("opacity", "1");

    await user.click(within(details()).getByRole("button", { name: "Close the flow" }));
    expect(within(details()).getByText("In the model's words")).toBeInTheDocument();
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("opacity", "1");

    await user.click(within(flows()).getByRole("button", { name: "How is an order saved?" }));
    await user.click(within(canvas).getByRole("button", { name: /^Order store/ }));
    await user.keyboard("{Escape}");
    expect(within(details()).getByRole("heading", { name: "How is an order saved?" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(within(details()).getByText("In the model's words")).toBeInTheDocument();
  });

  it("shows each step's origin, with the evidence to open", async () => {
    const user = userEvent.setup();
    const evidence = [{ from: "api/routes.ts", to: "store/orders.ts", package: false }];
    const steps = [
      { from: "api", to: "store", what: "saves the order", origin: "detected" as const, reverse: false, imports: 2, evidence },
      { from: "web", to: "api", what: "sends the order", origin: "inferred" as const, reverse: false, imports: 0, evidence: [] },
      { from: "store", to: "api", what: "confirms it", origin: "inferred" as const, reverse: true, imports: 2, evidence },
      { from: "store", to: "store", what: "checks stock", origin: "inside" as const, reverse: false, imports: 0, evidence: [] },
    ];
    open(makeFakeArchitecture({ traces: { d1: traceState({ traces: [makeTrace({ steps })] }) } }));
    await diagram();
    await user.click(await within(flows()).findByRole("button", { name: "How is an order saved?" }));
    const list = within(details()).getByRole("list", { name: "Steps" });
    const items = within(list).getAllByRole("listitem").filter((li) => li.parentElement === list);
    expect(items.map((li) => li.querySelector("[data-origin]")!.textContent)).toEqual(["Found in the code: 2 imports", "Inferred, not in the code", "Inferred: the code shows the reverse", "Inside Order store"]);
    expect(items[0]).toHaveTextContent("HTTP API → Order store");
    expect(items[0]).toHaveTextContent("saves the order");
    await user.click(within(items[0]!).getByRole("button", { name: "api/routes.ts" }));
    expect(await screen.findByRole("dialog", { name: "api/routes.ts" })).toBeInTheDocument();
  });

  it("says a flow can't be traced with AI reasoning off", async () => {
    const off = "AI reasoning is switched off. Switch it on in Settings to trace a flow.";
    open(makeFakeArchitecture({ traces: { d1: traceState({ blocked: off }) } }));
    await diagram();
    expect(await within(flows()).findByText(off)).toBeInTheDocument();
    expect(within(flows()).getByRole("button", { name: "Trace" })).toBeDisabled();
  });

  it("says flows are traced on the newest diagram when an older one is shown", async () => {
    const newest = viewSummary("d1", 2);
    const older = viewSummary("d0", 72);
    const kept = architectureState({ diagram: makeArchitectureDiagram({ id: "d0", createdAt: older.createdAt }), views: [newest, older] });
    open(makeFakeArchitecture({ state: architectureState({ views: [newest, older] }), kept: { d0: kept }, traces: { d0: traceState({ blocked: "Flows are traced on the newest diagram of this level." }) } }), "/codebase?diagram=d0");
    await diagram();
    expect(await within(flows()).findByText("Flows are traced on the newest diagram of this level.")).toBeInTheDocument();
    expect(within(flows()).getByRole("button", { name: "Trace" })).toBeDisabled();
  });

  it("deletes a traced flow after asking", async () => {
    const user = userEvent.setup();
    const api = open(makeFakeArchitecture({ traces: { d1: traceState({ traces: [makeTrace()] }) } }));
    await diagram();
    await user.click(await within(flows()).findByRole("button", { name: 'Delete the flow "How is an order saved?"' }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this traced flow?" });
    expect(within(dialog).getByText("The question and its steps are deleted for good. This can't be undone.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete flow" }));
    await waitFor(() => expect(within(flows()).queryByRole("button", { name: "How is an order saved?" })).not.toBeInTheDocument());
    expect(api.calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual([expect.stringMatching(/\/architecture\/traces\/t1$/)]);
  });

  it("shows what was left out, what the diagram can't show, and when the steps may be out of date", async () => {
    const user = userEvent.setup();
    const trace = makeTrace({
      dropped: [`"Payments" isn't a component of this diagram, so the step "charges the card" was left out.`],
      cannotTell: "The diagram doesn't show retries.",
      stale: "Its diagram is out of date: HTTP API no longer imports Order store.",
    });
    open(makeFakeArchitecture({ traces: { d1: traceState({ traces: [trace] }) } }));
    await diagram();
    await user.click(await within(flows()).findByRole("button", { name: "How is an order saved?" }));
    const panel = details();
    expect(within(panel).getByRole("list", { name: "Left out" })).toHaveTextContent(`"Payments" isn't a component of this diagram`);
    expect(within(panel).getByText("What the diagram can't show: The diagram doesn't show retries.")).toBeInTheDocument();
    expect(within(panel).getByText("Its diagram is out of date: HTTP API no longer imports Order store.")).toBeInTheDocument();
  });
});

describe("exploring the diagram", () => {
  const edgeOf = (d: HTMLElement, key: string) => d.querySelector(`[data-edge="${key}"]`)!;

  it("previews a component's arrows, and says what it is, while it is pointed at", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    const store = within(canvas).getByRole("button", { name: /^Order store/ });
    await user.hover(store);
    expect(edgeOf(canvas, "api>store")).toHaveAttribute("opacity", "1");
    expect(edgeOf(canvas, "web>api")).toHaveAttribute("opacity", "0.28");
    expect(screen.getByText("Uses 0, used by 1")).toBeInTheDocument();
    // a preview changes nothing: no selection, and the panel still describes the diagram
    expect(store).toHaveAttribute("aria-pressed", "false");
    expect(within(details()).getByText("In the model's words")).toBeInTheDocument();

    await user.unhover(store);
    expect(edgeOf(canvas, "web>api")).toHaveAttribute("opacity", "1");
    expect(screen.queryByText("Uses 0, used by 1")).not.toBeInTheDocument();
  });

  it("inspects an arrow the code shows: the imports behind it, and its two ends lit", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.click(edgeOf(canvas, "api>store").querySelector('path[stroke="transparent"]')!);

    const panel = details();
    expect(within(panel).getByRole("heading", { name: "HTTP API uses Order store" })).toBeInTheDocument();
    expect(within(panel).getByText("Found in the code: 2 imports")).toBeInTheDocument();
    expect(within(panel).getByText(/a fact about the code, not a guess/)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "api/routes.ts" })).toBeInTheDocument();
    expect(edgeOf(canvas, "api>store").querySelector("path")).toHaveAttribute("stroke", "var(--color-accent)");
    expect(edgeOf(canvas, "web>api")).toHaveAttribute("opacity", "0.18");
    expect(canvas.querySelector('[data-node="store"]')).toHaveAttribute("opacity", "1");
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("opacity", "0.45");

    await user.keyboard("{Escape}");
    expect(within(details()).getByText("In the model's words")).toBeInTheDocument();
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("opacity", "1");
  });

  it("doesn't start a drag when an arrow is pressed, so the browser gives the click to the arrow", async () => {
    open();
    const canvas = await diagram();
    const capture = vi.fn();
    const box = canvas.closest("svg")!.parentElement!;
    box.setPointerCapture = capture;
    fireEvent.pointerDown(edgeOf(canvas, "api>store").querySelector('path[stroke="transparent"]')!, { button: 0, pointerId: 1 });
    expect(capture).not.toHaveBeenCalled();
    // the background still drags
    fireEvent.pointerDown(box, { button: 0, pointerId: 1 });
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("inspects an inferred arrow from a component's list, and says no import shows it", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.click(within(canvas).getByRole("button", { name: /^HTTP API:/ }));
    await user.click(within(details()).getByRole("button", { name: "Inspect the arrow from Web page to HTTP API" }));

    const panel = details();
    expect(within(panel).getByRole("heading", { name: "Web page uses HTTP API" })).toBeInTheDocument();
    expect(within(panel).getByText("Inferred, not in the code")).toBeInTheDocument();
    expect(within(panel).getByText(/Only the model drew this arrow: no import in the indexed code shows it\./)).toBeInTheDocument();
    expect(within(panel).getByText("calls over HTTP")).toBeInTheDocument();
    expect(within(canvas).getByRole("button", { name: /^HTTP API:/ })).toHaveAttribute("aria-pressed", "false");

    // either end of the arrow can be chosen from here
    await user.click(within(panel).getByRole("button", { name: "Web page" }));
    expect(within(details()).getByRole("heading", { name: "Web page" })).toBeInTheDocument();
  });

  it("opens a selected component's lens: what uses it and what it uses, the rest put away until Escape", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.click(within(canvas).getByRole("button", { name: /^Order store/ }));
    // the lens opens a moment after the click, so the second click of a double-click still lands on the component;
    // then only Order store and the HTTP API that uses it are left to choose, the rest hidden from sight and the keyboard
    expect(within(canvas).getAllByRole("button")).toHaveLength(5);
    await waitFor(() => expect(within(canvas).getAllByRole("button").map((b) => b.getAttribute("aria-label")?.split(":")[0])).toEqual(["HTTP API", "Order store"]));
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("aria-hidden", "true");
    expect(canvas.querySelector('[data-node="stripe"]')).toHaveAttribute("opacity", "0");
    expect(within(canvas).getByText("Used by")).toBeInTheDocument();
    expect(canvas.querySelector('[data-edge="web>api"]')).toBeNull();
    expect(canvas.querySelector('[data-edge="api>store"]')).toHaveTextContent("saves orders");

    await user.click(within(details()).getByRole("button", { name: "Whole map" }));
    expect(within(canvas).getByRole("button", { name: /^Stripe:/ })).toBeInTheDocument();
    await user.click(within(canvas).getByRole("button", { name: /^Order store/ }));
    await waitFor(() => expect(within(canvas).getAllByRole("button")).toHaveLength(2));
    await user.keyboard("{Escape}");
    expect(within(canvas).getAllByRole("button")).toHaveLength(5);
  });

  it("keeps a component selected when it is clicked again, so a double-click opens it rather than closing the lens", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    const store = within(canvas).getByRole("button", { name: /^Order store/ });
    await user.click(store);
    await user.click(store);
    expect(store).toHaveAttribute("aria-pressed", "true");
    expect(within(details()).getByRole("heading", { name: "Order store" })).toBeInTheDocument();
  });

  it("shows an arrow's first import beside it, the others a click away, and points the arrow out on the canvas", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.click(within(canvas).getByRole("button", { name: /^HTTP API:/ }));
    const uses = within(details()).getByRole("list", { name: "Uses" });
    expect(within(uses).getByRole("button", { name: "api/routes.ts" })).toBeInTheDocument();
    expect(within(uses).queryByRole("button", { name: "api/server.ts" })).not.toBeInTheDocument();
    await user.click(within(uses).getByRole("button", { name: "Show 1 more example" }));
    expect(within(uses).getByRole("button", { name: "api/server.ts" })).toBeInTheDocument();

    await user.hover(within(uses).getByText("Found in the code: 2 imports"));
    expect(canvas.querySelector('[data-edge="api>store"] path')).toHaveAttribute("stroke", "var(--color-fg)");
    await user.unhover(within(uses).getByText("Found in the code: 2 imports"));
    expect(canvas.querySelector('[data-edge="api>store"] path')).toHaveAttribute("stroke", "var(--color-accent)");
  });

  it("says how many examples Buddy keeps when an arrow has more imports than it shows", async () => {
    const user = userEvent.setup();
    const d = makeArchitectureDiagram();
    const many = { ...d, edges: d.edges.map((e) => (e.from === "api" && e.to === "store" ? { ...e, imports: 9 } : e)) };
    open(makeFakeArchitecture({ state: architectureState({ diagram: many }) }));
    await user.click(within(await diagram()).getByRole("button", { name: /^HTTP API:/ }));
    const uses = within(details()).getByRole("list", { name: "Uses" });
    await user.click(within(uses).getByRole("button", { name: "Show 1 more example" }));
    expect(within(uses).getByText("and 7 more imports. Buddy keeps 5 examples per arrow.")).toBeInTheDocument();
  });

  it("counts what the whole map holds", async () => {
    open();
    await diagram();
    const panel = details();
    expect(within(panel).getByRole("heading", { name: "The whole map" })).toBeInTheDocument();
    const counts = within(within(panel).getByRole("list", { name: "On the map" })).getAllByRole("listitem");
    expect(counts.map((c) => c.textContent)).toEqual(["5 components", "4 arrows", "2 groups"]);
  });

  it("names each group beside its colour, with how many components it holds, outside systems included", async () => {
    open();
    await diagram();
    const groups = within(within(details()).getByRole("list", { name: "Groups" })).getAllByRole("listitem");
    expect(groups.map((g) => g.textContent)).toEqual(["Backend2", "Frontend1", "Outside the project1"]);
  });

  it("goes to the search box with /, and moves between components with the arrow keys", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.keyboard("/");
    expect(screen.getByRole("searchbox", { name: "Find a component" })).toHaveFocus();
    // the first Escape empties the box without touching the diagram
    await user.keyboard("stor{Escape}");
    expect(screen.getByRole("searchbox", { name: "Find a component" })).toHaveValue("");

    const buttons = within(canvas).getAllByRole("button");
    buttons[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(buttons[1]).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(buttons.at(-1)).toHaveFocus();
  });

  it("finds a component by name and selects it", async () => {
    const user = userEvent.setup();
    open();
    const canvas = await diagram();
    await user.type(screen.getByRole("searchbox", { name: "Find a component" }), "stor");
    await user.click(within(screen.getByRole("list", { name: "Matching components" })).getByRole("button", { name: /Order store/ }));
    expect(within(canvas).getByRole("button", { name: /^Order store/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(details()).getByRole("heading", { name: "Order store" })).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Find a component" }), "zzz");
    expect(screen.getByText("No component matches.")).toBeInTheDocument();
  });
});
