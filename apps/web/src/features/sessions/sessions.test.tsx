import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SessionDetail, SessionSummary } from "@buddy/shared";
import { useLayout } from "@/store/layout";
import { connectedCodexStatus, connectedStatus, fakeApi, makeClaudeStatus, makeEvent, makeMemory, makeSession, project, renderApp, toolEvent } from "@/test/fakeApi";

const shell = (category: string, ok: boolean | null, exitCode: number | null, at: string) =>
  toolEvent({ name: ok === null ? "Bash" : "PowerShell", kind: "shell", ok, path: null, command: { category: category as never, exitCode } }, at);

function detailOf(session = makeSession(), events = defaultEvents(), extra: Partial<SessionDetail> = {}): SessionDetail {
  return { session, events, suggestedMemories: [], deliveries: [], truncated: false, ...extra };
}

function defaultEvents() {
  return [
    makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
    makeEvent({ kind: "turn_start", at: "2026-10-31T09:00:02.000Z" }),
    toolEvent({ kind: "read", path: "src/auth.ts" }, "2026-10-31T09:00:05.000Z"),
    shell("test", false, 1, "2026-10-31T09:00:20.000Z"),
    toolEvent({ name: "Edit", kind: "edit", path: "src/auth.ts" }, "2026-10-31T09:00:40.000Z"),
    shell("test", true, null, "2026-10-31T09:00:55.000Z"),
    toolEvent({ kind: "read", path: null, sensitive: true }, "2026-10-31T09:01:00.000Z"),
    makeEvent({ kind: "turn_end", at: "2026-10-31T09:01:10.000Z" }),
    makeEvent({ kind: "session_end", source: "prompt_input_exit", at: "2026-10-31T09:01:11.000Z" }),
  ];
}

const withSession = (session = makeSession(), events = defaultEvents(), extra: Partial<SessionDetail> = {}, more: Parameters<typeof fakeApi>[3] = {}) =>
  fakeApi([project], {}, [], { sessions: [session], details: { [session.id]: detailOf(session, events, extra) }, ...more });

const index = () => screen.findByRole("list", { name: "Sessions" });
const timeline = () => screen.findByRole("list", { name: "Session timeline" });
const inspector = () => screen.findByRole("complementary", { name: "Session details" });
const rows = async () => within(await timeline()).getAllByRole("button").filter((b) => b.hasAttribute("data-row"));
const row = async (text: RegExp) => (await rows()).find((b) => text.test(b.textContent ?? ""))!;

