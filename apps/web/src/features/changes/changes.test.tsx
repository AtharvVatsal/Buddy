import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeChanges, makeRisk, project, renderApp } from "@/test/fakeApi";

const open = async (changes = makeChanges()) => {
  const api = fakeApi([project], {}, [], { changes });
  renderApp("/changes");
  return api;
};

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
    expect(await screen.findByRole("heading", { name: /^Changed \(2\)/ })).toBeInTheDocument();
  });

  it("refreshes on request", async () => {
    const user = userEvent.setup();
    const { calls } = await open();
    await screen.findByRole("heading", { name: /^Changed/ });
    const before = calls.filter((c) => c.url.endsWith("/changes")).length;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/changes")).length).toBe(before + 1));
  });
});

describe("the Changes page: what changed and what it affects", () => {
  it("lists changed files with their status, line counts and dependents — and says which were not analysed", async () => {
    await open();
    const section = within(await screen.findByRole("region", { name: /^Changed/ }));
    const rows = section.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("modified");
    expect(rows[0]).toHaveTextContent("src/auth.ts");
    expect(rows[0]).toHaveTextContent("+12");
    expect(rows[0]).toHaveTextContent("−3");
    expect(rows[0]).toHaveTextContent("2 direct dependents");
    expect(rows[1]).toHaveTextContent("untracked");
    expect(rows[1]).toHaveTextContent("not analysed");
  });

  it("groups the affected files by how directly they depend on the change", async () => {
    await open();
    const section = within(await screen.findByRole("region", { name: /^Files that depend on the change/ }));
    expect(section.getByRole("heading", { name: "Import a changed file directly (2)" })).toBeInTheDocument();
    expect(section.getByRole("heading", { name: "Reach it through other files (1)" })).toBeInTheDocument();
    expect(section.getByText("src/server.ts")).toBeInTheDocument();
    expect(section.getByText("2 steps from src/auth.ts")).toBeInTheDocument();
  });

  it("says when nothing depends on the change", async () => {
    await open(makeChanges({ affected: [] }));
    expect(await screen.findByText(/No other file imports the changed files/)).toBeInTheDocument();
  });

  it("lists related tests with how each was linked, and what recorded sessions say about running them", async () => {
    await open();
    const section = within(await screen.findByRole("region", { name: "Tests worth running" }));
    expect(section.getByText("src/auth.test.ts")).toBeInTheDocument();
    expect(section.getByText("detected")).toBeInTheDocument();
    expect(section.getByText(/for src\/auth\.ts — this test imports the file/)).toBeInTheDocument();
    expect(section.getByText(/No command that looked like a test run has been recorded since the latest change/)).toBeInTheDocument();
  });

  it("reports test runs as seen, never as proof: passed or failed", async () => {
    const evidence = (lastResult: "passed" | "failed") => ({ changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: true, lastResult, lastAt: new Date().toISOString() });
    await open(makeChanges({ testEvidence: evidence("passed") }));
    expect(await screen.findByText(/A command that looked like a test run passed/)).toBeInTheDocument();
    cleanup();
    await open(makeChanges({ testEvidence: evidence("failed") }));
    expect(await screen.findByText(/A command that looked like a test run failed/)).toBeInTheDocument();
  });

  it("explains an agent that does not report test results", async () => {
    await open(makeChanges({ testEvidence: { changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: true, lastResult: "not_reported", lastAt: new Date().toISOString() } }));
    expect(await screen.findByText(/the agent doesn't report whether it passed/)).toBeInTheDocument();
  });

  it("says when no test is related", async () => {
    await open(makeChanges({ relatedTests: [] }));
    expect(await screen.findByText("Buddy found no test related to the changed files.")).toBeInTheDocument();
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
});

describe("the attention indicator", () => {
  it("shows the level and score together, with the disclaimer and every reason", async () => {
    await open();
    const panel = within(await screen.findByRole("region", { name: "Moderate attention" }));
    expect(panel.getByRole("meter", { name: "Attention score" })).toHaveAttribute("aria-valuenow", "42");
    expect(panel.getByText("of 100")).toBeInTheDocument();
    expect(panel.getByText(/It is not a probability that the change will fail/)).toBeInTheDocument();
    expect(panel.getByText("Touches sensitive code")).toBeInTheDocument();
    expect(panel.getByText("+12")).toBeInTheDocument();
    expect(panel.getByText("src/auth.ts (authentication)")).toBeInTheDocument();
    expect(panel.getByText("4 files depend on the changed files (2 directly)")).toBeInTheDocument();
  });

  it("keeps the rules that found nothing out of the way, but one click from view", async () => {
    const user = userEvent.setup();
    await open();
    const panel = within(await screen.findByRole("region", { name: "Moderate attention" }));
    expect(panel.queryByText("Large change")).not.toBeVisible();
    await user.click(panel.getByText("Checked, nothing found (1)"));
    expect(panel.getByText("Large change")).toBeVisible();
  });

  it("states what Buddy could not see", async () => {
    await open();
    const panel = within(await screen.findByRole("region", { name: "Moderate attention" }));
    expect(panel.getByText("What Buddy couldn't see")).toBeInTheDocument();
    expect(panel.getByText(/dynamic names, generated code/)).toBeInTheDocument();
  });

  it("names each level in words, not just colour", async () => {
    await open(makeChanges({ risk: makeRisk({ score: 12, level: "low", factors: [], uncertainty: [] }) }));
    const low = within(await screen.findByRole("region", { name: "Low attention" }));
    expect(low.getByText("None of the rules found anything that needs attention.")).toBeInTheDocument();
  });

  it("shows a high score with its reasons as plainly as a low one", async () => {
    await open(makeChanges({ risk: makeRisk({ score: 88, level: "high" }) }));
    expect(await screen.findByRole("region", { name: "High attention" })).toBeInTheDocument();
  });
});
