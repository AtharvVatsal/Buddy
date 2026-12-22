import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "@buddy/shared";
import { fakeApi, json, makeMemory, project, renderApp } from "@/test/fakeApi";

const item = (over: Partial<AttentionItem> = {}): AttentionItem => ({
  kind: "unreviewed_notes",
  tone: "warn",
  title: "2 suggested notes await your review",
  detail: "Agents never see a suggested note until you mark it as verified.",
  evidence: [{ text: "Use tabs", to: "/memory?m=m1" }],
  action: { label: "Review them", to: "/memory?review=1" },
  at: null,
  fingerprint: "0123456789abcdef",
  reopened: null,
  ...over,
});

const section = async () => within(await screen.findByRole("region", { name: "Needs you" }));

describe("the attention list on Overview", () => {
  it("keeps the explanation of a finding without evidence one click away too", async () => {
    fakeApi([project], {}, [], {
      attention: {
        items: [item({ kind: "failing_test", tone: "danger", title: "Lead", detail: "Lead detail.", evidence: [] }), item({ kind: "sensitive_files", title: "Second", detail: "Why the second one matters.", evidence: [] })],
        unavailable: [],
      },
    });
    renderApp("/");
    const s = await section();
    const second = (await s.findByRole("heading", { name: "Second" })).closest("li")!;
    expect(second).not.toHaveTextContent("Why the second one matters.");
    await userEvent.setup().click(within(second).getByRole("button", { name: "Details" }));
    expect(second).toHaveTextContent("Why the second one matters.");
  });

  it("lists each item with its reason, evidence links and where to deal with it", async () => {
    fakeApi([project], {}, [], {
      attention: {
        items: [
          item({ kind: "failing_test", tone: "danger", title: "The latest test run failed", detail: "The newest command that looked like a test run failed.", evidence: [], action: { label: "Open the session", to: "/sessions?s=s1" }, at: new Date(Date.now() - 120_000).toISOString() }),
          item(),
        ],
        unavailable: [],
      },
    });
    renderApp("/");
    const s = await section();
    expect(await s.findByRole("heading", { name: "Needs you" })).toBeInTheDocument();
    expect(s.getByText("2 findings")).toBeInTheDocument();
    const rows = s.getAllByRole("listitem").filter((li) => li.parentElement?.getAttribute("data-attention") === "items");
    expect(rows[0]).toHaveTextContent("The latest test run failed");
    expect(rows[0]).toHaveTextContent("Failed"); // tone in words, not only colour
    expect(rows[0]).toHaveTextContent("2 minutes ago");
    expect(within(rows[0]!).getByRole("link", { name: "Open the session" })).toHaveAttribute("href", "/sessions?s=s1");
    expect(rows[1]).toHaveTextContent("Worth a look");
    // the lead is explained in full; the others are a title and their actions, the explanation one click away
    expect(rows[0]).toHaveTextContent("The newest command that looked like a test run failed.");
    expect(rows[1]).not.toHaveTextContent(item().detail);
    await userEvent.setup().click(within(rows[1]!).getByRole("button", { name: "Details" }));
    expect(rows[1]).toHaveTextContent(item().detail);
    expect(within(rows[1]!).getByRole("link", { name: "Use tabs" })).toHaveAttribute("href", "/memory?m=m1");
    expect(within(rows[1]!).getByRole("link", { name: "Review them" })).toHaveAttribute("href", "/memory?review=1");
  });

  it("says plainly when nothing needs attention, and what it checked", async () => {
    fakeApi([project]);
    renderApp("/");
    const s = await section();
    expect(await s.findByText("Nothing needs your attention.")).toBeInTheDocument();
    expect(s.getByText(/test runs, sensitive files, uncommitted changes, notes awaiting review/)).toBeInTheDocument();
  });

  it("names a source it couldn't read, so an empty list isn't mistaken for all-clear", async () => {
    fakeApi([project], {}, [], { attention: { items: [], unavailable: ["uncommitted changes"] } });
    renderApp("/");
    const s = await section();
    expect(await s.findByText(/Couldn't check: uncommitted changes/)).toBeInTheDocument();
    expect(s.queryByText("Nothing needs your attention.")).not.toBeInTheDocument();
  });

  it("shows an error with a retry when the list can't be loaded", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [], { attention: "error" });
    renderApp("/");
    const s = await section();
    expect(await s.findByText("Couldn't load what needs your attention.")).toBeInTheDocument();
    const before = api.calls.filter((c) => c.url.endsWith("/attention")).length;
    await user.click(s.getByRole("button", { name: "Try again" }));
    expect(api.calls.filter((c) => c.url.endsWith("/attention")).length).toBeGreaterThan(before);
  });
});