describe("the session index", () => {
  it("lists sessions by day with the agent, start time, state and the outcome that matters", async () => {
    withSession(makeSession({ lastTest: { passed: false, exitCode: 1, at: "2026-10-31T09:11:00.000Z" } }));
    renderApp("/sessions");
    const list = await index();
    const entry = within(list).getByRole("button", { name: /Claude Code/ });
    expect(entry).toHaveTextContent("Ended");
    expect(entry).toHaveTextContent("Test command failed (exit 1)");
    expect(entry).toHaveTextContent("14 tool calls");
    expect(entry).toHaveTextContent("3 files changed");
    expect(screen.getByRole("heading", { level: 2, name: /Oct/ })).toBeInTheDocument();
  });

  it("says a test result wasn't reported rather than calling it passed", async () => {
    withSession(makeSession({ agent: "codex", lastTest: { passed: null, exitCode: null, at: "2026-10-31T09:11:00.000Z" } }));
    renderApp("/sessions");
    const entry = within(await index()).getByRole("button", { name: /Codex/ });
    expect(entry).toHaveTextContent("Test result not reported");
    expect(entry).not.toHaveTextContent(/passed/);
  });

  it("filters by agent, in place", async () => {
    const user = userEvent.setup();
    const cc = makeSession({ id: "cc" });
    const cx = makeSession({ id: "cx", agent: "codex", startedAt: "2026-10-30T09:00:00.000Z" });
    fakeApi([project], {}, [], { sessions: [cc, cx], details: { cc: detailOf(cc), cx: detailOf(cx) } });
    renderApp("/sessions");
    const list = await index();
    const agents = screen.getByRole("group", { name: "Agent" });
    await user.click(within(agents).getByRole("button", { name: /Codex/ }));
    expect(within(agents).getByRole("button", { name: /Codex/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(list).queryByRole("button", { name: /Claude Code/ })).not.toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /Codex/ })).toBeInTheDocument();
  });

  it("finds sessions by a file they touched, and says which file matched", async () => {
    const user = userEvent.setup();
    const a = makeSession({ id: "a" });
    const b = makeSession({ id: "b", startedAt: "2026-10-30T09:00:00.000Z" });
    fakeApi([project], {}, [], {
      sessions: [a, b],
      details: { a: detailOf(a), b: detailOf(b, [toolEvent({ name: "Edit", kind: "edit", path: "src/billing/invoice.ts" })]) },
    });
    renderApp("/sessions");
    const list = await index();
    await user.type(screen.getByRole("searchbox", { name: "Find sessions by agent or file" }), "invoice");
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(1));
    expect(within(list).getByRole("button")).toHaveTextContent("touched src/billing/invoice.ts");
    await user.clear(screen.getByRole("searchbox", { name: "Find sessions by agent or file" }));
    await user.type(screen.getByRole("searchbox", { name: "Find sessions by agent or file" }), "zebra");
    expect(await screen.findByText(/No session matches “zebra”/)).toBeInTheDocument();
  });

  it("focuses search with /, clears it with Escape, and moves through sessions with the arrow keys", async () => {
    const user = userEvent.setup();
    const older = makeSession({ id: "s2", startedAt: "2026-10-30T09:00:00.000Z", counts: { ...makeSession().counts, toolCalls: 3 } });
    fakeApi([project], {}, [], { sessions: [makeSession(), older], details: { s1: detailOf(), s2: detailOf(older) } });
    renderApp("/sessions");
    const list = await index();
    await user.keyboard("/");
    const search = screen.getByRole("searchbox", { name: "Find sessions by agent or file" });
    expect(search).toHaveFocus();
    await user.type(search, "cod");
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");

    const first = within(list).getByText("14 tool calls", { exact: false }).closest("button")!;
    first.focus();
    await user.keyboard("{ArrowDown}");
    const second = within(list).getByText("3 tool calls", { exact: false }).closest("button")!;
    await waitFor(() => expect(second).toHaveAttribute("aria-current", "true"));
    expect(second).toHaveFocus();
  });

  it("says when recording is paused, and when no agent is connected", async () => {
    withSession(makeSession(), defaultEvents(), {}, { settings: { privacy: { recordSessions: false, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } } });
    const { unmount } = renderApp("/sessions");
    expect(await screen.findByText(/Recording is paused/)).toBeInTheDocument();
    unmount();
    withSession(makeSession(), defaultEvents(), {}, { claude: makeClaudeStatus(), codex: makeClaudeStatus() });
    renderApp("/sessions");
    expect(await screen.findByText(/No agent is connected, so new sessions won't appear/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect one" })).toHaveAttribute("href", "/integrations");
  });
});

