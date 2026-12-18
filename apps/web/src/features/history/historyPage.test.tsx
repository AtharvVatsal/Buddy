import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";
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

describe("the History page", () => {
  it("offers to collect a project's history that hasn't been collected", async () => {
    const user = userEvent.setup();
    const api = open({ state: offState() });
    expect(await screen.findByText("Buddy hasn't read this project's history yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Collect the history" }));
    expect(await screen.findByText(/86 commits/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: true });
  });

  describe("the record", () => {
    it("says what was collected in a sentence, with what the history can't show", async () => {
      open();
      const record = await region("The record");
      expect(await record.findByText(`86 commits by 1 contributor since ${day("2026-10-31T09:00:00.000Z")}.`)).toBeInTheDocument();
      expect(record.getByText(/2 branches, no tags, 6 fixes and 12 docs read\./)).toBeInTheDocument();
      expect(record.getByText("Only branches on this computer are included.")).toBeInTheDocument();
    });

    it("writes large histories' numbers with separators", async () => {
      const big = collectedState();
      open({ state: { ...big, collection: { ...big.collection, coverage: { ...big.collection.coverage!, commits: 53292, people: 3822, fixes: 24177, merges: 656, tags: 528 } } } });
      const record = await region("The record");
      expect(await record.findByText(/^53,292 commits by 3,822 contributors since/)).toBeInTheDocument();
      expect(record.getByText(/528 tags, 656 merges, 24,177 fixes/)).toBeInTheDocument();
    });

    it("names each merged branch once", async () => {
      open({ milestones: [makeMilestone({ events: { merges: ["master", "patch-1", "master"].map((branch, i) => ({ sha: String(i).repeat(40), branch, commits: 1 })), mergeCount: 444, newModules: [], newModuleCount: 0 } })] });
      const developed = await region("How it developed");
      expect(await developed.findByText("444 merges brought in master, patch-1 and others")).toBeInTheDocument();
    });

    it("draws the commits over time, names the busiest day and offers the counts as a table", async () => {
      const user = userEvent.setup();
      open();
      const record = await region("The record");
      expect(await record.findByRole("img", { name: `Commits per day from ${D("2026-10-31")} to ${D("2026-11-04")}. Busiest: ${D("2026-11-04")}, 39 commits.` })).toBeInTheDocument();
      expect(record.getByText("Commits per day")).toBeInTheDocument();
      await user.click(record.getByText("Commits per day as a table"));
      const table = record.getByRole("table");
      expect(within(table).getAllByRole("row").map((r) => r.textContent)).toEqual(["DayCommits", `${D("2026-10-31")}30`, `${D("2026-11-01")}17`, `${D("2026-11-04")}39`]);
    });

    it("says when there are no commits to draw", async () => {
      open({ activity: { unit: "day", from: null, counts: [] } });
      const record = await region("The record");
      expect(await record.findByText("No commit a branch or tag reaches, so there's nothing to draw.")).toBeInTheDocument();
    });

    it("selects a milestone candidate from the chart, and again from the timeline to let it go", async () => {
      const user = userEvent.setup();
      open();
      const record = await region("The record");
      await user.click(await record.findByRole("button", { name: `Milestone candidate #1: ${FIRST}, 47 commits` }));
      const developed = await region("How it developed");
      const row = developed.getByRole("button", { name: new RegExp(`^#1, ${esc(FIRST)}`) });
      expect(row).toHaveAttribute("aria-pressed", "true");
      await user.click(row);
      expect(row).toHaveAttribute("aria-pressed", "false");
    });
  });

  describe("how it developed", () => {
    it("shows each milestone candidate with what ended it, the areas it touched and its first and last commit", async () => {
      open({
        milestones: [
          makeMilestone(),
          makeMilestone({
            id: "n2",
            index: 2,
            startedAt: "2026-12-10T09:00:00.000Z",
            endedAt: "2026-12-17T09:00:00.000Z",
            ongoing: true,
            ends: [],
            commits: 39,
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
        ],
      });
      const developed = await region("How it developed");
      expect(await developed.findByRole("button", { name: new RegExp(`^#1, ${esc(FIRST)}, 47 commits`) })).toBeInTheDocument();
      expect(developed.getByText("Version 0.1.0 in CHANGELOG.md")).toBeInTheDocument();
      expect(developed.getByText("38 quiet days")).toBeInTheDocument();
      expect(developed.getByRole("button", { name: new RegExp(`^#2, ${esc(day("2026-12-10T09:00:00.000Z"))} – now, 39 commits`) })).toBeInTheDocument();
      expect(developed.getByText("ongoing")).toBeInTheDocument();
      expect(developed.getByRole("img", { name: "apps/web: 30 of 39 commits" })).toBeInTheDocument();
      expect(developed.getByText("Ada 30, Grace 9")).toBeInTheDocument();
      expect(developed.getByText("1 merge brought in login")).toBeInTheDocument();
      expect(developed.getByText("New: apps/web")).toBeInTheDocument();
      expect(developed.getByRole("button", { name: "First commit: feat: a web shop" })).toBeInTheDocument();
      expect(developed.getByRole("button", { name: "Last commit: docs: how to order" })).toBeInTheDocument();
    });

    it("opens a milestone's first commit", async () => {
      const user = userEvent.setup();
      open({ commits: { [SHA]: makeCommitDetail(), ["a".repeat(40)]: makeCommitDetail({ sha: "a".repeat(40), subject: "feat: start the shop", body: "The very first commit." }) } });
      const developed = await region("How it developed");
      await user.click(await developed.findByRole("button", { name: "First commit: feat: start the shop" }));
      expect(within(await screen.findByRole("dialog", { name: "feat: start the shop" })).getByText("The very first commit.")).toBeInTheDocument();
    });

    it("shows the latest eight of a long history and offers the earlier ones", async () => {
      const user = userEvent.setup();
      open({ milestones: Array.from({ length: 12 }, (_, i) => makeMilestone({ id: `n${i + 1}`, index: i + 1, ends: [{ kind: "tag", name: `v${i + 1}`, label: "observed" }] })) });
      const developed = await region("How it developed");
      expect(await developed.findByRole("button", { name: /^#12,/ })).toBeInTheDocument();
      expect(developed.queryByRole("button", { name: /^#4,/ })).toBeNull();
      await user.click(developed.getByRole("button", { name: "Show 4 earlier milestone candidates" }));
      expect(developed.getByRole("button", { name: /^#1,/ })).toBeInTheDocument();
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
      expect(explanation.getByRole("link", { name: "Switch on AI reasoning in Settings" })).toHaveAttribute("href", "/settings");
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

    it("points a cited milestone candidate out on the timeline, and the timeline says which are cited", async () => {
      const user = userEvent.setup();
      const insight = makeInsight({ id: "s1", kind: "project_summary" });
      open({ ...aiOn(), summary: { ...insight, claims: [{ ...insight.claims[0]!, evidence: [{ type: "milestone", nodeId: "n1" }] }] } });
      const developed = await region("How it developed");
      expect(await developed.findByText("Cited by 1 claim")).toBeInTheDocument();
      const s = await tab("Explanation");
      await user.click(await s.findByRole("button", { name: `Milestone candidate #1, ${FIRST}` }));
      expect(developed.getByRole("button", { name: /^#1,/ })).toHaveAttribute("aria-pressed", "true");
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
