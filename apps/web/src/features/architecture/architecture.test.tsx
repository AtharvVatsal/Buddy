import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { toMermaid } from "@buddy/shared";
import { architectureState, makeArchitectureDiagram, makeFakeArchitecture } from "@/test/fakeArchitecture";
import { completedRun, fakeApi, project, renderApp } from "@/test/fakeApi";

const open = (architecture = makeFakeArchitecture()) => {
  const api = fakeApi([project], { run: completedRun }, [], { architecture });
  renderApp("/codebase");
  return api;
};
const diagram = async () => screen.findByRole("group", { name: "Architecture diagram" });
const details = () => screen.getByRole("complementary", { name: "Diagram details" });

describe("architecture on the Codebase page", () => {
  it("opens on the architecture view, with the files and module map one tab away", async () => {
    const user = userEvent.setup();
    open();
    const tabs = await screen.findByRole("tablist", { name: "Codebase views" });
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
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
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

  it("says when the diagram can't be loaded", async () => {
    const api = fakeApi([project], { run: completedRun });
    api.agents.architecture.state = null as never; // the fake then answers with something that doesn't parse
    renderApp("/codebase");
    expect(await screen.findByText("Couldn't load the architecture diagram")).toBeInTheDocument();
  });
});
