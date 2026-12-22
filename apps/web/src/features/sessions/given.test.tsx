import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ContextDelivery, SessionDetail } from "@buddy/shared";
import { fakeApi, makeMemory, makeSession, project, renderApp } from "@/test/fakeApi";

const delivery = (over: Partial<ContextDelivery> = {}): ContextDelivery => ({
  id: "d1",
  at: "2026-10-31T09:00:01.000Z",
  agent: "claude-code",
  channel: "briefing",
  noteCount: 2,
  notes: [
    { id: "m1", title: "Never charge twice", category: "restriction" },
    { id: "m2", title: "Use Stripe", category: "decision" },
  ],
  ...over,
});

const withDeliveries = (deliveries: ContextDelivery[], agent = "claude-code") => {
  const session = makeSession({ agent });
  const detail: SessionDetail = { session, events: [], suggestedMemories: [], deliveries, truncated: false };
  return fakeApi([project], {}, [], { sessions: [session], details: { [session.id]: detail } });
};
const given = async () => within(await screen.findByRole("region", { name: "Context Buddy gave this session" }));

describe("the context a session was given", () => {
  it("lists each hand-over in order with how, how many, and links to the notes", async () => {
    withDeliveries([
      delivery(),
      delivery({ id: "d2", at: "2026-10-31T09:03:00.000Z", channel: "context", noteCount: 3, notes: [{ id: "m3", title: "Tabs", category: "convention" }] }),
      delivery({ id: "d3", at: "2026-10-31T09:04:00.000Z", channel: "search", noteCount: 0, notes: [] }),
    ]);
    renderApp("/sessions");
    const g = await given();
    const items = g.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toMatch(/Briefing at session start · 2 notes/);
    expect(items[1]).toMatch(/Asked for context \(buddy_get_context\) · 3 notes \(2 deleted since\)/);
    expect(items[2]).toMatch(/Searched notes · no notes matched/);
    expect(g.getByRole("link", { name: "Never charge twice" })).toHaveAttribute("href", "/memory?m=m1");
    // given, never "used": Buddy can't see what the model did with it
    expect(g.queryByText(/\bused\b/i)).not.toBeInTheDocument();
  });

  it("says so plainly when a Claude Code session was given nothing", async () => {
    withDeliveries([]);
    renderApp("/sessions");
    expect((await given()).getByText(/Nothing: there was no briefing at the start, and the agent didn't ask Buddy for notes/)).toBeInTheDocument();
  });

  it("explains that only the briefing can be shown for Codex", async () => {
    withDeliveries([delivery({ agent: "codex" })], "codex");
    renderApp("/sessions");
    const g = await given();
    expect(g.getByText(/Briefing at session start/)).toBeInTheDocument();
    expect(g.getByText(/Codex doesn't tell Buddy's MCP server which session a request comes from/)).toBeInTheDocument();
  });
});

describe("on the Memory page", () => {
  const notes = [
    makeMemory({ id: "m1", title: "Never charge twice", category: "restriction", givenToAgents: { count: 3, lastAt: new Date(Date.now() - 2 * 3600_000).toISOString() } }),
    makeMemory({ id: "m2", title: "Tabs not spaces", category: "convention", updatedAt: "2026-10-31T10:00:00.000Z" }),
    makeMemory({ id: "m3", title: "Use Stripe", pinned: true }),
    makeMemory({ id: "m4", title: "Agent idea", verified: false, sourceAgent: "claude-code" }),
  ];

  it("each note says how often it was given, or why it hasn't been yet", async () => {
    fakeApi([project], {}, notes);
    renderApp("/memory?m=m1");
    expect(await screen.findByText(/Given to agents 3 times, most recently 2 hours ago/)).toBeInTheDocument();
  });

  it("an ordinary note that was never given suggests how it could be; a pinned one says the briefing carries it", async () => {
    fakeApi([project], {}, notes);
    const { unmount } = renderApp("/memory?m=m2");
    expect(await screen.findByText(/Not given to an agent yet\. Pinned notes go into the session briefing/)).toBeInTheDocument();
    unmount();
    renderApp("/memory?m=m3");
    expect(await screen.findByText(/Restrictions and pinned notes go into the session briefing while briefings are on/)).toBeInTheDocument();
  });

  it("says nothing about agents for a suggestion still waiting for review", async () => {
    fakeApi([project], {}, notes);
    renderApp("/memory?m=m4");
    expect(await screen.findByRole("heading", { name: "Agent idea" })).toBeInTheDocument();
    expect(screen.queryByText(/given to an agent/i)).not.toBeInTheDocument();
  });

  it("filters to the notes no agent has been given, with a count, and from a link", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, notes);
    renderApp("/memory");
    const toggle = await screen.findByRole("button", { name: /Not given to agents yet/ });
    await waitFor(() => expect(toggle).toHaveTextContent("2")); // m2 and m3: active, reviewed, never given
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.queryByText("Never charge twice")).not.toBeInTheDocument());
    expect(screen.getByText("Tabs not spaces")).toBeInTheDocument();
    expect(api.calls.some((c) => c.url.includes("given=never"))).toBe(true);
  });

  it("opens with the filter on from /memory?given=never", async () => {
    fakeApi([project], {}, notes);
    renderApp("/memory?given=never");
    expect(await screen.findByRole("button", { name: /Not given to agents yet/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("on the Overview", () => {
  it("counts what reached agents this week and flags Claude Code sessions that got nothing", async () => {
    fakeApi([project], {}, [makeMemory({ id: "m1", title: "Never charge twice" })], { sessions: [makeSession()], deliverySummary: { days: 7, deliveries: 5, notesGiven: 4, claudeSessions: 3, claudeSessionsWithoutContext: 1 } });
    renderApp("/");
    const given = await screen.findByRole("region", { name: "Notes given to agents" });
    await waitFor(() => expect(given).toHaveTextContent(/4\s*notes given to agents in 5 hand-overs in the last 7 days\./));
    expect(within(given).getByText(/1 of 3 Claude Code sessions got none\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Notes no agent has been given" })).toHaveAttribute("href", "/memory?given=never");
  });

  it("says when nothing was given", async () => {
    fakeApi([project], {}, [], { sessions: [makeSession()] });
    renderApp("/");
    const given = await screen.findByRole("region", { name: "Notes given to agents" });
    await waitFor(() => expect(given).toHaveTextContent(/0\s*notes given to agents in the last 7 days\./));
    // nothing to review behind the link: there are no notes at all
    expect(given).toHaveTextContent("No notes to give yet.");
    expect(within(given).queryByRole("link", { name: "Notes no agent has been given" })).not.toBeInTheDocument();
  });

  it("offers the never-given notes only when there are some", async () => {
    fakeApi([project], {}, [makeMemory({ id: "m1", givenToAgents: { count: 2, lastAt: new Date().toISOString() } })], { sessions: [makeSession()] });
    renderApp("/");
    const given = await screen.findByRole("region", { name: "Notes given to agents" });
    await waitFor(() => expect(given).toHaveTextContent("Every verified, active note has reached an agent at least once."));
    expect(within(given).queryByRole("link", { name: "Notes no agent has been given" })).not.toBeInTheDocument();
  });
});
