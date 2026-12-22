import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChangeAnalysis } from "@buddy/shared";
import { describe, expect, it } from "vitest";
import { fakeApi, makeChanges, makeRisk, project, renderApp } from "@/test/fakeApi";
import { architectureState, makeArchitectureDiagram, makeFakeArchitecture } from "@/test/fakeArchitecture";

const open = async (changes = makeChanges(), route = "/changes", more: Parameters<typeof fakeApi>[3] = {}) => {
  const api = fakeApi([project], {}, [], { changes, ...more });
  renderApp(route);
  return api;
};
const rail = async () => within(await screen.findByRole("complementary", { name: "Changed files" }));
const investigation = async () => within(await screen.findByRole("region", { name: "Investigation" }));
const evidence = async () => within(await screen.findByRole("complementary", { name: "Evidence" }));
const fileRow = async (path: string) => (await rail()).getAllByRole("button").find((b) => b.dataset.row === path)!;
const openFile = async (path: string) => {
  await userEvent.setup().click(await fileRow(path));
  return within(await screen.findByRole("article", { name: path }));
};
const none = { changedAt: null, testRunObserved: false, lastResult: null, lastAt: null } satisfies ChangeAnalysis["testEvidence"];

describe("the Changes page: states", () => {
  it("says plainly when nothing is uncommitted", async () => {
    await open(makeChanges({ changed: [], affected: [], relatedTests: [], memories: [], risk: null }));
    expect(await screen.findByRole("heading", { name: "No uncommitted changes" })).toBeInTheDocument();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument(); // no score without a change
  });

  it("says when the folder is not a git repository, instead of showing a clean tree", async () => {
    await open(makeChanges({ isGitRepo: false, changed: [], affected: [], relatedTests: [], memories: [], risk: null }));
    expect(await screen.findByRole("heading", { name: "This project isn't a git repository" })).toBeInTheDocument();
    expect(screen.queryByText("No uncommitted changes")).not.toBeInTheDocument();
  });

  it("shows a loading state first", async () => {
    await open();
    expect(await screen.findByLabelText("Analysing changes")).toBeInTheDocument();
    expect(await screen.findByRole("complementary", { name: "Changed files" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Uncommitted changes" })).toBeInTheDocument();
  });

  it("refreshes on request", async () => {
    const user = userEvent.setup();
    const { calls } = await open();
    await rail();
    const before = calls.filter((c) => c.url.endsWith("/changes")).length;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/changes")).length).toBe(before + 1));
  });
});

describe("the files rail", () => {
  it("lists the whole change first, then each file with its status in words, its lines and its branch", async () => {
    await open();
    const r = await rail();
    expect(r.getByText(/2 files/)).toBeInTheDocument();
    const rows = r.getAllByRole("button").filter((b) => b.hasAttribute("data-row"));
    expect(rows.map((b) => b.dataset.row)).toEqual(["", "src/auth.ts", "src/new.ts"]);
    expect(rows[0]).toHaveTextContent("The whole change");
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(rows[1]).toHaveTextContent("M");
    expect(rows[1]).toHaveTextContent("Modified");
    expect(rows[1]).toHaveTextContent("+12");
    expect(rows[1]).toHaveTextContent("−3");
    expect(rows[2]).toHaveTextContent("New, not tracked by Git yet");
  });

  it("says when more files changed than are listed", async () => {
    await open(makeChanges({ changedTruncated: true }));
    expect((await rail()).getByText(/More files changed than are listed/)).toBeInTheDocument();
  });

  it("opens a file from the address and moves through files with the arrow keys", async () => {
    const user = userEvent.setup();
    await open(makeChanges(), "/changes?f=src%2Fauth.ts");
    expect(await screen.findByRole("article", { name: "src/auth.ts" })).toBeInTheDocument();
    (await fileRow("src/auth.ts")).focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("article", { name: "src/new.ts" })).toBeInTheDocument();
    expect(await fileRow("src/new.ts")).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(await screen.findByRole("region", { name: /^Files that could be affected/ })).toBeInTheDocument();
  });
});

describe("the whole change", () => {
  it("groups the affected files by how directly they depend on the change", async () => {
    await open();
    const section = within(await screen.findByRole("region", { name: /^Files that could be affected/ }));
    expect(section.getByRole("heading", { name: "Import a changed file directly (2)" })).toBeInTheDocument();
    expect(section.getByRole("heading", { name: "Reach it through other files (1)" })).toBeInTheDocument();
    expect(section.getByText("src/server.ts")).toBeInTheDocument();
    expect(section.getByText("2 steps from src/auth.ts")).toBeInTheDocument();
  });

  it("says when nothing depends on the change, and when that can't be known", async () => {
    await open(makeChanges({ affected: [], changed: [makeChanges().changed[0]!] }));
    expect(await screen.findByText(/No other file imports the changed files/)).toBeInTheDocument();
    cleanup();
    await open(makeChanges({ affected: [] }));
    // src/new.ts wasn't read: "nothing" would be a claim Buddy can't make
    expect(await screen.findByText(/None that Buddy can see, but 1 changed file wasn't read/)).toBeInTheDocument();
  });

  it("links notes recorded about the changed files, and marks unreviewed ones", async () => {
    await open(makeChanges({ memories: [{ id: "m1", title: "Tokens expire after 15 minutes", category: "decision", verified: true, path: "src/auth.ts" }, { id: "m2", title: "Suggested caveat", category: "known_issue", verified: false, path: "src/auth.ts" }] }));
    const section = within(await screen.findByRole("region", { name: "Notes about these files" }));
    expect(section.getByRole("link", { name: /Tokens expire after 15 minutes/ })).toHaveAttribute("href", "/memory?m=m1");
    expect(section.getByRole("link", { name: /Suggested caveat/ })).toHaveTextContent("awaiting review");
  });

  it("puts the decisions a change touches first, quoting them, and doesn't repeat them under the other notes", async () => {
    await open(
      makeChanges({
        memories: [
          { id: "m1", title: "Tokens expire after 15 minutes", category: "restriction", verified: true, path: "src/auth.ts" },
          { id: "m2", title: "Trim before compare", category: "debugging_lesson", verified: true, path: "src/auth.ts" },
        ],
        decisionChecks: [
          { id: "m1", title: "Tokens expire after 15 minutes", category: "restriction", status: "active", verified: true, excerpt: "Never issue a token valid for longer.", paths: ["src/auth.ts"], deletedPaths: [] },
          { id: "m3", title: "Agent's idea", category: "decision", status: "outdated", verified: false, excerpt: "x", paths: ["src/old.ts"], deletedPaths: ["src/old.ts"] },
        ],
      }),
    );
    const section = within(await screen.findByRole("region", { name: "Decisions this change touches (2)" }));
    expect(section.getByText(/can't tell whether the change agrees/)).toBeInTheDocument();
    expect(section.getByRole("link", { name: /Tokens expire after 15 minutes/ })).toHaveAttribute("href", "/memory?m=m1");
    expect(section.getByText("Never issue a token valid for longer.")).toBeInTheDocument();
    expect(section.getByText("Restriction")).toBeInTheDocument();
    const second = section.getByRole("link", { name: /Agent's idea/ }).closest("li")!;
    expect(second).toHaveTextContent("awaiting review");
    expect(second).toHaveTextContent("marked outdated");
    expect(second).toHaveTextContent("src/old.ts (deleted)");
    const notes = within(screen.getByRole("region", { name: "Notes about these files" }));
    expect(notes.queryByText(/Tokens expire/)).not.toBeInTheDocument();
    expect(notes.getByRole("link", { name: /Trim before compare/ })).toBeInTheDocument();
  });

  it("warns when the code has never been analysed, and points to where to do it", async () => {
    await open(makeChanges({ analysisCompletedAt: null }));
    expect(await screen.findByText(/The code hasn't been analysed yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Codebase to analyse it" })).toHaveAttribute("href", "/codebase");
  });

  it("says when the analysis is older than the change, and re-runs it on request", async () => {
    const user = userEvent.setup();
    const { calls, agents } = await open(makeChanges({ analysisCompletedAt: "2026-10-31T09:00:00.000Z", testEvidence: { ...none, changedAt: "2026-10-31T09:10:00.000Z" } }));
    const band = within((await screen.findByText("Part of this is out of date.")).closest("div")!);
    expect(band.getByText(/before some of these changes/)).toBeInTheDocument();
    await user.click(band.getByRole("button", { name: "Analyse again" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/codebase/analyze"))).toBe(true));
    expect(await band.findByText(/Analysing the code/)).toBeInTheDocument();
    expect(band.queryByRole("button", { name: "Analyse again" })).not.toBeInTheDocument();

    // the run finishes: the changes are read again at once (not on the next poll), and the band goes
    const reads = calls.filter((c) => c.url.endsWith("/changes")).length;
    agents.changes = { ...agents.changes, analysisCompletedAt: "2026-10-31T09:11:00.000Z" };
    agents.code = { ...agents.code, analysis: { ...agents.code.analysis!, status: "completed", phase: null, finishedAt: "2026-10-31T09:11:00.000Z" } };
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/changes")).length).toBeGreaterThan(reads), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText("Part of this is out of date.")).not.toBeInTheDocument());
  });

  it("says when the analysis it started failed", async () => {
    const user = userEvent.setup();
    const { agents } = await open(makeChanges({ analysisCompletedAt: "2026-10-31T09:00:00.000Z", testEvidence: { ...none, changedAt: "2026-10-31T09:10:00.000Z" } }));
    const band = within((await screen.findByText("Part of this is out of date.")).closest("div")!);
    await user.click(band.getByRole("button", { name: "Analyse again" }));
    expect(await band.findByText(/Analysing the code/)).toBeInTheDocument();
    agents.code = { ...agents.code, analysis: { ...agents.code.analysis!, status: "failed", phase: null, finishedAt: "2026-10-31T09:11:00.000Z", error: "disk full" } };
    expect(await band.findByText(/The analysis failed: disk full/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(band.getByRole("button", { name: "Analyse again" })).toBeInTheDocument();
  });
});

describe("one file", () => {
  it("shows its status, lines, direct dependents and language, and what it reaches", async () => {
    await open();
    const f = await openFile("src/auth.ts");
    expect(f.getByText("Modified")).toBeInTheDocument();
    expect(f.getByText("+12")).toBeInTheDocument();
    expect(f.getByText("−3")).toBeInTheDocument();
    expect(f.getByText("files import it directly").previousElementSibling).toHaveTextContent("2");
    expect(f.getByText("TypeScript")).toBeInTheDocument();
    const reach = within(f.getByRole("region", { name: /^What it could affect/ }));
    expect(reach.getByText("src/routes.ts")).toBeInTheDocument();
    expect(reach.getByText("src/server.ts")).toBeInTheDocument();
  });

  it("says a file whose imports weren't read has unknown dependents, not zero", async () => {
    await open();
    const f = await openFile("src/new.ts");
    expect(f.getByText("dependents unknown").previousElementSibling).toHaveTextContent("?");
    expect(f.getByText(/didn't read this file's imports/)).toBeInTheDocument();
    expect(f.getByText(/That's unknown, not zero/)).toBeInTheDocument();
    expect(f.queryByText(/files import it directly/)).not.toBeInTheDocument();
    // the fixture's analysis is older than the change, so the file may simply be newer than it
    expect(f.getByText(/may be newer than the last code analysis/)).toBeInTheDocument();
  });

  it("doesn't blame an old analysis for an unread file when the analysis is newer than the change", async () => {
    const base = makeChanges();
    await open(
      makeChanges({
        changed: [{ path: "db/0002_index.sql", status: "untracked", added: 1, removed: 0, language: "SQL", isTest: false, analyzed: false, directDependents: 0 }],
        affected: [],
        relatedTests: [],
        memories: [],
        testEvidence: { ...base.testEvidence, changedAt: "2026-10-31T08:00:00.000Z" },
      }),
    );
    const f = await openFile("db/0002_index.sql");
    expect(f.getByText(/Either Buddy doesn't read imports in SQL files, or this file's imports couldn't be read/)).toBeInTheDocument();
    expect(f.queryByText(/newer than the last code analysis/)).not.toBeInTheDocument();
  });

  it("shows a line count Git gave as zero without a sign", async () => {
    await open(makeChanges({ changed: [{ path: "src/b.ts", status: "renamed", added: 0, removed: 0, language: "TypeScript", isTest: false, analyzed: true, directDependents: 0 }], affected: [], relatedTests: [], memories: [] }));
    const f = await openFile("src/b.ts");
    expect(f.getByText("lines added").previousElementSibling).toHaveTextContent(/^0$/);
    expect(f.getByText("lines removed").previousElementSibling).toHaveTextContent(/^0$/);
  });

  it("doesn't invent line counts Git didn't give, and says what a rename and a deletion mean here", async () => {
    await open(
      makeChanges({
        changed: [
          { path: "src/moved.ts", status: "renamed", added: null, removed: null, language: "TypeScript", isTest: false, analyzed: true, directDependents: 1 },
          { path: "src/gone.ts", status: "deleted", added: 0, removed: 40, language: null, isTest: false, analyzed: true, directDependents: 3 },
          { path: "logo.png", status: "added", added: null, removed: null, language: null, isTest: false, analyzed: false, directDependents: 0 },
        ],
        affected: [],
        relatedTests: [],
      }),
    );
    let f = await openFile("src/moved.ts");
    expect(f.getByText("Renamed")).toBeInTheDocument();
    expect(f.getByText(/Git recorded this file as renamed/)).toBeInTheDocument();
    expect(f.getByText(/earlier path isn't part of this analysis/)).toBeInTheDocument();
    expect(f.getAllByText("Not reported by Git").length).toBe(2);
    f = await openFile("src/gone.ts");
    expect(f.getByText("Deleted")).toBeInTheDocument();
    expect(f.getByText(/who imported it comes from the last code analysis/)).toBeInTheDocument();
    f = await openFile("logo.png");
    expect(f.getByText("Unknown")).toBeInTheDocument();
    expect(f.getByText(/isn't code Buddy reads/)).toBeInTheDocument();
  });

  it("names the rules that point at it, with their evidence", async () => {
    await open();
    const f = await openFile("src/auth.ts");
    const rules = within(f.getByRole("region", { name: "Rules that name this file" }));
    expect(rules.getByText("Touches sensitive code")).toBeInTheDocument();
    expect(rules.getByText("src/auth.ts (authentication)")).toBeInTheDocument();
  });

  it("lists its own tests and notes, and says when changed code has no related test", async () => {
    await open(makeChanges({ memories: [{ id: "m1", title: "Tokens expire after 15 minutes", category: "decision", verified: true, path: "src/auth.ts" }] }));
    let f = await openFile("src/auth.ts");
    expect(within(f.getByRole("region", { name: "Its tests" })).getByText("src/auth.test.ts")).toBeInTheDocument();
    expect(within(f.getByRole("region", { name: "Notes about this file" })).getByRole("link", { name: /Tokens expire/ })).toHaveAttribute("href", "/memory?m=m1");
    f = await openFile("src/new.ts");
    expect(within(f.getByRole("region", { name: "Its tests" })).getByText(/No test related to this file was found/)).toBeInTheDocument();
  });

  it("says which component on the map it sits in, what uses that component and how that is known", async () => {
    await open(makeChanges({ changed: [{ path: "store/orders.ts", status: "modified", added: 4, removed: 1, language: "TypeScript", isTest: false, analyzed: true, directDependents: 1 }], affected: [], relatedTests: [] }));
    const f = await openFile("store/orders.ts");
    const where = within(f.getByRole("region", { name: "Where it sits" }));
    expect(where.getByText("Order store")).toBeInTheDocument();
    expect(where.getByText("HTTP API")).toBeInTheDocument();
    expect(where.getByText(/found in the imports/)).toBeInTheDocument();
    expect(f.getByRole("link", { name: "Open its folder in Codebase" })).toHaveAttribute("href", "/codebase?view=structure&path=store");
  });

  it("says when a file isn't inside any component on the map", async () => {
    await open();
    const f = await openFile("src/auth.ts");
    expect(within(f.getByRole("region", { name: "Where it sits" })).getByText("Not inside any component on the map.")).toBeInTheDocument();
  });

  it("doesn't say a file is outside the map when the map's components aren't tied to folders", async () => {
    const d = makeArchitectureDiagram();
    const diagram = { ...d, nodes: d.nodes.map((n) => ({ ...n, path: null, pathKind: null })) };
    await open(makeChanges(), "/changes", { architecture: makeFakeArchitecture({ state: architectureState({ diagram }) }) });
    const where = within((await openFile("src/auth.ts")).getByRole("region", { name: "Where it sits" }));
    expect(where.getByText(/None of the map's components is tied to a folder/)).toBeInTheDocument();
    expect(where.queryByText("Not inside any component on the map.")).not.toBeInTheDocument();
  });

  it("says when there is no map to place the file on", async () => {
    await open(makeChanges(), "/changes", { architecture: makeFakeArchitecture({ state: architectureState({ diagram: null }) }) });
    const where = within((await openFile("src/auth.ts")).getByRole("region", { name: "Where it sits" }));
    expect(where.getByText(/There's no architecture map yet/)).toBeInTheDocument();
  });
});

describe("the attention indicator", () => {
  it("shows the level and score on the zoned scale, with the disclaimer and the rules' limits", async () => {
    await open();
    const panel = within(await screen.findByRole("region", { name: "Moderate attention" }));
    expect(panel.getByRole("meter", { name: "Attention score" })).toHaveAttribute("aria-valuenow", "42");
    expect(panel.getByRole("meter", { name: "Attention score" })).toHaveAttribute("aria-valuetext", expect.stringMatching(/42 of 100, moderate.*low is below 25, moderate 25 to 54, high 55 and up/i));
    expect(panel.getByText("of 100")).toBeInTheDocument();
    for (const zone of ["Low", "Moderate", "High"]) expect(panel.getByText(zone)).toBeInTheDocument();
    expect(panel.getByText(/It is not a probability that the change will fail/)).toBeInTheDocument();
    expect(panel.getByText(/Each rule adds points up to its own limit; the limits add up to 75\./)).toBeInTheDocument();
  });

  it("says the score stops at 100 when the rules' limits add up to more", async () => {
    const all = [20, 15, 25, 20, 15, 10, 15, 15].map((max, i) => ({ id: `r${i}`, label: `Rule ${i}`, points: 0, max, evidence: [] }));
    await open(makeChanges({ risk: makeRisk({ factors: all }) }));
    const panel = within(await screen.findByRole("region", { name: "Moderate attention" }));
    expect(panel.getByText(/the limits add up to 135, and the score stops at 100, so one loud rule can't be hidden by quiet ones/)).toBeInTheDocument();
  });

  it("lists every rule with its points and limit; a row opens its evidence and Escape closes it", async () => {
    const user = userEvent.setup();
    await open();
    const e = await evidence();
    expect(e.getByRole("heading", { name: "Why 42 points" })).toBeInTheDocument();
    const sensitive = e.getByRole("button", { name: /Touches sensitive code.*12 \/ 20/ });
    expect(sensitive).toHaveAttribute("aria-expanded", "false");
    await user.click(sensitive);
    expect(sensitive).toHaveAttribute("aria-expanded", "true");
    expect(e.getByText("src/auth.ts (authentication)")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(sensitive).toHaveAttribute("aria-expanded", "false");
    // the rules that found nothing stay in view, scored 0, and say so when opened
    const quiet = e.getByRole("button", { name: /Large change.*0 \/ 20/ });
    await user.click(quiet);
    expect(e.getByText("Checked; it didn't apply to this change.")).toBeInTheDocument();
  });

  it("states what Buddy could not see", async () => {
    await open();
    const e = await evidence();
    expect(e.getByRole("heading", { name: "What Buddy couldn't see" })).toBeInTheDocument();
    expect(e.getByText(/dynamic names, generated code/)).toBeInTheDocument();
  });

  it("names each level in words, not just colour", async () => {
    await open(makeChanges({ risk: makeRisk({ score: 12, level: "low", factors: [], uncertainty: [] }) }));
    expect(await screen.findByRole("region", { name: "Low attention" })).toBeInTheDocument();
    expect((await evidence()).getByText("None of the rules found anything that needs attention.")).toBeInTheDocument();
  });

  it("shows a high score with its reasons as plainly as a low one", async () => {
    await open(makeChanges({ risk: makeRisk({ score: 88, level: "high" }) }));
    const high = within(await screen.findByRole("region", { name: "High attention" }));
    expect(high.getByText("Needs your attention")).toBeInTheDocument();
  });
});

describe("tests worth running", () => {
  it("lists related tests with how each was linked, and what recorded sessions say about running them", async () => {
    await open();
    const section = within(await screen.findByRole("region", { name: "Tests worth running" }));
    expect(section.getByText("src/auth.test.ts")).toBeInTheDocument();
    expect(section.getByText("detected")).toBeInTheDocument();
    expect(section.getByText(/for src\/auth\.ts: this test imports the file/)).toBeInTheDocument();
    expect(section.getByText(/No command that looked like a test run has been recorded since the latest change/)).toBeInTheDocument();
  });

  it("reports test runs as seen, never as proof: passed or failed", async () => {
    const seen = (lastResult: "passed" | "failed") => ({ changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: true, lastResult, lastAt: new Date().toISOString() });
    await open(makeChanges({ testEvidence: seen("passed") }));
    expect(await screen.findByText(/A command that looked like a test run passed/)).toBeInTheDocument();
    cleanup();
    await open(makeChanges({ testEvidence: seen("failed") }));
    expect(await screen.findByText(/A command that looked like a test run failed/)).toBeInTheDocument();
  });

  it("explains an agent that does not report test results", async () => {
    await open(makeChanges({ testEvidence: { changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: true, lastResult: "not_reported", lastAt: new Date().toISOString() } }));
    expect(await screen.findByText(/the agent doesn't report whether it passed/)).toBeInTheDocument();
  });

  it("says when no test is related", async () => {
    await open(makeChanges({ relatedTests: [] }));
    expect(await screen.findByText(/^Buddy found no test related to the changed files\./)).toBeInTheDocument();
    // a file whose imports weren't read can't be matched to a test, so "none" is qualified
    expect(screen.getByText(/Files whose imports weren't read can't be matched to tests/)).toBeInTheDocument();
  });
});
