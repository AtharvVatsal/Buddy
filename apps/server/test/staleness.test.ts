import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbInsights } from "@buddy/database";
import { AskResultSchema, ConversationSchema, ProjectSummarySchema, type Insight } from "@buddy/shared";
import { DERIVED_VERSION } from "../src/modules/intelligence/ingest";
import { git, type TestApp } from "./helpers";
import { collectedShop, commit, recollect, startFakeModel, type FakeModel } from "./model-fixture";

let t: TestApp;
let fake: FakeModel;
let id: string;
let dir: string;
/** What the fake model cites: the first evidence item whose text contains this. */
let cite = "Chose Stripe";

beforeEach(async () => {
  fake = await startFakeModel();
  ({ t, id, dir } = await collectedShop(fake));
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
  cite = "Chose Stripe";
  fake.answer = (items) => {
    const ref = [...items].find(([, v]) => JSON.stringify(v).includes(cite))?.[0];
    return { claims: [{ text: "Something it rests on.", label: "documented", confidence: "high", confidenceReason: "Stated.", evidence: [ref], alternativeTo: null }], cannotTell: [] };
  };
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

async function ask(question = "Why did we choose Stripe for payments?") {
  const res = await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/ask`, payload: { question } });
  expect(res.statusCode).toBe(200);
  const out = AskResultSchema.parse(res.json());
  expect(out.turn.answer.claims).toHaveLength(1);
  expect(out.turn.answer.stale).toBeNull();
  return out;
}
async function answerOf(conversationId: string): Promise<Insight> {
  return ConversationSchema.parse((await t.call(`/api/projects/${id}/intelligence/conversations/${conversationId}`)).json()).turns[0]!.answer!;
}
const stored = (insightId: string) => t.database.db.select().from(kbInsights).where(eq(kbInsights.id, insightId)).get()!;

describe("stale answers", () => {
  it("are marked when a doc they cite changes, and the mark is recorded after collection", async () => {
    cite = "Sells rare oolong tea";
    const out = await ask("What does the shop sell?");
    commit(dir, "docs: the shop sells green tea now", { "README.md": "# Shop\n\nSells green tea.\n" });
    await recollect(t, id);
    const answer = await answerOf(out.conversationId);
    expect(answer.stale).toBe("A doc it cites (README.md) has changed since.");
    expect(answer.claims).toHaveLength(1); // still readable
    expect(stored(answer.id)).toMatchObject({ stale: true, staleReason: "A doc it cites (README.md) has changed since." });
  });

  it("are marked when a commit they cite is no longer on any branch", async () => {
    const out = await ask();
    const sha = out.turn.answer.claims[0]!.evidence[0]!.type === "commit" ? out.turn.answer.claims[0]!.evidence[0]!.sha : "";
    git(dir, "reset", "-q", "--hard", "HEAD~2");
    commit(dir, "feat: payments, done differently", { "src/payments.ts": "p3\n" });
    await recollect(t, id);
    expect((await answerOf(out.conversationId)).stale).toBe(`A commit it cites (${sha.slice(0, 7)}) is no longer on any branch.`);
  });

  it("are marked when a note they cite is edited or deleted, without waiting for collection", async () => {
    cite = "says the team";
    const out = await ask("Where does payment code live?");
    const note = out.turn.answer.claims[0]!.evidence[0]!;
    expect(note.type).toBe("note");
    const memoryId = note.type === "note" ? note.memoryId : "";
    await new Promise((resolve) => setTimeout(resolve, 5)); // an edit in the same millisecond can't be told apart
    await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${memoryId}`, payload: { content: "Payment code now lives in two modules." } });
    expect((await answerOf(out.conversationId)).stale).toBe("A note it cites was edited since.");
    await t.call({ method: "DELETE", url: `/api/projects/${id}/memories/${memoryId}` });
    expect((await answerOf(out.conversationId)).stale).toBe("A note it cites was deleted.");
  });

  it("are marked when an older version of Buddy's analysis made them", async () => {
    const out = await ask();
    t.database.db.update(kbInsights).set({ analysisVersion: DERIVED_VERSION - 1 }).where(eq(kbInsights.id, out.turn.answer.id)).run();
    expect((await answerOf(out.conversationId)).stale).toBe("It was made by an earlier version of Buddy's analysis; making it again may give a different result.");
  });

  it("stay current when nothing they cite changed, though the project moved on", async () => {
    const out = await ask();
    commit(dir, "feat: gift cards", { "src/gift.ts": "g\n" });
    await recollect(t, id);
    expect((await answerOf(out.conversationId)).stale).toBeNull();
  });

  it("include the project explanation once the project has moved on", async () => {
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/summary` });
    expect(res.statusCode).toBe(200);
    const summary = async () => ProjectSummarySchema.parse((await t.call(`/api/projects/${id}/intelligence/summary`)).json()).summary!;
    expect((await summary()).stale).toBeNull();
    commit(dir, "feat: gift cards", { "src/gift.ts": "g\n" });
    commit(dir, "feat: loyalty points", { "src/points.ts": "l\n" });
    await recollect(t, id);
    expect((await summary()).stale).toBe("The project has moved on: 2 new commits since it was made.");
  });
});
