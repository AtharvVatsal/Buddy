import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SessionDetail } from "@buddy/shared";
import { useLayout } from "@/store/layout";
import { connectedCodexStatus, connectedStatus, fakeApi, makeClaudeStatus, makeEvent, makeSession, project, renderApp, toolEvent } from "@/test/fakeApi";

const shell = (category: string, ok: boolean, exitCode: number | null, at: string) =>
  toolEvent({ name: "PowerShell", kind: "shell", ok, path: null, command: { category: category as never, exitCode } }, at);

function detailOf(session = makeSession(), events = defaultEvents()): SessionDetail {
  return { session, events, suggestedMemories: [], deliveries: [], truncated: false };
}

function defaultEvents() {
  return [
    makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
    makeEvent({ kind: "turn_start", at: "2026-10-31T09:00:02.000Z" }),
    toolEvent({ kind: "read", path: "src/auth.ts" }, "2026-10-31T09:00:05.000Z"),
    shell("test", false, 1, "2026-10-31T09:00:20.000Z"),
    toolEvent({ name: "Edit", kind: "edit", path: "src/auth.ts" }, "2026-10-31T09:00:40.000Z"),
    shell("test", true, 0, "2026-10-31T09:00:55.000Z"),
    toolEvent({ kind: "read", path: null, sensitive: true }, "2026-10-31T09:01:00.000Z"),
    makeEvent({ kind: "turn_end", at: "2026-10-31T09:01:10.000Z" }),
    makeEvent({ kind: "session_end", source: "prompt_input_exit", at: "2026-10-31T09:01:11.000Z" }),
  ];
}

const withSession = (session = makeSession(), events = defaultEvents()) => fakeApi([project], {}, [], { sessions: [session], details: { [session.id]: detailOf(session, events) } });

