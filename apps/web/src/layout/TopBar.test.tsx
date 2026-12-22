import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { connectedStatus, fakeApi, project, renderApp } from "@/test/fakeApi";

/** The app's top bar: the header that holds the Project navigation. */
async function topBar() {
  const projectNav = await screen.findByRole("navigation", { name: "Project" });
  // the page may hold other headers; the top bar is the one around the Project navigation
  const bar = projectNav.closest("header");
  expect(bar).not.toBeNull();
  return bar as HTMLElement;
}

describe("the top bar", () => {
  it("lists the project's screens in order, then the application's", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const projectNav = await screen.findByRole("navigation", { name: "Project" });
    expect(within(projectNav).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Overview",
      "Sessions",
      "Memory",
      "Codebase",
      "Changes",
      "History",
    ]);
    const appNav = screen.getByRole("navigation", { name: "Application" });
    expect(within(appNav).getAllByRole("link").map((l) => l.textContent)).toEqual(["Integrations", "Settings"]);
  });

  it("marks the screen you are on", async () => {
    fakeApi([project]);
    renderApp("/memory");

    const projectNav = await screen.findByRole("navigation", { name: "Project" });
    expect(within(projectNav).getByRole("link", { name: "Memory" })).toHaveAttribute("aria-current", "page");
    expect(within(projectNav).getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("says whether the Buddy service is running", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const bar = await topBar();
    const service = within(bar).getByRole("status");
    await waitFor(() => expect(service).toHaveAttribute("title", "Buddy service running"));
    expect(service).toHaveTextContent("Buddy service running");
  });

  it("keeps Buddy's own service apart from the agents' connections, in words", async () => {
    const on = connectedStatus();
    fakeApi([project], {}, [], { claude: { ...on, hooks: { ...on.hooks, project: { ...on.hooks.project, state: "outdated" } } } });
    renderApp("/integrations");
    const bar = await topBar();
    // the server's summary says connected; the checks don't
    const link = await within(bar).findByRole("link", { name: /Integrations.*Agents: Claude Code needs attention, Codex not connected/ });
    expect(link).toHaveAttribute("title", "Agents: Claude Code needs attention, Codex not connected");
    const service = within(bar).getByRole("status");
    await waitFor(() => expect(service).toHaveAttribute("title", "Buddy service running"));
    expect(service).not.toHaveTextContent(/agent/i);
  });

  it("keeps the project switcher, named for the current project", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const bar = await topBar();
    expect(await within(bar).findByRole("button", { name: "Project: my-app. Switch project" })).toBeInTheDocument();
  });

  it("opens every destination in a sheet on narrow screens, and closes it on navigation", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/overview");

    const bar = await topBar();
    await user.click(within(bar).getByRole("button", { name: "Open navigation" }));
    const sheet = await screen.findByRole("dialog", { name: "Navigation" });
    const pages = within(sheet).getByRole("navigation", { name: "Pages" });
    expect(within(pages).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Overview",
      "Sessions",
      "Memory",
      "Codebase",
      "Changes",
      "History",
      "Integrations",
      "Settings",
    ]);
    expect(within(sheet).getByRole("button", { name: "Project: my-app. Switch project" })).toBeInTheDocument();
    await user.click(within(pages).getByRole("link", { name: "History" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Navigation" })).not.toBeInTheDocument());
  });

  it("offers a skip link past the bar to the screen", async () => {
    fakeApi([project]);
    renderApp("/overview");
    await topBar();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(skip).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});