describe("a session's timeline", () => {
  it("opens the newest session with its state in Buddy's words", async () => {
    withSession(makeSession({ state: "quiet", endedAt: null, endReason: null }));
    renderApp("/sessions");
    expect(await screen.findByRole("heading", { level: 2, name: "Claude Code session" })).toBeInTheDocument();
    const article = screen.getByRole("article", { name: "Claude Code session" });
    expect(within(article).getByText(/No recent activity: /)).toHaveTextContent(/may still be open/);
    expect(article).not.toHaveTextContent(/Ended/);
  });

  it("reads the events in order, each kind in plain words, with results as reported", async () => {
    withSession();
    renderApp("/sessions");
    const texts = (await rows()).map((b) => b.textContent ?? "");
    expect(texts[0]).toContain("Session started");
    expect(texts[1]).toContain("New request");
    expect(texts.some((t) => t.includes("Read") && t.includes("src/auth.ts"))).toBe(true);
    expect(texts.some((t) => t.includes("Ran a test command") && t.includes("failed (exit 1)"))).toBe(true);
    expect(texts.some((t) => t.includes("Ran a test command") && t.includes("passed"))).toBe(true);
    expect(texts.some((t) => t.includes("Edited") && t.includes("src/auth.ts"))).toBe(true);
    expect(texts.some((t) => t.includes("Read a file that looks like it holds secrets"))).toBe(true);
    expect(texts.at(-1)).toContain("Session ended (exited)");
  });

  it("never invents an end: a quiet session's timeline stops at its last event", async () => {
    const quiet = makeSession({ state: "quiet", endedAt: null, endReason: null });
    withSession(quiet, defaultEvents().slice(0, 5));
    renderApp("/sessions");
    const texts = (await rows()).map((b) => b.textContent ?? "");
    expect(texts.some((t) => /Session ended/.test(t))).toBe(false);
    expect(await timeline()).toHaveTextContent(/No end has been reported/);
  });

  it("shows times as the clock or as elapsed time, and remembers the choice", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    const list = await timeline();
    const group = screen.getByRole("group", { name: "Show times as" });
    expect(within(group).getByRole("button", { name: "Clock" })).toHaveAttribute("aria-pressed", "true");
    expect(list.querySelector("time")?.getAttribute("dateTime")).toBe("2026-10-31T09:00:00.000Z");
    await user.click(within(group).getByRole("button", { name: "Elapsed" }));
    const times = [...(await timeline()).querySelectorAll("time")].map((t) => t.textContent);
    expect(times[0]).toBe("+0:00");
    expect(times[3]).toBe("+0:20");
    expect(times.at(-1)).toBe("+1:11");
    expect(useLayout.getState().timelineTimes).toBe("since");
  });

  it("filters to files, commands and tests, or reported problems, with counts", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    await timeline();
    const group = screen.getByRole("group", { name: "Filter the timeline" });
    expect(within(group).getByRole("button", { name: /files 3/i })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: /commands and tests 2/i })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: /problems 1/i })).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: /problems/i }));
    const shown = await rows();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent("failed (exit 1)");
  });

  it("opens an event in place, saying who established each fact, and closes it with Escape", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    const failed = await row(/failed \(exit 1\)/);
    await user.click(failed);
    expect(failed).toHaveAttribute("aria-expanded", "true");
    const details = screen.getByRole("region", { name: /Ran a test command/ });
    expect(details).toHaveTextContent("PowerShell");
    expect(details).toHaveTextContent(/Buddy's reading of the command's name/);
    expect(details).toHaveTextContent(/Claude Code reported a failure with exit code 1/);
    expect(details).toHaveTextContent(/isn't recorded/);
    await user.keyboard("{Escape}");
    expect(failed).toHaveAttribute("aria-expanded", "false");
    expect(failed).toHaveFocus();
  });

  it("moves from event to event with the arrow keys", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    const all = await rows();
    all[0]!.focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(all[1]).toHaveFocus());
    expect(all[1]).toHaveAttribute("aria-expanded", "true");
  });

  it("places Buddy's briefing and the notes the agent suggested on the timeline, as Buddy's records", async () => {
    const s = makeSession();
    fakeApi([project], {}, [makeMemory({ id: "m-1", title: "Run node test.js after editing", verified: false, sourceAgent: "claude-code", createdAt: "2026-10-31T09:00:30.000Z" })], {
      sessions: [s],
      details: {
        [s.id]: detailOf(s, defaultEvents(), {
          deliveries: [{ id: "d1", at: "2026-10-31T09:00:01.000Z", agent: "claude-code", channel: "briefing", noteCount: 2, notes: [{ id: "m-9", title: "Never charge twice", category: "restriction" }] }],
          suggestedMemories: [{ id: "m-1", title: "Run node test.js after editing", category: "convention", verified: false }],
        }),
      },
    });
    renderApp("/sessions");
    await waitFor(async () => expect((await rows()).map((b) => b.textContent).join("|")).toMatch(/Suggested a note/));
    const texts = (await rows()).map((b) => b.textContent ?? "");
    const given = texts.findIndex((t) => /Buddy gave the session briefing/.test(t));
    const note = texts.findIndex((t) => /Suggested a note/.test(t));
    expect(given).toBe(1); // 09:00:01, right after the start
    expect(note).toBeGreaterThan(texts.findIndex((t) => t.includes("Read") && t.includes("src/auth.ts")));
    expect(screen.getAllByRole("link", { name: "Run node test.js after editing" })[0]).toHaveAttribute("href", "/memory?m=m-1");
  });

  it("follows a live session: new activity appears without a reload", async () => {
    const live = makeSession({ id: "live", state: "active", endedAt: null, endReason: null });
    const events = [makeEvent({ kind: "session_start", source: "startup" }), toolEvent({ kind: "read", path: "src/a.ts" })];
    const { agents } = fakeApi([project], {}, [], { sessions: [live], details: { live: detailOf(live, events) } });
    renderApp("/sessions");
    expect(await rows()).toHaveLength(2);
    agents.details.live = detailOf(live, [...events, toolEvent({ name: "Edit", kind: "edit", path: "src/b.ts" })]);
    await waitFor(async () => expect(await rows()).toHaveLength(3), { timeout: 4000 });
  });

  it("flags a long session whose early events are not shown", async () => {
    withSession(makeSession(), defaultEvents(), { truncated: true });
    renderApp("/sessions");
    expect(await screen.findByText(/only the most recent 2,000 events are shown/i)).toBeInTheDocument();
  });

  it("says so when a session recorded nothing but its start", async () => {
    withSession(makeSession({ state: "quiet", endedAt: null, counts: { ...makeSession().counts, toolCalls: 0, filesChanged: 0, filesRead: 0, commands: 0, failures: 0, testsRun: 0, testsPassed: 0, testsFailed: 0 }, lastTest: null }), [makeEvent({ kind: "session_start", source: "startup" })]);
    renderApp("/sessions");
    expect(await screen.findByText(/No tool calls were recorded in this session/)).toBeInTheDocument();
  });

  it("leads with a failed test command only when the recorded result is a failure", async () => {
    withSession(makeSession({ lastTest: { passed: false, exitCode: 2, at: "2026-10-31T09:11:00.000Z" } }));
    const { unmount } = renderApp("/sessions");
    expect(await screen.findByRole("region", { name: "Last test command failed (exit 2)." })).toBeInTheDocument();
    unmount();
    withSession(makeSession({ agent: "codex", lastTest: { passed: null, exitCode: null, at: "2026-10-31T09:11:00.000Z" }, counts: { ...makeSession().counts, failures: 0 } }));
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Codex session" });
    expect(screen.queryByRole("region", { name: /failed/ })).not.toBeInTheDocument();
  });
});