describe("the sessions page", () => {
  it("shows the newest session straight away, with real counts and an honest note on what is recorded", async () => {
    withSession();
    renderApp("/sessions");

    const list = await screen.findByRole("list", { name: "Sessions" });
    expect(within(list).getByText("Claude Code")).toBeInTheDocument();
    expect(within(list).getByText("14 tool calls")).toBeInTheDocument();
    expect(within(list).getByText("3 files changed")).toBeInTheDocument();
    expect(within(list).getByText("Last test command passed")).toBeInTheDocument();

    expect(await screen.findByRole("heading", { level: 2, name: "Claude Code session" })).toBeInTheDocument();
    expect(screen.getByText(/does not record prompts, commands, output or file contents/i)).toBeInTheDocument();
    expect(screen.getByText(/Buddy's reading of the command/i)).toBeInTheDocument();
  });

  it("reads the timeline as plain language, with results and nothing about prompts", async () => {
    withSession();
    renderApp("/sessions");

    const timeline = await screen.findByRole("list", { name: "Session timeline" });
    const rows = within(timeline).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows[0]).toContain("Session started");
    expect(rows[1]).toContain("New request");
    expect(rows.some((r) => r.includes("Read") && r.includes("src/auth.ts"))).toBe(true);
    expect(rows.some((r) => r.includes("Ran a test command") && r.includes("failed (exit 1)"))).toBe(true);
    expect(rows.some((r) => r.includes("Ran a test command") && r.includes("passed"))).toBe(true);
    expect(rows.some((r) => r.includes("Edited") && r.includes("src/auth.ts"))).toBe(true);
    expect(rows.some((r) => r.includes("Read a file that looks like it holds secrets"))).toBe(true);
    expect(rows.at(-1)).toContain("Session ended (exited)");
    expect(timeline.textContent).not.toMatch(/prompt text|SENTINEL/);
  });

  it("shows timeline times as the clock, or as time since the session started, and remembers the choice", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    const timeline = await screen.findByRole("list", { name: "Session timeline" });
    const times = () => within(screen.getByRole("list", { name: "Session timeline" })).getAllByRole("listitem").map((li) => li.querySelector("time")?.textContent);

    const group = screen.getByRole("group", { name: "Show times as" });
    expect(within(group).getByRole("button", { name: "Clock" })).toHaveAttribute("aria-pressed", "true");
    expect(timeline.querySelector("time")?.getAttribute("dateTime")).toBe("2026-10-31T09:00:00.000Z");

    await user.click(within(group).getByRole("button", { name: "Since start" }));
    expect(times()[0]).toBe("+0:00");
    expect(times()[3]).toBe("+0:20"); // the failed test run, 20 s in
    expect(times().at(-1)).toBe("+1:11");
    expect(useLayout.getState().timelineTimes).toBe("since");
  });

  it("moves through the session list with the arrow keys", async () => {
    const user = userEvent.setup();
    const older = makeSession({ id: "s2", startedAt: "2026-10-30T09:00:00.000Z", counts: { ...makeSession().counts, toolCalls: 3 } });
    fakeApi([project], {}, [], { sessions: [makeSession(), older], details: { s1: detailOf(), s2: detailOf(older) } });
    renderApp("/sessions");
    const list = await screen.findByRole("list", { name: "Sessions" });

    await user.click(within(list).getByText("14 tool calls"));
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(within(list).getByText("3 tool calls").closest("button")).toHaveAttribute("aria-current", "true"));
    expect(within(list).getByText("3 tool calls").closest("button")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(within(list).getByText("14 tool calls").closest("button")).toHaveAttribute("aria-current", "true"));
  });

  it("filters the timeline and shows how much is behind each filter", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    await screen.findByRole("list", { name: "Session timeline" });

    const group = screen.getByRole("group", { name: "Filter the timeline" });
    expect(within(group).getByRole("button", { name: /changes 1/i })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: /commands 2/i })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: /problems 2/i })).toBeInTheDocument(); // the failed test and the secret file

    await user.click(within(group).getByRole("button", { name: /problems/i }));
    const rows = within(screen.getByRole("list", { name: "Session timeline" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("failed (exit 1)");
    expect(rows[1]).toHaveTextContent("secrets");
  });

  it("shows test results as observed, and says when none were", async () => {
    withSession(makeSession({ lastTest: { passed: false, exitCode: 2, at: "2026-10-31T09:11:00.000Z" } }));
    const { unmount } = renderApp("/sessions");
    expect(await screen.findByText(/Last test command failed \(exit 2\)/, { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText(/1 passed, 1 failed of 2/)).toBeInTheDocument();
    unmount();

    withSession(makeSession({ lastTest: null, counts: { ...makeSession().counts, testsRun: 0, testsPassed: 0, testsFailed: 0 } }));
    renderApp("/sessions");
    expect(await screen.findByText("No test command was observed.")).toBeInTheDocument();
  });

  it("warns that a secrets-looking file was touched, without a name", async () => {
    withSession(makeSession({ touchedSensitive: true }));
    renderApp("/sessions");
    expect(await screen.findByText(/touched a file whose name looks like it holds secrets\. Buddy kept the fact, not the file name/i)).toBeInTheDocument();
  });

  it("follows a live session: new activity appears without a reload", async () => {
    const live = makeSession({ id: "live", state: "active", endedAt: null, endReason: null });
    const events = [makeEvent({ kind: "session_start", source: "startup" }), toolEvent({ kind: "read", path: "src/a.ts" })];
    const { agents } = fakeApi([project], {}, [], { sessions: [live], details: { live: detailOf(live, events) } });
    renderApp("/sessions");

    expect(await screen.findByText("Working now", { selector: "span" })).toBeInTheDocument();
    const timeline = await screen.findByRole("list", { name: "Session timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(2);

    agents.details.live = detailOf(live, [...events, toolEvent({ name: "Edit", kind: "edit", path: "src/b.ts" })]);
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Session timeline" })).getAllByRole("listitem")).toHaveLength(3), { timeout: 4000 });
    expect(screen.getByText("src/b.ts")).toBeInTheDocument();
  });

  it("selects a session from the list and via a deep link", async () => {
    const user = userEvent.setup();
    const a = makeSession({ id: "a", startedAt: "2026-10-31T10:00:00.000Z" });
    const b = makeSession({ id: "b", startedAt: "2026-10-30T10:00:00.000Z", counts: { ...makeSession().counts, toolCalls: 3 } });
    fakeApi([project], {}, [], { sessions: [a, b], details: { a: detailOf(a), b: detailOf(b, [toolEvent({ kind: "read", path: "only-in-b.ts" })]) } });
    renderApp("/sessions");

    expect(await screen.findByRole("list", { name: "Session timeline" })).toBeInTheDocument();
    expect(screen.queryByText("only-in-b.ts")).not.toBeInTheDocument();
    await user.click(within(screen.getByRole("list", { name: "Sessions" })).getByText("3 tool calls"));
    expect(await screen.findByText("only-in-b.ts")).toBeInTheDocument();
  });

  it("opens a session straight from a link, and copes with one that no longer exists", async () => {
    const a = makeSession({ id: "a" });
    fakeApi([project], {}, [], { sessions: [a], details: { a: detailOf(a) } });
    renderApp("/sessions?s=ghost");
    expect(await screen.findByRole("heading", { name: "This session no longer exists" })).toBeInTheDocument();
  });

  it("deletes a record only after confirmation", async () => {
    const user = userEvent.setup();
    const { calls, agents } = withSession();
    renderApp("/sessions");
    await user.click(await screen.findByRole("button", { name: /delete this record/i }));

    const dialog = await screen.findByRole("dialog", { name: "Delete this session record?" });
    expect(dialog).toHaveTextContent("can't be undone");
    await user.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /delete this record/i }));
    await user.click(await screen.findByRole("button", { name: "Delete record" }));
    await waitFor(() => expect(agents.sessions).toHaveLength(0));
    expect(await screen.findByRole("heading", { name: "No sessions recorded yet" })).toBeInTheDocument();
  });

  it("lists the notes the agent suggested during the session, with their review state", async () => {
    const s = makeSession();
    fakeApi([project], {}, [], {
      sessions: [s],
      details: {
        [s.id]: {
          ...detailOf(s),
          suggestedMemories: [
            { id: "m-1", title: "Run node test.js after editing", category: "convention", verified: false },
            { id: "m-2", title: "Prefer small commits", category: "convention", verified: true },
          ],
        },
      },
    });
    renderApp("/sessions");
    const section = (await screen.findByRole("heading", { name: /notes suggested in this session/i })).closest("section")!;
    expect(within(section).getByRole("link", { name: "Run node test.js after editing" })).toHaveAttribute("href", "/memory?m=m-1");
    expect(section).toHaveTextContent("waiting for your review");
    expect(section).toHaveTextContent("approved");
  });

  it("shows no suggestions section when there were none", async () => {
    withSession();
    renderApp("/sessions");
    await screen.findByRole("list", { name: "Session timeline" });
    expect(screen.queryByRole("heading", { name: /notes suggested in this session/i })).not.toBeInTheDocument();
  });

  it("flags a long session whose early events are not shown", async () => {
    const s = makeSession();
    fakeApi([project], {}, [], { sessions: [s], details: { [s.id]: { ...detailOf(s), truncated: true } } });
    renderApp("/sessions");
    expect(await screen.findByText(/only the most recent events are shown/i)).toBeInTheDocument();
  });
});

