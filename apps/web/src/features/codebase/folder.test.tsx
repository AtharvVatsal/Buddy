import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { completedRun, fakeApi, project, renderApp, type FakeAgents } from "@/test/fakeApi";

const open = (path: string, agentState: Partial<FakeAgents> = {}) => {
  const api = fakeApi([project], { run: completedRun }, [], agentState);
  renderApp(`/codebase?view=structure&path=${encodeURIComponent(path)}`);
  return api;
};

describe("a folder in Files and structure", () => {
  it("lists the folder's files, opens one in the inspector, and goes back to the whole project", async () => {
    const user = userEvent.setup();
    open("store");
    const folder = (await screen.findByRole("heading", { name: "store/" })).closest("section")!;
    const rows = within(within(folder).getByRole("table")).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(["FileLanguageLines", "store/db.tsTypeScript80", "store/db.test.tsTestTypeScript60"]);
    await user.click(within(folder).getByRole("button", { name: "store/db.ts" }));
    expect(await screen.findByRole("dialog", { name: "store/db.ts" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(within(folder).getByRole("button", { name: "Show all files" }));
    expect(screen.queryByRole("heading", { name: "store/" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Files and structure", selected: true })).toBeInTheDocument();
  });

  it("says when the list is cut short", async () => {
    const files = Array.from({ length: 3 }, (_, i) => ({ path: `big/f${i}.ts`, language: "TypeScript", lines: 10, size: 100, isTest: false }));
    open("big", { folders: { big: { path: "big", files, total: 900, truncated: true } } });
    expect(await screen.findByText("Showing 3 of 900 files.")).toBeInTheDocument();
  });

  it("says when a folder has no code files", async () => {
    open("docs", { folders: { docs: { path: "docs", files: [], total: 0, truncated: false } } });
    expect(await screen.findByText("No code files in this folder")).toBeInTheDocument();
  });

  it("says when the folder isn't in the index", async () => {
    open("gone");
    expect(await screen.findByText(/"gone" isn't a folder in this project's index\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all files" })).toBeInTheDocument();
  });
});