describe("duration wording follows the session's state", () => {
  const places = async () => {
    const indexRow = within(await index()).getAllByRole("button")[0]!;
    const heading = (await screen.findByRole("article")).querySelector("header")!;
    const summary = within(await inspector()).getByRole("heading", { name: "Summary" }).closest("section")!;
    const term = (label: string) => within(summary).getByText(label, { selector: "dt" }).nextElementSibling;
    return { indexRow, heading, summary, term };
  };

  it("Working now: active for", async () => {
    withSession(makeSession({ state: "active", endedAt: null, endReason: null, durationSeconds: 300 }));
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Claude Code session" });
    const { indexRow, heading, term } = await places();
    expect(indexRow).toHaveTextContent(/active for 5 min/i);
    expect(heading).toHaveTextContent(/active for 5 min/i);
    expect(term("Active for")).toHaveTextContent("5 min");
  });

  it("No recent activity (a quiet Codex session): only the span of what was recorded, never active for", async () => {
    withSession(makeSession({ id: "cxq", agent: "codex", state: "quiet", endedAt: null, endReason: null, durationSeconds: 130, lastTest: null }), [
      makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
      shell("test", null, null, "2026-10-31T09:02:10.000Z"),
    ]);
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Codex session" });
    const { indexRow, heading, summary, term } = await places();
    expect(indexRow).toHaveTextContent(/recorded activity spanned 2 min/i);
    expect(heading).toHaveTextContent(/recorded activity spanned 2 min/i);
    expect(term("Recorded activity spanned")).toHaveTextContent("2 min");
    for (const el of [indexRow, heading, summary]) expect(el).not.toHaveTextContent(/active for|lasted/i);
  });

  it("Ended: lasted", async () => {
    withSession(makeSession({ durationSeconds: 720 }));
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Claude Code session" });
    const { indexRow, heading, term } = await places();
    expect(indexRow).toHaveTextContent(/lasted 12 min/i);
    expect(heading).toHaveTextContent(/lasted 12 min/i);
    expect(term("Lasted")).toHaveTextContent("12 min");
  });

  it("only a start: the duration isn't established, and 0 s is never shown", async () => {
    const none = { toolCalls: 0, filesRead: 0, filesChanged: 0, commands: 0, failures: 0, testsRun: 0, testsPassed: 0, testsFailed: 0, testsUnreported: 0, unreportedOutcomes: 0 };
    withSession(makeSession({ state: "quiet", endedAt: null, endReason: null, durationSeconds: 0, lastEventAt: "2026-10-31T09:00:00.000Z", lastTest: null, counts: none }), [
      makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
    ]);
    renderApp("/sessions");
    await screen.findByRole("heading", { level: 2, name: "Claude Code session" });
    const { indexRow, heading, summary, term } = await places();
    expect(indexRow).toHaveTextContent(/duration not established/i);
    expect(heading).toHaveTextContent(/duration not established/i);
    expect(term("Duration")).toHaveTextContent("Not established: only the session's start was recorded");
    for (const el of [indexRow, heading, summary]) expect(el).not.toHaveTextContent(/\b0 s\b|active for|spanned|lasted/i);
  });
});