describe("when there are no sessions", () => {
  it("points a project without the integration to the wizard", async () => {
    fakeApi([project], {}, [], { claude: makeClaudeStatus() });
    renderApp("/sessions");
    expect(await screen.findByRole("heading", { name: "No sessions recorded yet" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Connect Claude Code" })).toHaveAttribute("href", "/integrations");
  });

  it("tells a connected project what to do next instead", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/sessions");
    expect(await screen.findByText(/Claude Code is connected\. Start it in this project's folder/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Connect Claude Code" })).not.toBeInTheDocument();
  });
});

describe("the agents section on the overview", () => {
  it("shows a working agent and links to its timeline", async () => {
    const live = makeSession({ id: "live", state: "active", endedAt: null, counts: { ...makeSession().counts, toolCalls: 9, filesChanged: 2, failures: 0 } });
    fakeApi([project], {}, [], { sessions: [live] });
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Latest agent session" });
    await waitFor(() => expect(within(section).getByText("Working now")).toBeInTheDocument());
    expect(section).toHaveTextContent("9 tool calls, 2 files changed");
    expect(within(section).getByRole("link", { name: /open the timeline/i })).toHaveAttribute("href", "/sessions?s=live");
  });

  it("shows the last finished session with its observed test result and problems", async () => {
    fakeApi([project], {}, [], { sessions: [makeSession({ lastTest: { passed: false, exitCode: 1, at: "2026-10-31T09:11:00.000Z" } })] });
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Latest agent session" });
    // the same state words as the Sessions page: Working now / No recent activity / Ended
    await waitFor(() => expect(section).toHaveTextContent(/Ended .* ago/));
    expect(section).not.toHaveTextContent(/finished/);
    expect(section).toHaveTextContent("Last test command failed (exit 1).");
    expect(section).toHaveTextContent("1 problem");
  });

  it("says a quiet session has had no recent activity, in the Sessions page's words", async () => {
    const quiet = makeSession({ id: "q", state: "quiet", endedAt: null, lastEventAt: new Date(Date.now() - 20 * 60_000).toISOString() });
    fakeApi([project], {}, [], { sessions: [quiet] });
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Latest agent session" });
    await waitFor(() => expect(section).toHaveTextContent("No recent activity, last event 20 minutes ago"));
    expect(section).not.toHaveTextContent(/quiet/i);
  });

  it("invites connecting when no agent has worked here", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByText(/No agent has worked in this project since Buddy started watching/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Claude Code" })).toHaveAttribute("href", "/integrations");
  });
});

describe("sessions from an agent that does not report outcomes (Codex)", () => {
  const codexSession = () =>
    makeSession({
      id: "cx1",
      agent: "codex",
      counts: { toolCalls: 3, filesRead: 0, filesChanged: 1, commands: 3, failures: 0, testsRun: 2, testsPassed: 0, testsFailed: 0, testsUnreported: 2, unreportedOutcomes: 3 },
      lastTest: { passed: null, exitCode: null, at: "2026-10-31T09:11:00.000Z" },
    });
  const codexEvents = () => [
    makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
    toolEvent({ name: "Bash", kind: "shell", ok: null, path: null, command: { category: "test", exitCode: null } }, "2026-10-31T09:00:20.000Z"),
    toolEvent({ name: "apply_patch", kind: "edit", ok: null, path: "src/a.ts" }, "2026-10-31T09:00:40.000Z"),
  ];

  it("names the agent, never claims a result, and says why", async () => {
    const s = codexSession();
    fakeApi([project], {}, [], { sessions: [s], details: { [s.id]: detailOf(s, codexEvents()) } });
    renderApp("/sessions");
    expect(await screen.findByRole("heading", { name: /Codex session/ })).toBeInTheDocument();
    expect((await screen.findAllByText(/Last test command ran, but Codex does not report whether it passed/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/0 passed, 0 failed, 2 result not reported of 2/)).toBeInTheDocument();
    expect(screen.getByText(/Codex does not tell Buddy whether a tool call succeeded, so 3 calls here have no result/)).toBeInTheDocument();
    expect(screen.queryByText("passed", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText(/failed \(exit/)).not.toBeInTheDocument();
  });

  it("does not show the unreported-outcome note for Claude Code sessions", async () => {
    withSession();
    renderApp("/sessions");
    await screen.findByRole("heading", { name: /Claude Code session/ });
    expect(screen.queryByText(/does not tell Buddy whether a tool call succeeded/)).not.toBeInTheDocument();
  });

  it("treats Codex as a connected agent on an empty Sessions page", async () => {
    fakeApi([project], {}, [], { codex: connectedCodexStatus() });
    renderApp("/sessions");
    expect(await screen.findByText(/Codex is connected\. Start it in this project's folder/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Connect Claude Code" })).not.toBeInTheDocument();
  });

  it("says so on the overview too, without colouring an unknown result", async () => {
    fakeApi([project], {}, [], { sessions: [codexSession()] });
    renderApp("/");
    expect(await screen.findByText(/Last test command ran, but Codex does not report whether it passed\./)).toBeInTheDocument();
  });
});

describe("what needs you in a session", () => {
  it("leads with a failed test run", async () => {
    withSession(makeSession({ lastTest: { passed: false, exitCode: 2, at: "2026-10-31T09:11:00.000Z" } }));
    renderApp("/sessions");
    const lead = await screen.findByRole("region", { name: "Last test command failed (exit 2)." });
    expect(lead).toHaveTextContent("Needs your attention");
    expect(lead).toHaveTextContent("1 problem reported in all.");
  });

  it("leads with reported problems when the tests did not fail", async () => {
    withSession(makeSession({ lastTest: null, counts: { ...makeSession().counts, failures: 3 } }));
    renderApp("/sessions");
    expect(await screen.findByRole("region", { name: "3 problems reported" })).toBeInTheDocument();
  });

  it("has no lead when nothing went wrong", async () => {
    withSession(makeSession({ lastTest: { passed: true, exitCode: 0, at: "2026-10-31T09:11:00.000Z" }, counts: { ...makeSession().counts, failures: 0 } }));
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Claude Code session" });
    expect(screen.queryByText("Needs your attention")).not.toBeInTheDocument();
  });
});

