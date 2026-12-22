import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { DocSuggestionPreview } from "@buddy/shared";
import { fakeApi, makeMemory, project, renderApp } from "@/test/fakeApi";

const preview: DocSuggestionPreview = {
  sources: [
    { path: "CLAUDE.md", found: true, suggestions: 2, note: null },
    { path: "AGENTS.md", found: false, suggestions: 0, note: null },
    { path: "docs/adr", found: true, suggestions: 1, note: null },
  ],
  suggestions: [
    { key: "a".repeat(16), source: "CLAUDE.md", category: "restriction", title: "Safety rules", content: "Never log card numbers.", reason: "Suggested from CLAUDE.md, section “Safety rules”.", existing: null },
    { key: "b".repeat(16), source: "CLAUDE.md", category: "convention", title: "Code conventions", content: "Named exports only.", reason: "r", existing: { id: "m9", title: "Code conventions" } },
    { key: "c".repeat(16), source: "docs/adr/0001-postgres.md", category: "decision", title: "1. Use PostgreSQL", content: "Orders live in PostgreSQL.", reason: "r", existing: null },
  ],
};

const dialog = async () => within(await screen.findByRole("dialog", { name: "Suggest notes from your docs" }));

describe("suggesting notes from the project's docs", () => {
  it("is offered on an empty memory, previews what was found, and adds the chosen ones for review", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [], { docSuggestions: preview });
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "Suggest notes from your docs" }));
    const d = await dialog();

    expect(await d.findByText("Safety rules")).toBeInTheDocument();
    expect(d.getByText(/Looked in CLAUDE.md, AGENTS.md, docs\/adr/)).toBeInTheDocument();
    // grouped by source, with the category and the start of the text
    expect(d.getByRole("group", { name: "CLAUDE.md" })).toBeInTheDocument();
    expect(d.getByRole("group", { name: "docs/adr/0001-postgres.md" })).toBeInTheDocument();
    expect(d.getByText("Never log card numbers.")).toBeInTheDocument();
    // an existing title is offered but not chosen, and says why
    const dup = d.getByRole("checkbox", { name: /Code conventions/ });
    expect(dup).not.toBeChecked();
    expect(d.getByText("already in memory")).toBeInTheDocument();
    expect(d.getByRole("checkbox", { name: /Safety rules/ })).toBeChecked();

    await user.click(d.getByRole("checkbox", { name: /1\. Use PostgreSQL/ }));
    await user.click(d.getByRole("button", { name: "Add 1 for review" }));

    await waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.url.endsWith("/doc-suggestions"))?.body).toEqual({ keys: ["a".repeat(16)] }));
    // lands in the review view, where the suggestion waits for approval
    expect(await screen.findByRole("heading", { level: 1, name: /Waiting for review/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says where it looked when there is nothing to suggest", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [makeMemory()]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "Suggest from docs" }));
    const d = await dialog();
    expect(await d.findByText(/Buddy found nothing to suggest/)).toBeInTheDocument();
    expect(d.getByText(/Looked in CLAUDE.md/)).toBeInTheDocument();
    expect(d.queryByRole("button", { name: /for review/ })).not.toBeInTheDocument();
  });

  it("opens from a link (?suggest=docs), for the Overview's empty state", async () => {
    fakeApi([project], {}, [], { docSuggestions: preview });
    renderApp("/memory?suggest=docs");
    expect(await (await dialog()).findByText("Safety rules")).toBeInTheDocument();
  });

  it("is linked from the Overview while memory is empty", async () => {
    fakeApi([project]);
    renderApp("/");
    expect(await screen.findByRole("link", { name: /Suggest notes from your docs/ })).toHaveAttribute("href", "/memory?suggest=docs");
  });

  it("names a note suggested from docs as such, not as an agent's", async () => {
    fakeApi([project], {}, [makeMemory({ id: "d1", title: "Safety rules", verified: false, sourceAgent: "buddy-docs" })]);
    renderApp("/memory?m=d1");
    const margin = await screen.findByRole("complementary", { name: "Where it came from" });
    expect(within(margin).getByText("Suggested from your docs")).toBeInTheDocument();
    expect(within(margin).queryByText(/Suggested by/)).not.toBeInTheDocument();
  });
});