describe("the session inspector", () => {
  it("has the summary, what Buddy gave, files, commands and tests, notes and limitations", async () => {
    withSession();
    renderApp("/sessions");
    const aside = await inspector();
    for (const name of ["Summary", "What Buddy gave the agent", "Files touched", "Commands and tests", "Notes suggested", "Recording limitations"]) {
      expect(within(aside).getByRole("heading", { name })).toBeInTheDocument();
    }
    // a count of calls: Buddy keeps no name, so it can't tell whether two calls were on the same file
    expect(aside).toHaveTextContent(/a file whose name looks like it holds secrets \(1 call\)/);
    expect(aside).toHaveTextContent(/Test commands\s*2/);
    expect(aside).toHaveTextContent(/1 passed, 1 failed/);
    expect(within(aside).getByRole("heading", { name: "Recording limitations" }).closest("section")).toHaveTextContent(/prompts/);
  });

  it("shows a Codex session's unknowns as not reported, never as zero or success", async () => {
    const s = makeSession({
      id: "cx1",
      agent: "codex",
      counts: { toolCalls: 3, filesRead: 0, filesChanged: 1, commands: 2, failures: 0, testsRun: 2, testsPassed: 0, testsFailed: 0, testsUnreported: 2, unreportedOutcomes: 3 },
      lastTest: { passed: null, exitCode: null, at: "2026-10-31T09:11:00.000Z" },
    });
    withSession(s, [
      makeEvent({ kind: "session_start", source: "startup", at: "2026-10-31T09:00:00.000Z" }),
      shell("test", null, null, "2026-10-31T09:00:20.000Z"),
      shell("test", null, null, "2026-10-31T09:00:30.000Z"),
      toolEvent({ name: "apply_patch", kind: "edit", ok: null, path: "src/a.ts" }, "2026-10-31T09:00:40.000Z"),
    ]);
    renderApp("/sessions");
    const aside = await inspector();
    expect(within(aside).getByText("Problems reported").nextElementSibling).toHaveTextContent("Not reported");
    expect(aside).toHaveTextContent(/2 results not reported/);
    expect(aside).toHaveTextContent(/3 tool calls have no outcome/);
    const texts = (await rows()).map((b) => b.textContent ?? "");
    expect(texts.filter((t) => t.includes("Ran a test command")).every((t) => t.includes("result not reported"))).toBe(true);
    expect(texts.join(" ")).not.toMatch(/passed|succeeded|failed/);
    // no outcome was reported at all, so a Problems filter could only ever be empty: it says why instead of "0"
    const group = screen.getByRole("group", { name: "Filter the timeline" });
    expect(within(group).queryByRole("button", { name: /problems/i })).not.toBeInTheDocument();
    expect(group).toHaveTextContent("Problems not reported");
  });

  it("opens a file from the timeline: this session's work on it, what the index knows, and a way into Codebase", async () => {
    const user = userEvent.setup();
    withSession();
    renderApp("/sessions");
    await timeline();
    await user.click(screen.getAllByRole("button", { name: "src/auth.ts" })[0]!);
    const file = await screen.findByRole("region", { name: "src/auth.ts" });
    expect(file).toHaveTextContent(/Changed once, read once in this session/);
    await waitFor(() => expect(file).toHaveTextContent("TypeScript"));
    expect(file).toHaveTextContent("120 lines");
    expect(file).toHaveTextContent(/Imported by 1 file/);
    expect(within(file).getByRole("link", { name: /Open its folder in Codebase/ })).toHaveAttribute("href", "/codebase?view=structure&path=src");
    await user.click(within(file).getByRole("button", { name: "Close file" }));
    expect(screen.queryByRole("region", { name: "src/auth.ts" })).not.toBeInTheDocument();
  });

  it("says when a touched file isn't in the index", async () => {
    const user = userEvent.setup();
    withSession(makeSession(), [toolEvent({ name: "Edit", kind: "edit", path: "src/gone.ts" })]);
    renderApp("/sessions");
    await timeline();
    await user.click(screen.getAllByRole("button", { name: "src/gone.ts" })[0]!);
    const file = await screen.findByRole("region", { name: "src/gone.ts" });
    expect(await within(file).findByText(/isn't in the latest index/)).toBeInTheDocument();
  });

  it("lists the notes the agent suggested, with their review state", async () => {
    withSession(makeSession(), defaultEvents(), {
      suggestedMemories: [
        { id: "m-1", title: "Run node test.js after editing", category: "convention", verified: false },
        { id: "m-2", title: "Prefer small commits", category: "convention", verified: true },
      ],
    });
    renderApp("/sessions");
    const section = within(await inspector()).getByRole("heading", { name: "Notes suggested" }).closest("section")!;
    expect(within(section).getByRole("link", { name: "Run node test.js after editing" })).toHaveAttribute("href", "/memory?m=m-1");
    expect(section).toHaveTextContent("Waiting for review");
    expect(section).toHaveTextContent("Approved");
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
});

describe("links and missing sessions", () => {
  it("opens a session from a link", async () => {
    const a = makeSession({ id: "a", startedAt: "2026-10-31T10:00:00.000Z" });
    const b: SessionSummary = makeSession({ id: "b", agent: "codex", startedAt: "2026-10-30T10:00:00.000Z" });
    fakeApi([project], {}, [], { sessions: [a, b], details: { a: detailOf(a), b: detailOf(b) } });
    renderApp("/sessions?s=b");
    expect(await screen.findByRole("heading", { level: 2, name: "Codex session" })).toBeInTheDocument();
  });

  it("explains a session that no longer exists, including the retention setting", async () => {
    const a = makeSession({ id: "a" });
    fakeApi([project], {}, [], { sessions: [a], details: { a: detailOf(a) }, settings: { privacy: { recordSessions: true, sessionRetentionDays: 30 }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } } });
    renderApp("/sessions?s=ghost");
    expect(await screen.findByRole("heading", { name: "This session isn't recorded anymore" })).toBeInTheDocument();
    expect(screen.getByText(/older than 30 days/)).toBeInTheDocument();
  });
});

describe("when there are no sessions", () => {
  it("points a project without the integration to the wizard, and says how recording works", async () => {
    fakeApi([project], {}, [], { claude: makeClaudeStatus() });
    renderApp("/sessions");
    expect(await screen.findByRole("heading", { name: "No sessions recorded yet" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Connect Claude Code" })).toHaveAttribute("href", "/integrations");
    expect(screen.getByText(/never records prompts, replies, command text, output or file contents/i)).toBeInTheDocument();
  });

  it("tells a connected project what to do next instead", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/sessions");
    expect(await screen.findByText(/Claude Code is connected\. Start it in this project's folder/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Connect Claude Code" })).not.toBeInTheDocument();
  });

  it("treats Codex as a connected agent", async () => {
    fakeApi([project], {}, [], { codex: connectedCodexStatus() });
    renderApp("/sessions");
    expect(await screen.findByText(/Codex is connected\. Start it in this project's folder/)).toBeInTheDocument();
  });

  it("says recording is paused rather than inviting a connection that wouldn't record", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus(), settings: { privacy: { recordSessions: false, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } } });
    renderApp("/sessions");
    expect(await screen.findByText(/Recording is paused/)).toBeInTheDocument();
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

  it("words the duration by state, as the Sessions page does", async () => {
    const cases = [
      [makeSession({ id: "a", state: "active", endedAt: null, durationSeconds: 300 }), "active for 5 min."],
      [makeSession({ id: "q", state: "quiet", endedAt: null, durationSeconds: 130 }), "recorded activity spanned 2 min."],
      [makeSession({ id: "e", durationSeconds: 720 }), "lasted 12 min."],
    ] as const;
    for (const [session, words] of cases) {
      fakeApi([project], {}, [], { sessions: [session] });
      const { unmount } = renderApp("/overview");
      const section = await screen.findByRole("region", { name: "Latest agent session" });
      await waitFor(() => expect(section).toHaveTextContent(words));
      unmount();
    }
  });

  it("a latest session with only its start says its duration isn't established, never 0 s", async () => {
    const none = { toolCalls: 0, filesRead: 0, filesChanged: 0, commands: 0, failures: 0, testsRun: 0, testsPassed: 0, testsFailed: 0, testsUnreported: 0, unreportedOutcomes: 0 };
    const startOnly = makeSession({ id: "s0", state: "quiet", endedAt: null, endReason: null, durationSeconds: 0, lastEventAt: "2026-10-31T09:00:00.000Z", lastTest: null, counts: none });
    fakeApi([project], {}, [], { sessions: [startOnly] });
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Latest agent session" });
    await waitFor(() => expect(section).toHaveTextContent("0 tool calls, 0 files changed, duration not established."));
    expect(section).not.toHaveTextContent(/\b0 s\b|active for|lasted/i);
  });

  it("invites connecting when no agent has worked here", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByText(/No agent has worked in this project since Buddy started watching/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Claude Code" })).toHaveAttribute("href", "/integrations");
  });
});

describe("the overview, for an agent that does not report outcomes (Codex)", () => {
  it("says so without colouring an unknown result", async () => {
    fakeApi([project], {}, [], {
      sessions: [makeSession({ id: "cx1", agent: "codex", lastTest: { passed: null, exitCode: null, at: "2026-10-31T09:11:00.000Z" } })],
    });
    renderApp("/");
    expect(await screen.findByText(/Last test command ran, but Codex does not report whether it passed\./)).toBeInTheDocument();
  });
});
