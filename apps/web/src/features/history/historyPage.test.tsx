import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, makeSession, project, renderApp } from "@/test/fakeApi";
import { day, span } from "@/features/history/dates";
import { collectedState, makeBranchLine, makeCommitDetail, makeFakeHistory, makeInsight, makeMilestone, offState, SHA, type FakeHistory } from "@/test/fakeHistory";

const open = (history: Partial<FakeHistory> = {}) => {
  const api = fakeApi([project], {}, [], { history: makeFakeHistory(history) });
  renderApp("/history");
  return api;
};
const aiOn = () => ({ model: { ...makeFakeHistory().model, enabled: true } });
const region = async (name: string) => within(await screen.findByRole("region", { name }));
/** The model's panel, on the tab given. */
const tab = async (name: "Explanation" | "Questions") => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: new RegExp(`^${name}`) }));
  return within(screen.getByRole("tabpanel", { name: new RegExp(`^${name}`) }));
};
const D = (iso: string) => day(`${iso}T00:00:00.000Z`, true);
const FIRST = span("2026-10-31T09:00:00.000Z", "2026-11-01T18:00:00.000Z");
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const explained = () => ({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary" }) });
/** Two periods: the default one, then one still going with two folders, two people, a merge and a new folder. */
const two = () => [
  makeMilestone(),
  makeMilestone({
    id: "n2",
    index: 2,
    startedAt: "2026-12-10T09:00:00.000Z",
    endedAt: "2026-12-17T09:00:00.000Z",
    ongoing: true,
    ends: [],
    commits: 39,
    lineCommits: 39,
    modules: [
      { module: "apps/web", commits: 30 },
      { module: "docs", commits: 9 },
    ],
    people: [
      { name: "Ada", commits: 30 },
      { name: "Grace", commits: 9 },
    ],
    events: { merges: [{ sha: "e".repeat(40), branch: "login", commits: 5 }], mergeCount: 1, newModules: [{ sha: "f".repeat(40), module: "apps/web" }], newModuleCount: 1 },
    from: { sha: "c".repeat(40), subject: "feat: a web shop", authoredAt: "2026-12-10T09:00:00.000Z", person: "Ada" },
    to: { sha: "d".repeat(40), subject: "docs: how to order", authoredAt: "2026-12-17T09:00:00.000Z", person: "Grace" },
  }),
];
/** A period of `n` commits on the main line, cs(0) first; each commit's first parent is the one before. */
const cs = (i: number) => i.toString(16).padStart(40, "9");
const chain = (n: number) =>
  makeMilestone({ commits: n, lineCommits: n, from: { sha: cs(0), subject: "change 0", authoredAt: "2026-10-31T09:00:00.000Z", person: "Ada" }, to: { sha: cs(n - 1), subject: `change ${n - 1}`, authoredAt: "2026-11-01T18:00:00.000Z", person: "Ada" } });
const chainCommits = (n: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [cs(i), makeCommitDetail({ sha: cs(i), subject: `change ${i}`, body: "", parents: i === 0 ? [] : [cs(i - 1)] })]));

describe("the History page", () => {
  it("offers to collect a project's history that hasn't been collected", async () => {
    const user = userEvent.setup();
    const api = open({ state: offState() });
    expect(await screen.findByText("Buddy hasn't read this project's history yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Collect the history" }));
    expect(await screen.findByText(/86 commits/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: true });
  });

  it("says a folder that isn't a Git repository has no history to collect, and doesn't offer to", async () => {
    fakeApi([project], {}, [], { history: makeFakeHistory({ state: offState() }), git: { state: "not_a_repo" } });
    renderApp("/history");
    expect(await screen.findByText("History needs Git")).toBeInTheDocument();
    expect(screen.getByText(/run git init in the folder yourself/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collect the history" })).toBeNull();
  });

  describe("what was collected", () => {
    it("names the project and says what was collected in a sentence, with what the history can't show", async () => {
      open();
      expect(await screen.findByRole("heading", { level: 1, name: "How my-app came to be" })).toBeInTheDocument();
      expect(await screen.findByText(`86 commits by 1 contributor since ${day("2026-10-31T09:00:00.000Z")}.`)).toBeInTheDocument();
      expect(screen.getByText(/2 branches, no tags, 6 fixes and 12 docs read\./)).toBeInTheDocument();
      expect(screen.getByText("Only branches on this computer are included.")).toBeInTheDocument();
    });

    it("starts the details with a capital when there is nothing of the first kind", async () => {
      const c = collectedState();
      open({ state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, branches: 0, remoteBranches: 0 } } } });
      expect(await screen.findByText(/^No branches, no tags, 6 fixes and 12 docs read\./)).toBeInTheDocument();
    });

    it("writes large histories' numbers with separators", async () => {
      const big = collectedState();
      open({ state: { ...big, collection: { ...big.collection, coverage: { ...big.collection.coverage!, commits: 53292, people: 3822, fixes: 24177, merges: 656, tags: 528 } } } });
      expect(await screen.findByText(/^53,292 commits by 3,822 contributors since/)).toBeInTheDocument();
      expect(screen.getByText(/528 tags, 656 merges, 24,177 fixes/)).toBeInTheDocument();
    });
  });

  describe("the timeline", () => {
    it("draws the commits over time, names the busiest day and offers the counts as a table", async () => {
      const user = userEvent.setup();
      open();
      const timeline = await region("Timeline");
      expect(await timeline.findByRole("img", { name: `Commits per day from ${D("2026-10-31")} to ${D("2026-11-04")}. Busiest: ${D("2026-11-04")}, 39 commits.` })).toBeInTheDocument();
      expect(timeline.getByText(/not confirmed releases/)).toBeInTheDocument();
      await user.click(timeline.getByText("Commits per day as a table"));
      const table = timeline.getByRole("table");
      expect(within(table).getAllByRole("row").map((r) => r.textContent)).toEqual(["DayCommits", `${D("2026-10-31")}30`, `${D("2026-11-01")}17`, `${D("2026-11-04")}39`]);
    });

    it("places agent sessions and notes on the same axis as other recorded activity", async () => {
      fakeApi([project], {}, [makeMemory({ createdAt: "2026-11-02T10:00:00.000Z" })], { history: makeFakeHistory(), sessions: [makeSession({ startedAt: "2026-11-03T10:00:00.000Z" })] });
      renderApp("/history");
      const timeline = await region("Timeline");
      expect(await timeline.findByText("1 agent session and 1 note, as Buddy recorded them, on the same axis.")).toBeInTheDocument();
    });

    it("draws a history whose every commit is known one commit at a time, at the time Git recorded it", async () => {
      const c = collectedState();
      open({ state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, commits: 1 } } }, activity: { unit: "day", from: "2026-12-20T00:00:00.000Z", counts: [1] } });
      const timeline = await region("Timeline");
      expect(await timeline.findByRole("img", { name: /^1 commit, each drawn at the time Git recorded it/ })).toBeInTheDocument();
      expect(timeline.getByText("aaaaaaa")).toBeInTheDocument();
      expect(timeline.getByText("feat: first thing")).toBeInTheDocument();
      expect(timeline.queryByText("Commits per day as a table")).toBeNull();
    });

    it("draws commits made minutes apart without losing any: numbered on the timeline, each listed with its hash, subject and time", async () => {
      const user = userEvent.setup();
      const c = collectedState();
      const burst = Array.from({ length: 6 }, (_, i) => ({ sha: (i + 1).toString(16).repeat(40), subject: `burst ${i}`, at: new Date(Date.UTC(2026, 11, 19, 9, i * 2)).toISOString() })).reverse();
      fakeApi([project], {}, [], {
        history: makeFakeHistory({
          state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, commits: 6 } } },
          activity: { unit: "day", from: "2026-12-19T00:00:00.000Z", counts: [6] },
          commits: Object.fromEntries(burst.map((b) => [b.sha, makeCommitDetail({ sha: b.sha, subject: b.subject, authoredAt: b.at, body: "One of six." })])),
        }),
        git: { state: "ok", branch: "main", detached: false, head: null, changes: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 }, recentCommits: burst.map((b) => ({ hash: b.sha, shortHash: b.sha.slice(0, 7), subject: b.subject, author: "Ada", date: b.at })) },
      });
      renderApp("/history");
      const timeline = await region("Timeline");
      const list = within(await timeline.findByRole("list", { name: "Commits on the timeline" }));
      const items = list.getAllByRole("button");
      expect(items).toHaveLength(6);
      // oldest first, numbered as on the timeline
      expect(items[0]).toHaveAccessibleName(/^1, commit 1111111: burst 0, /);
      expect(items[5]).toHaveAccessibleName(/^6, commit 6666666: burst 5, /);
      expect(items[0]).toHaveTextContent("1111111");
      expect(items[0]).toHaveTextContent("burst 0");
      await user.click(items[2]!);
      expect(within(await screen.findByRole("dialog", { name: "burst 2" })).getByText("One of six.")).toBeInTheDocument();
    });

    it("opens a labelled commit from the timeline", async () => {
      const user = userEvent.setup();
      const c = collectedState();
      open({ state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, commits: 1 } } }, activity: { unit: "day", from: "2026-12-20T00:00:00.000Z", counts: [1] } });
      const timeline = await region("Timeline");
      await user.click(await timeline.findByRole("button", { name: /^Commit aaaaaaa: feat: first thing, / }));
      expect(await screen.findByRole("dialog", { name: "feat: start the shop" })).toBeInTheDocument();
    });

    it("says when the repository has no commits, instead of drawing anything", async () => {
      const c = collectedState();
      open({ state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, commits: 0, people: 0 } } }, activity: { unit: "day", from: null, counts: [] }, milestones: [] });
      expect(await screen.findByText("This repository has no commits yet, so there's no history to draw.")).toBeInTheDocument();
      expect(screen.getByText("No commits yet.")).toBeInTheDocument();
      expect(screen.getByText(/^2 branches, no tags/)).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "The record" })).toBeNull();
      expect(screen.getByRole("region", { name: "Where it stands" })).toBeInTheDocument();
    });

    it("selects the latest period on arrival and moves between periods with the arrow keys", async () => {
      const user = userEvent.setup();
      open({ milestones: two() });
      const periods = within(await screen.findByRole("group", { name: "Periods" }));
      const second = await periods.findByRole("button", { name: /^Period 2: .*39 commits, still going/ });
      expect(second).toHaveAttribute("aria-pressed", "true");
      const record = await region("The record");
      expect(record.getByRole("heading", { level: 3, name: /^#2 · / })).toBeInTheDocument();

      second.focus();
      await user.keyboard("{ArrowLeft}");
      const first = periods.getByRole("button", { name: new RegExp(`^Period 1: ${esc(FIRST)}, 47 commits`) });
      expect(first).toHaveFocus();
      expect(first).toHaveAttribute("aria-pressed", "true");
      expect(record.getByRole("heading", { level: 3, name: `#1 · ${FIRST}` })).toBeInTheDocument();
      await user.keyboard("{End}");
      expect(second).toHaveFocus();
      expect(second).toHaveAttribute("aria-pressed", "true");
    });

    it("opens the period the address names", async () => {
      fakeApi([project], {}, [], { history: makeFakeHistory({ milestones: two() }) });
      renderApp("/history?period=1");
      const record = await region("The record");
      expect(await record.findByRole("heading", { level: 3, name: `#1 · ${FIRST}` })).toBeInTheDocument();
    });
  });

  describe("the record", () => {
    it("shows the selected period: its dates, commits, how it ended and that it is only a candidate", async () => {
      open();
      const record = await region("The record");
      expect(await record.findByRole("heading", { level: 3, name: `#1 · ${FIRST}` })).toBeInTheDocument();
      expect(record.getByText("47 commits")).toBeInTheDocument();
      expect(record.getByText("Version 0.1.0 in CHANGELOG.md")).toBeInTheDocument();
      expect(record.getByText("documented")).toBeInTheDocument();
      expect(record.getByText(/A milestone candidate: a stretch of main cut by rules, not a confirmed release\./)).toBeInTheDocument();
    });

    it("says how many commits merges brought in, apart from the main line's own", async () => {
      open({ milestones: [makeMilestone({ commits: 47, lineCommits: 40 })] });
      const record = await region("The record");
      expect(await record.findByText("40 on main, 7 brought in by merges")).toBeInTheDocument();
    });

    it("shows where the work went, who did it, what merges brought in and what was new", async () => {
      open({ milestones: two() });
      const record = await region("The record");
      expect(await record.findByRole("img", { name: "apps/web: 30 of 39 commits" })).toBeInTheDocument();
      expect(record.getByText("Ada 30, Grace 9")).toBeInTheDocument();
      expect(record.getByText("1 merge brought in login")).toBeInTheDocument();
      expect(record.getByText("New: apps/web")).toBeInTheDocument();
      expect(record.getByText("Nothing has ended it yet.")).toBeInTheDocument();
    });

    it("names each merged branch once", async () => {
      open({ milestones: [makeMilestone({ events: { merges: ["master", "patch-1", "master"].map((branch, i) => ({ sha: String(i).repeat(40), branch, commits: 1 })), mergeCount: 444, newModules: [], newModuleCount: 0 } })] });
      const record = await region("The record");
      expect(await record.findByText("444 merges brought in master, patch-1 and others")).toBeInTheDocument();
    });

    it("says how many quiet days followed a period", async () => {
      open({ milestones: two() });
      const record = await region("The record");
      await userEvent.setup().click(await record.findByRole("button", { name: "Earlier period" }));
      expect(await record.findByText("38 quiet days followed.")).toBeInTheDocument();
    });

    it("lists the commits on the main line in the period, newest first, and opens one with its files", async () => {
      const user = userEvent.setup();
      open({ milestones: [chain(3)], commits: chainCommits(3) });
      const record = await region("The record");
      const list = within(await record.findByRole("list", { name: "Commits on main" }));
      await waitFor(() => expect(list.getAllByRole("listitem")).toHaveLength(3));
      expect(list.getAllByRole("button").map((b) => b.textContent)).toEqual([expect.stringContaining("change 2"), expect.stringContaining("change 1"), expect.stringContaining("change 0")]);
      await user.click(list.getByRole("button", { name: /change 1/ }));
      const dialog = within(await screen.findByRole("dialog", { name: "change 1" }));
      expect(dialog.getByText("src/payments.ts")).toBeInTheDocument();
      expect(dialog.getByText("added")).toBeInTheDocument();
      expect(dialog.getByText("+40")).toBeInTheDocument();
    });

    it("shows ten commits at a time and offers the rest", async () => {
      const user = userEvent.setup();
      open({ milestones: [chain(15)], commits: chainCommits(15) });
      const record = await region("The record");
      const list = within(await record.findByRole("list", { name: "Commits on main" }));
      await waitFor(() => expect(list.getAllByRole("listitem")).toHaveLength(10));
      await user.click(record.getByRole("button", { name: "Show 5 more" }));
      await waitFor(() => expect(list.getAllByRole("listitem")).toHaveLength(15));
      expect(record.queryByRole("button", { name: /^Show \d+ more$/ })).toBeNull();
    });

    it("keeps the commits it read and says so when one further back can't be read", async () => {
      const commits = chainCommits(3);
      delete commits[cs(0)];
      open({ milestones: [chain(3)], commits });
      const record = await region("The record");
      expect(await record.findByRole("alert")).toHaveTextContent("Couldn't read this period's commits");
      expect(record.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("opens a period's first commit", async () => {
      const user = userEvent.setup();
      open({ commits: { [SHA]: makeCommitDetail(), ["a".repeat(40)]: makeCommitDetail({ sha: "a".repeat(40), subject: "feat: start the shop", body: "The very first commit.", parents: [] }) } });
      const record = await region("The record");
      await user.click(await record.findByRole("button", { name: "First commit: feat: start the shop" }));
      expect(within(await screen.findByRole("dialog", { name: "feat: start the shop" })).getByText("The very first commit.")).toBeInTheDocument();
    });

    it("steps to earlier and later periods, and picks any period from the list", async () => {
      const user = userEvent.setup();
      open({ milestones: Array.from({ length: 12 }, (_, i) => makeMilestone({ id: `n${i + 1}`, index: i + 1, ends: [{ kind: "tag", name: `v${i + 1}`, label: "observed" }] })) });
      const record = await region("The record");
      expect(await record.findByRole("heading", { level: 3, name: /^#12 · / })).toBeInTheDocument();
      expect(record.getByRole("button", { name: "Later period" })).toBeDisabled();
      await user.click(record.getByRole("button", { name: "Earlier period" }));
      expect(record.getByRole("heading", { level: 3, name: /^#11 · / })).toBeInTheDocument();
      await user.selectOptions(record.getByRole("combobox", { name: "Period" }), "n1");
      expect(record.getByRole("heading", { level: 3, name: /^#1 · / })).toBeInTheDocument();
      expect(record.getByRole("button", { name: "Earlier period" })).toBeDisabled();
    });

    it("says when there is no main line to cut into periods", async () => {
      open({ milestones: [] });
      expect(await screen.findByText("No periods: there is no main branch with history to cut.")).toBeInTheDocument();
    });

    it("ends where the project stands: the branch, uncommitted changes and work not merged yet", async () => {
      open({ branches: [makeBranchLine(), makeBranchLine({ id: "bl2", state: "merged", branch: "old" })] });
      const now = await region("Where it stands");
      expect(await now.findByText(/On main/)).toBeInTheDocument();
      expect(now.getByText(/1 uncommitted change/)).toBeInTheDocument();
      expect(await now.findByText("Not merged into main")).toBeInTheDocument();
      expect(now.getByText(/feature\/refunds/)).toBeInTheDocument();
      expect(now.getByText(/4 commits/)).toBeInTheDocument();
      expect(now.queryByText(/old/)).toBeNull();
    });
  });

  describe("what a model says", () => {
    it("offers to switch AI reasoning on, with questions closed until then", async () => {
      open();
      const explanation = await tab("Explanation");
      expect(explanation.getByRole("link", { name: "Switch on AI reasoning in Settings" })).toHaveAttribute("href", "/settings#ai-heading");
      const questions = await tab("Questions");
      expect(questions.getByRole("textbox", { name: "Ask about this project" })).toBeDisabled();
    });

    it("explains the project: each claim's label, confidence, reason and evidence by name, and what was dropped", async () => {
      const user = userEvent.setup();
      open(aiOn());
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: "Explain this project" }));
      expect(await s.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
      expect(s.getByText("Documented")).toBeInTheDocument();
      expect(s.getAllByText("High confidence")).toHaveLength(1);
      expect(s.getByText("The commit message says so.")).toBeInTheDocument();
      expect(await s.findByRole("button", { name: /feat: add payments through Stripe/ })).toBeInTheDocument();
      expect(s.getByText("Hypothetical")).toBeInTheDocument();
      expect(s.getByText("Lowered by Buddy")).toBeInTheDocument();
      expect(s.getByText(/An alternative to: payments built over several commits/)).toBeInTheDocument();
      expect(s.getByText("Who made the decision.")).toBeInTheDocument();
      expect(s.getByText("1 claim dropped by Buddy")).toBeInTheDocument();
      expect(s.getByText(/6 pieces of evidence sent, 2 left out for space/)).toBeInTheDocument();
      expect(screen.getByText(/doesn't prove the claim/)).toBeInTheDocument();
    });

    it("opens a claim's evidence: the commit, and the doc as the answer saw it", async () => {
      const user = userEvent.setup();
      open(explained());
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: /feat: add payments through Stripe/ }));
      const commit = await screen.findByRole("dialog", { name: "feat: add payments through Stripe" });
      expect(within(commit).getByText("Chose Stripe over PayPal for its API.")).toBeInTheDocument();
      expect(within(commit).getByText("src/payments.ts")).toBeInTheDocument();
      await user.click(within(commit).getByRole("button", { name: "Close" }));
      await user.click(s.getByRole("button", { name: /README\.md/ }));
      const doc = await screen.findByRole("dialog", { name: "README.md" });
      expect(within(doc).getByText(/Sells rare oolong tea/)).toBeInTheDocument();
      expect(within(doc).getByText(/has changed since/)).toBeInTheDocument();
    });

    it("opens counts Buddy worked out from the whole history, as collected now", async () => {
      const user = userEvent.setup();
      const claim = { text: "Ada Lovelace made most commits.", label: "observed" as const, confidence: "high" as const, confidenceReason: "Counted.", validation: "valid" as const, alternativeTo: null, evidence: [{ type: "fact" as const, name: "contributors" as const }, { type: "fact" as const, name: "history" as const }] };
      open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary", claims: [claim] }) });
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: "People by commits" }));
      const people = await screen.findByRole("dialog", { name: "People by commits" });
      expect(within(people).getByText(/Buddy counts these from the collected history/)).toBeInTheDocument();
      const rows = within(people).getAllByRole("row").map((r) => r.textContent);
      expect(rows[1]).toContain("Ada Lovelace");
      expect(rows[1]).toContain("80");
      expect(rows[3]).toContain("dependabot[bot] (bot)");
      await user.click(within(people).getByRole("button", { name: "Close" }));
      await user.click(s.getByRole("button", { name: "Counts from the whole history" }));
      const counts = await screen.findByRole("dialog", { name: "Counts from the whole history" });
      expect(within(counts).getByText(`86 commits by 2 people and 1 bot, ${span("2026-10-31T09:00:00.000Z", "2026-11-04T18:00:00.000Z")}.`)).toBeInTheDocument();
      expect(within(counts).getByText("3 merge commits: 2026: 3.")).toBeInTheDocument();
      expect(within(counts).getByText("3 branches: main, feature/refunds, origin/main.")).toBeInTheDocument();
      expect(within(counts).getByText(`1 tag, the latest v0.1.0 (${day("2026-11-01T12:00:00.000Z")}).`)).toBeInTheDocument();
    });

    it("names a commit it couldn't look up by its short id", async () => {
      open({ ...explained(), commits: {} });
      const s = await tab("Explanation");
      expect(await s.findByRole("button", { name: /commit c0ffee1/ })).toBeInTheDocument();
    });

    it("shows three pieces of evidence of a claim and offers the rest", async () => {
      const user = userEvent.setup();
      const many = Array.from({ length: 5 }, (_, i) => ({ type: "doc" as const, path: `docs/${i}.md`, blobSha: "b".repeat(40) }));
      const insight = makeInsight({ id: "s1", kind: "project_summary" });
      open({ ...aiOn(), summary: { ...insight, claims: [{ ...insight.claims[0]!, evidence: many }] } });
      const s = await tab("Explanation");
      expect(await s.findByRole("button", { name: /docs\/2\.md/ })).toBeInTheDocument();
      expect(s.queryByRole("button", { name: /docs\/3\.md/ })).toBeNull();
      await user.click(s.getByRole("button", { name: "Show 2 more" }));
      expect(s.getByRole("button", { name: /docs\/4\.md/ })).toBeInTheDocument();
    });

    it("selects a cited milestone candidate in the record, and the record says which are cited", async () => {
      const user = userEvent.setup();
      const insight = makeInsight({ id: "s1", kind: "project_summary" });
      open({ ...aiOn(), milestones: two(), summary: { ...insight, claims: [{ ...insight.claims[0]!, evidence: [{ type: "milestone", nodeId: "n1" }] }] } });
      await user.click(await screen.findByRole("button", { name: "Earlier period" }));
      const record = await region("The record");
      expect(await record.findByText("Cited by 1 claim")).toBeInTheDocument();
      // move away from #1, then let the explanation bring it back
      await user.click(record.getByRole("button", { name: "Later period" }));
      expect(record.getByRole("heading", { level: 3, name: /^#2 · / })).toBeInTheDocument();
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: `Milestone candidate #1, ${FIRST}` }));
      expect(record.getByRole("heading", { level: 3, name: `#1 · ${FIRST}` })).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("says when Buddy relabelled a claim by the kind of evidence it cites", async () => {
      const claim = { text: "Notes are kept in SQLite.", label: "documented" as const, confidence: "high" as const, confidenceReason: "Marked observed, but its evidence is what someone wrote (a commit message, doc or note), so Buddy labels it documented.", validation: "relabelled" as const, alternativeTo: null, evidence: [] };
      open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary", claims: [claim] }) });
      const s = await tab("Explanation");
      expect(await s.findByText("Relabelled by Buddy")).toHaveAttribute("title", "The model gave it a label that doesn't fit the kind of evidence it cites, so Buddy changed the label to match.");
      expect(s.queryByText("Lowered by Buddy")).toBeNull();
    });

    it("says when the explanation is out of date, and offers to make it again", async () => {
      open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary", stale: "The project has moved on: 3 new commits since it was made." }) });
      const s = await tab("Explanation");
      expect(await s.findByText(/The project has moved on: 3 new commits since it was made\./)).toBeInTheDocument();
      expect(s.getByRole("button", { name: "Explain again" })).toBeEnabled();
    });

    it("says which model makes the explanation and how much history it has to read", async () => {
      open(aiOn());
      const s = await tab("Explanation");
      expect(await s.findByText("Made by qwen2.5:1.5b at http://127.0.0.1:11434/v1.")).toBeInTheDocument();
      expect(s.getByText(/The history has 86 commits\./)).toBeInTheDocument();
    });

    it("says there is nothing to explain in a repository with no commits", async () => {
      const c = collectedState();
      open({ ...aiOn(), state: { ...c, collection: { ...c.collection, coverage: { ...c.collection.coverage!, commits: 0 } } }, activity: { unit: "day", from: null, counts: [] }, milestones: [] });
      const s = await tab("Explanation");
      expect(await s.findByText("There's no history to explain yet: the repository has no commits.")).toBeInTheDocument();
      expect(s.queryByRole("button", { name: "Explain this project" })).toBeNull();
    });

    it("marks the commits in the record that the explanation cites", async () => {
      const commits = chainCommits(2);
      const insight = makeInsight({ id: "s1", kind: "project_summary" });
      open({ ...aiOn(), milestones: [chain(2)], commits, summary: { ...insight, claims: [{ ...insight.claims[0]!, evidence: [{ type: "commit", sha: cs(1) }] }] } });
      const record = await region("The record");
      const list = within(await record.findByRole("list", { name: "Commits on main" }));
      const cited = await list.findByRole("button", { name: /change 1/ });
      expect(within(cited).getByText("Cited")).toBeInTheDocument();
      expect(within(list.getByRole("button", { name: /change 0/ })).queryByText("Cited")).toBeNull();
    });

    it("records your review of an explanation", async () => {
      const user = userEvent.setup();
      const api = open(explained());
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: "Confirm" }));
      expect(await s.findByText("Confirmed by you")).toBeInTheDocument();
      expect(api.calls.find((c) => c.url.endsWith("/insights/s1/review"))?.body).toEqual({ status: "confirmed" });
    });

    it("asks a question, keeps the conversation and continues it", async () => {
      const user = userEvent.setup();
      const api = open(aiOn());
      const questions = await tab("Questions");
      const box = questions.getByRole("textbox", { name: "Ask about this project" });
      await waitFor(() => expect(box).toBeEnabled()); // once the model settings say AI reasoning is on
      await user.type(box, "Why did we choose Stripe?");
      await user.click(questions.getByRole("button", { name: "Ask" }));
      expect(await questions.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
      expect(box).toHaveValue("");
      expect(screen.getByRole("tab", { name: "Questions (1)" })).toBeInTheDocument();
      expect(questions.getByRole("combobox", { name: "Conversation" })).toHaveDisplayValue("Why did we choose Stripe?");
      await user.type(box, "Who chose it?");
      await user.click(questions.getByRole("button", { name: "Ask" }));
      await waitFor(() => expect(questions.getAllByText("Stripe was chosen over PayPal for its API.")).toHaveLength(2));
      const asks = api.calls.filter((c) => c.url.endsWith("/ask")).map((c) => c.body);
      expect(asks).toEqual([{ question: "Why did we choose Stripe?" }, { question: "Who chose it?", conversationId: api.agents.history.conversations[0]!.id }]);
    });

    it("keeps a question being asked when you look at the explanation meanwhile", async () => {
      const user = userEvent.setup();
      open(aiOn());
      const questions = await tab("Questions");
      const box = questions.getByRole("textbox", { name: "Ask about this project" });
      await waitFor(() => expect(box).toBeEnabled());
      await user.type(box, "Half a question");
      await tab("Explanation");
      const again = await tab("Questions");
      expect(again.getByRole("textbox", { name: "Ask about this project" })).toHaveValue("Half a question");
    });

    it("keeps the question and offers to try again when the model fails", async () => {
      const user = userEvent.setup();
      const api = open({ ...aiOn(), answer: { code: "model_error", message: "The model's reply wasn't valid JSON.", status: 502 } });
      const questions = await tab("Questions");
      const box = questions.getByRole("textbox", { name: "Ask about this project" });
      await waitFor(() => expect(box).toBeEnabled());
      await user.type(box, "Why did we choose Stripe?");
      await user.click(questions.getByRole("button", { name: "Ask" }));
      expect(await questions.findByText("The model's reply wasn't valid JSON.")).toBeInTheDocument();
      expect(box).toHaveValue("Why did we choose Stripe?");
      api.agents.history.answer = makeInsight();
      await user.click(questions.getByRole("button", { name: "Try again" }));
      expect(await questions.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
    });

    it("opens an earlier conversation and deletes it after confirmation", async () => {
      const user = userEvent.setup();
      const api = open({
        ...aiOn(),
        conversations: [{ id: "c1", title: "Why Stripe?", createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z", turns: [{ id: "t1", question: "Why Stripe?", askedAt: "2026-12-17T10:00:00.000Z", answer: makeInsight() }] }],
      });
      const questions = await tab("Questions");
      const pick = await questions.findByRole("combobox", { name: "Conversation" });
      await waitFor(() => expect(within(pick).getByRole("option", { name: /Why Stripe\?/ })).toBeInTheDocument());
      await user.selectOptions(pick, "c1");
      expect(await questions.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
      await user.click(questions.getByRole("button", { name: "Delete this conversation…" }));
      await user.click(within(await screen.findByRole("dialog", { name: "Delete this conversation?" })).getByRole("button", { name: "Delete conversation" }));
      await waitFor(() => expect(api.agents.history.conversations).toEqual([]));
      await waitFor(() => expect(questions.queryByRole("combobox", { name: "Conversation" })).toBeNull()); // no conversations left to pick from
      expect(questions.queryByText("Stripe was chosen over PayPal for its API.")).toBeNull();
    });
  });
});
