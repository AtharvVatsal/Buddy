import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";

const STATEMENT =
  "Buddy doesn't edit your application code. It reads your project to build context and understand its history. When you connect an agent for “This project only”, Buddy may add or update that agent's project-level configuration file in your repository.";

describe("first run", () => {
  it("shows the welcome page when no project is registered", async () => {
    fakeApi([]);
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: /a map of your project/i })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Project" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "What you get for each project" })).getAllByRole("listitem")).toHaveLength(5);
  });

  it("says what Buddy changes in a repository, before the button that adds one", async () => {
    fakeApi([]);
    renderApp();
    const add = await screen.findByRole("button", { name: "Add project" });
    const statement = screen.getByText((_, el) => el?.tagName === "P" && el.textContent === STATEMENT);
    expect(statement.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const adding = screen.getByText(/Adding a project only reads it: nothing is written inside its repository/);
    expect(adding.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("promises nothing Buddy doesn't keep", async () => {
    fakeApi([]);
    renderApp();
    await screen.findByRole("button", { name: "Add project" });
    const page = screen.getByRole("main").textContent!;
    expect(page).not.toMatch(/never changes|stays on this computer|nothing leaves|read-only/i);
    // what does leave this computer, and what one agent registers beyond the project
    expect(page).toMatch(/Connected agents send what Buddy gives them to their own services/);
    expect(page).toMatch(/AI reasoning, if you switch it on, sends to the endpoint you choose/);
    expect(page).toMatch(/Codex keeps one MCP registration for all your projects/);
  });

  it("adds a project from the page and lands on its overview", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([]);
    renderApp();

    await user.type(await screen.findByLabelText(/project folder/i), "/work/created-app");
    await user.click(screen.getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("heading", { level: 1, name: "created" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ path: "/work/created-app" });
    // the commit rail sets a Conventional Commit's kind apart from its subject
    expect(await screen.findByText("first thing")).toBeInTheDocument();
    expect(screen.getByText("feat")).toBeInTheDocument();
  });

  it("shows the server's message beside the form and keeps what was typed when registration fails", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    renderApp();
    const folder = await screen.findByLabelText(/project folder/i);
    await user.type(folder, "/nope");
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That folder does not exist");
    expect(folder).toHaveValue("/nope");
  });

  it("disables submit until a path is entered", async () => {
    fakeApi([]);
    renderApp();
    expect(await screen.findByRole("button", { name: "Add project" })).toBeDisabled();
  });
});

describe("adding a project when the answer is lost", () => {
  async function add(fails: "lost" | "server", unreadable = false) {
    const user = userEvent.setup();
    const { agents } = fakeApi([]);
    renderApp();
    await user.type(await screen.findByLabelText(/project folder/i), "/work/created-app");
    agents.addFails = fails;
    agents.projectsError = unreadable;
    await user.click(screen.getByRole("button", { name: "Add project" }));
  }

  it("opens the project when it was added all the same", async () => {
    await add("lost");
    expect(await screen.findByRole("heading", { level: 1, name: "created" })).toBeInTheDocument();
  });

  it("says it wasn't added when it wasn't", async () => {
    await add("server");
    expect(await screen.findByRole("alert")).toHaveTextContent("The project wasn't added. Try again.");
  });

  it("says it isn't known when the projects can't be read", async () => {
    await add("lost", true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Buddy didn't answer, so it isn't known whether the project was added.");
  });
});

describe("adding another project", () => {
  it("uses the dialog, with the same promise about adding only", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/overview");
    await user.click(await screen.findByRole("button", { name: /switch project/i }));
    await user.click(await screen.findByRole("menuitem", { name: /add project/i }));
    const dialog = await screen.findByRole("dialog", { name: "Add a project" });
    expect(dialog).toHaveTextContent("Adding a project only reads it: nothing is written inside its repository.");
    await user.type(within(dialog).getByLabelText(/project folder/i), "/nope");
    await user.click(within(dialog).getByRole("button", { name: "Add project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("That folder does not exist");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("with a registered project", () => {
  it("shows live repository data and the project in the switcher", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByRole("heading", { level: 1, name: "my-app" })).toBeInTheDocument();
    expect(await screen.findByText("1 modified")).toBeInTheDocument();
    // the branch shows on the Overview and on the sidebar's project card
    expect(screen.getAllByText("main").length).toBeGreaterThan(0);
    expect(await screen.findByText("Buddy service running")).toBeInTheDocument();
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