describe("dismissing an item", () => {
  const missing = item({ kind: "missing_files", title: "1 note refers to files that no longer exist", fingerprint: "aaaaaaaaaaaaaaaa", evidence: [], action: { label: "Open the first note", to: "/memory?m=m1" } });

  it("dismisses an item with a reason and keeps it findable under Dismissed", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [], { attention: { items: [item({ kind: "failing_test", tone: "danger", title: "The latest test run failed", evidence: [] }), missing], unavailable: [] } });
    renderApp("/");
    const s = await section();
    await s.findByText("1 note refers to files that no longer exist");

    await user.click(s.getByRole("button", { name: "Dismiss: 1 note refers to files that no longer exist" }));
    await user.click(s.getByRole("menuitem", { name: "Not useful" }));

    await vi.waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.url.endsWith("/attention/dismissals"))?.body).toEqual({ kind: "missing_files", fingerprint: "aaaaaaaaaaaaaaaa", reason: "not_useful" }));
    await vi.waitFor(() => expect(s.queryByText("1 note refers to files that no longer exist")).not.toBeInTheDocument());
    await user.click(s.getByRole("button", { name: "Show dismissed (1)" }));
    const dismissed = within(s.getByRole("list", { name: "Dismissed" }));
    expect(dismissed.getByText("1 note refers to files that no longer exist")).toBeInTheDocument();
    expect(dismissed.getByText(/Not useful/)).toBeInTheDocument();
  });

  it("restores a dismissed item", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [], { attention: { items: [], unavailable: [], dismissed: [{ kind: "missing_files", title: "1 note refers to files that no longer exist", reason: "handled", dismissedAt: new Date().toISOString() }] } });
    renderApp("/");
    const s = await section();
    // a dismissed item is not "nothing to look at": the list says what it hides
    expect(await s.findByText("Nothing new needs your attention.")).toBeInTheDocument();
    await user.click(s.getByRole("button", { name: "Show dismissed (1)" }));
    await user.click(within(s.getByRole("list", { name: "Dismissed" })).getByRole("button", { name: "Restore: 1 note refers to files that no longer exist" }));
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/attention/dismissals/missing_files"))).toBe(true));
  });

  it("says when an item came back because its evidence changed after you dismissed it", async () => {
    fakeApi([project], {}, [], { attention: { items: [{ ...missing, reopened: { reason: "handled", dismissedAt: new Date(Date.now() - 3_600_000).toISOString() } }], unavailable: [] } });
    renderApp("/");
    const s = await section();
    expect(await s.findByText(/Back: its evidence changed since you dismissed it/)).toBeInTheDocument();
  });
});

describe("suggested notes on the Overview", () => {
  const note = (id: string, title: string) => makeMemory({ id, title, category: "architecture", verified: false, sourceAgent: "buddy-docs" });
  const notesItem = (count: number) => item({ title: `${count} suggested notes await your review` });
  const rowOf = (s: ReturnType<typeof within>, title: string) => {
    const row = within(s.getByRole("list", { name: "Suggested notes" }))
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes(title));
    if (!row) throw new Error(`no row for ${title}`);
    return within(row);
  };

  it("leads with the first item, set as its own heading", async () => {
    fakeApi([project], {}, [note("m1", "How It Works")], { attention: { items: [notesItem(1)], unavailable: [] } });
    renderApp("/");
    const s = await section();
    expect(await s.findByRole("heading", { level: 3, name: "1 suggested notes await your review" })).toBeInTheDocument();
  });

  it("lets you verify a suggested note from the Overview", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [note("m1", "How It Works"), note("m2", "Project Structure")], { attention: { items: [notesItem(2)], unavailable: [] } });
    renderApp("/");
    const s = await section();
    const row = await vi.waitFor(() => rowOf(s, "How It Works"));
    expect(row.getByRole("link", { name: "Read" })).toHaveAttribute("href", "/memory?m=m1");
    const attentionBefore = api.calls.filter((c) => c.url.endsWith("/attention")).length;

    await user.click(row.getByRole("button", { name: "Verify" }));

    await vi.waitFor(() => expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    const patch = api.calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toMatch(/\/memories\/m1$/);
    expect(patch.body).toEqual({ verified: true });
    await vi.waitFor(() => expect(api.calls.filter((c) => c.url.endsWith("/attention")).length).toBeGreaterThan(attentionBefore));
    await vi.waitFor(() => expect(s.queryByText("How It Works")).not.toBeInTheDocument());
    expect(s.getByText("Project Structure")).toBeInTheDocument();
  });

  it("keeps the note and says why when verifying fails", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [note("m1", "How It Works")], { attention: { items: [notesItem(1)], unavailable: [] } });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH" ? Promise.resolve(json({ error: { code: "internal_error", message: "The note could not be saved" } }, 500)) : answer(input, init),
    );
    renderApp("/");
    const s = await section();
    const row = await vi.waitFor(() => rowOf(s, "How It Works"));

    await user.click(row.getByRole("button", { name: "Verify" }));

    expect(await row.findByRole("alert")).toHaveTextContent("The note could not be saved");
    expect(row.getByRole("button", { name: "Verify" })).toBeEnabled();
    expect(rowOf(s, "How It Works")).toBeTruthy();
  });

  it("shows five notes and a link to the rest", async () => {
    const seven = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((t, i) => note(`m${i + 1}`, t));
    fakeApi([project], {}, seven, { attention: { items: [notesItem(7)], unavailable: [] } });
    renderApp("/");
    const s = await section();
    await vi.waitFor(() => expect(within(s.getByRole("list", { name: "Suggested notes" })).getAllByRole("listitem")).toHaveLength(5));
    expect(s.getByRole("link", { name: "and 2 more" })).toHaveAttribute("href", "/memory?review=1");
  });

  it("has no lead when nothing needs you, and still says what it checked", async () => {
    fakeApi([project], {}, [], { attention: { items: [], unavailable: [] } });
    renderApp("/");
    const s = await section();
    expect(await s.findByText("Nothing needs your attention.")).toBeInTheDocument();
    expect(s.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "About this project" })).toBeInTheDocument();
  });

  it("still says what couldn't be read when something does need you", async () => {
    fakeApi([project], {}, [note("m1", "How It Works")], { attention: { items: [notesItem(1)], unavailable: ["git"] } });
    renderApp("/");
    const s = await section();
    expect(await s.findByText(/Couldn't check: git/)).toBeInTheDocument();
    expect(s.getByRole("heading", { level: 3, name: "1 suggested notes await your review" })).toBeInTheDocument();
  });
});
