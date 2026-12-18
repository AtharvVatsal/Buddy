import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";
import { useLayout } from "@/store/layout";

/** The app's sidebar: the region that holds the Project navigation. */
async function sidebar() {
  const projectNav = await screen.findByRole("navigation", { name: "Project" });
  const side = screen.getByRole("complementary", { name: "Sidebar" });
  expect(side).toContainElement(projectNav);
  return side;
}

describe("the sidebar", () => {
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

    const side = await sidebar();
    const service = within(side).getByRole("status");
    await waitFor(() => expect(service).toHaveAttribute("title", "Buddy service running"));
    expect(service).toHaveTextContent("Buddy service running");
  });

  it("keeps the project switcher, named for the current project", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const side = await sidebar();
    expect(await within(side).findByRole("button", { name: "Project: my-app. Switch project" })).toBeInTheDocument();
  });

  it("groups the screens under visible names", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const projectNav = await screen.findByRole("navigation", { name: "Project" });
    expect(within(projectNav).getByRole("group", { name: "Workspace" })).toHaveTextContent("OverviewSessionsMemory");
    expect(within(projectNav).getByRole("group", { name: "Intelligence" })).toHaveTextContent("CodebaseChangesHistory");
    expect(within(screen.getByRole("navigation", { name: "Application" })).getByRole("group", { name: "Configuration" })).toHaveTextContent("IntegrationsSettings");
  });

  it("collapses to icons and expands again, keeping every screen's name", async () => {
    const user = userEvent.setup();
    useLayout.setState({ sidebarCollapsed: false });
    fakeApi([project]);
    renderApp("/overview");

    const side = await sidebar();
    await user.click(within(side).getByRole("button", { name: "Collapse sidebar" }));
    const projectNav = within(side).getByRole("navigation", { name: "Project" });
    expect(within(projectNav).getByRole("link", { name: "Memory" })).toBeInTheDocument();
    expect(within(side).getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    await user.click(within(side).getByRole("button", { name: "Expand sidebar" }));
    expect(within(side).getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-expanded", "true");
  });

  it("offers a skip link past the sidebar to the screen", async () => {
    fakeApi([project]);
    renderApp("/overview");
    await sidebar();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(skip).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});
