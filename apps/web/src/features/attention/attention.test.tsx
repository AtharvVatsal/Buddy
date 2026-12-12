import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AttentionItem } from "@buddy/shared";
import { fakeApi, project, renderApp } from "@/test/fakeApi";

const item = (over: Partial<AttentionItem> = {}): AttentionItem => ({
  kind: "unreviewed_notes",
  tone: "warn",
  title: "2 notes from agents await your review",
  detail: "Agents never see a suggested note until you mark it as verified.",
  evidence: [{ text: "Use tabs", to: "/memory?m=m1" }],
  action: { label: "Review them", to: "/memory?review=1" },
  at: null,
  ...over,
});

const section = async () => within(await screen.findByRole("region", { name: /Needs your attention/ }));

describe("the attention list on Overview", () => {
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
    expect(await s.findByRole("heading", { name: "Needs your attention (2)" })).toBeInTheDocument();
    const rows = s.getAllByRole("listitem").filter((li) => li.parentElement?.getAttribute("data-attention") === "items");
    expect(rows[0]).toHaveTextContent("The latest test run failed");
    expect(rows[0]).toHaveTextContent("Failed"); // tone in words, not only colour
    expect(rows[0]).toHaveTextContent("2 minutes ago");
    expect(within(rows[0]!).getByRole("link", { name: "Open the session" })).toHaveAttribute("href", "/sessions?s=s1");
    expect(rows[1]).toHaveTextContent("Worth a look");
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
