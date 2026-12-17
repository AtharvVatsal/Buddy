import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";
import { makeFakeHistory, makeInsight, offState, type FakeHistory } from "@/test/fakeHistory";

const open = (history: Partial<FakeHistory> = {}) => {
  const api = fakeApi([project], {}, [], { history: makeFakeHistory(history) });
  renderApp("/history");
  return api;
};
const aiOn = () => ({ model: { ...makeFakeHistory().model, enabled: true } });
const section = async (name: string) => within(await screen.findByRole("region", { name }));

describe("the History page", () => {
  it("offers to collect a project's history that hasn't been collected", async () => {
    const user = userEvent.setup();
    const api = open({ state: offState() });
    expect(await screen.findByText("Buddy hasn't read this project's history yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Collect the history" }));
    expect(await screen.findByText(/86 commits/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: true });
  });

  it("shows what was collected, how the project developed and where it stands, with no model at all", async () => {
    open();
    expect(await screen.findByText(/86 commits · 2 branches · 1 contributor · 3 milestone candidates/)).toBeInTheDocument();
    expect(screen.getByText("Only branches on this computer are included.")).toBeInTheDocument();
    const developed = await section("How it developed");
    expect(await developed.findByText(/47 commits/)).toBeInTheDocument();
    expect(developed.getByText(/version 0\.1\.0 in CHANGELOG\.md/)).toBeInTheDocument();
    expect(developed.getByText("feat: start the shop")).toBeInTheDocument();
    const now = await section("Where it stands");
    expect(await now.findByText(/On main/)).toBeInTheDocument();
    expect(now.getByText(/1 uncommitted change/)).toBeInTheDocument();
    const explanation = await section("What this project is");
    expect(explanation.getByRole("link", { name: "Switch on AI reasoning in Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("textbox", { name: "Ask about this project" })).toBeDisabled();
  });

  it("explains the project, showing each claim's label, confidence, evidence and what was dropped", async () => {
    const user = userEvent.setup();
    open(aiOn());
    const s = await section("What this project is");
    await user.click(await s.findByRole("button", { name: "Explain this project" }));
    expect(await s.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
    expect(s.getByText("Documented")).toBeInTheDocument();
    expect(s.getByText("High confidence: The commit message says so.")).toBeInTheDocument();
    expect(s.getByText("Hypothetical")).toBeInTheDocument();
    expect(s.getByText("Lowered by Buddy")).toBeInTheDocument();
    expect(s.getByText(/An alternative to: payments built over several commits/)).toBeInTheDocument();
    expect(s.getByText("Who made the decision.")).toBeInTheDocument();
    expect(s.getByText("1 claim dropped by Buddy")).toBeInTheDocument();
    expect(s.getByText(/6 pieces of evidence sent, 2 left out for space/)).toBeInTheDocument();
    expect(s.getByText(/doesn't prove the claim/)).toBeInTheDocument();
  });

  it("opens a claim's evidence: the commit, and the doc as the answer saw it", async () => {
    const user = userEvent.setup();
    open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary" }) });
    const s = await section("What this project is");
    await user.click(await s.findByRole("button", { name: "Open commit c0ffee1" }));
    const commit = await screen.findByRole("dialog", { name: "feat: add payments through Stripe" });
    expect(within(commit).getByText("Chose Stripe over PayPal for its API.")).toBeInTheDocument();
    expect(within(commit).getByText("src/payments.ts")).toBeInTheDocument();
    await user.click(within(commit).getByRole("button", { name: "Close" }));
    await user.click(s.getByRole("button", { name: "Open README.md" }));
    const doc = await screen.findByRole("dialog", { name: "README.md" });
    expect(within(doc).getByText(/Sells rare oolong tea/)).toBeInTheDocument();
    expect(within(doc).getByText(/has changed since/)).toBeInTheDocument();
  });

  it("asks a question, keeps the conversation and continues it", async () => {
    const user = userEvent.setup();
    const api = open(aiOn());
    const box = await screen.findByRole("textbox", { name: "Ask about this project" });
    await waitFor(() => expect(box).toBeEnabled()); // once the model settings say AI reasoning is on
    await user.type(box, "Why did we choose Stripe?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    const questions = await section("Questions");
    expect(await questions.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
    expect(box).toHaveValue("");
    expect(questions.getByRole("button", { name: /Why did we choose Stripe\?/ })).toBeInTheDocument();
    await user.type(box, "Who chose it?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(questions.getAllByText("Stripe was chosen over PayPal for its API.")).toHaveLength(2));
    const asks = api.calls.filter((c) => c.url.endsWith("/ask")).map((c) => c.body);
    expect(asks).toEqual([{ question: "Why did we choose Stripe?" }, { question: "Who chose it?", conversationId: api.agents.history.conversations[0]!.id }]);
  });

  it("keeps the question and offers to try again when the model fails", async () => {
    const user = userEvent.setup();
    const api = open({ ...aiOn(), answer: { code: "model_error", message: "The model's reply wasn't valid JSON.", status: 502 } });
    const box = await screen.findByRole("textbox", { name: "Ask about this project" });
    await waitFor(() => expect(box).toBeEnabled()); // once the model settings say AI reasoning is on
    await user.type(box, "Why did we choose Stripe?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("The model's reply wasn't valid JSON.")).toBeInTheDocument();
    expect(box).toHaveValue("Why did we choose Stripe?");
    api.agents.history.answer = makeInsight();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Stripe was chosen over PayPal for its API.")).toBeInTheDocument();
  });

  it("says when the explanation is out of date, and offers to make it again", async () => {
    open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary", stale: "The project has moved on: 3 new commits since it was made." }) });
    const s = await section("What this project is");
    expect(await s.findByText(/The project has moved on: 3 new commits since it was made\./)).toBeInTheDocument();
    expect(s.getByRole("button", { name: "Explain again" })).toBeEnabled();
  });

  it("records your review of an explanation", async () => {
    const user = userEvent.setup();
    const api = open({ ...aiOn(), summary: makeInsight({ id: "s1", kind: "project_summary" }) });
    const s = await section("What this project is");
    await user.click(await s.findByRole("button", { name: "Confirm" }));
    expect(await s.findByText("Confirmed by you")).toBeInTheDocument();
    expect(api.calls.find((c) => c.url.endsWith("/insights/s1/review"))?.body).toEqual({ status: "confirmed" });
  });

  it("deletes a conversation after confirmation", async () => {
    const user = userEvent.setup();
    const api = open({
      ...aiOn(),
      conversations: [{ id: "c1", title: "Why Stripe?", createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z", turns: [{ id: "t1", question: "Why Stripe?", askedAt: "2026-12-17T10:00:00.000Z", answer: makeInsight() }] }],
    });
    const questions = await section("Questions");
    await user.click(await questions.findByRole("button", { name: /Why Stripe\?/ }));
    await user.click(await questions.findByRole("button", { name: "Delete this conversation…" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Delete this conversation?" })).getByRole("button", { name: "Delete conversation" }));
    await waitFor(() => expect(api.agents.history.conversations).toEqual([]));
    expect(questions.queryByRole("button", { name: /Why Stripe\?/ })).toBeNull();
  });
});
