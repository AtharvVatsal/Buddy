import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";

/** The app's bar. jsdom's role table counts every <header> as a banner, page headers included, so pick ours. */
async function topBar() {
  const projectNav = await screen.findByRole("navigation", { name: "Project" });
  const bar = screen.getAllByRole("banner").find((b) => b.contains(projectNav));
  if (!bar) throw new Error("no banner holds the Project navigation");
  return bar;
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

    const banner = await topBar();
    const service = within(banner).getByRole("status");
    await waitFor(() => expect(service).toHaveAttribute("title", "Buddy service running"));
    expect(service).toHaveTextContent("Buddy service running");
  });

  it("keeps the project switcher, named for the current project", async () => {
    fakeApi([project]);
    renderApp("/overview");

    const banner = await topBar();
    expect(await within(banner).findByRole("button", { name: "Project: my-app. Switch project" })).toBeInTheDocument();
  });
});
