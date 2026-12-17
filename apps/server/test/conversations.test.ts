import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbClaimEvidence, kbClaims, kbCommits, kbDocs, kbInsights, kbMessages, kbNodes, memories } from "@buddy/database";
import { AskResultSchema, ConversationSchema, ConversationSummarySchema, type AskResult } from "@buddy/shared";
import type { TestApp } from "./helpers";
import { collectedShop, evidence, startFakeModel, type FakeModel } from "./model-fixture";

let t: TestApp;
let fake: FakeModel;
let id: string;

beforeEach(async () => {
  fake = await startFakeModel();
  ({ t, id } = await collectedShop(fake));
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

const base = () => `/api/projects/${id}/intelligence`;
async function ask(question: string, conversationId?: string): Promise<AskResult> {
  const res = await t.call({ method: "POST", url: `${base()}/ask`, payload: { question, ...(conversationId ? { conversationId } : {}) } });
  expect(res.statusCode).toBe(200);
  return AskResultSchema.parse(res.json());
}
const list = async () => ConversationSummarySchema.array().parse((await t.call(`${base()}/conversations`)).json());
const read = async (cid: string) => ConversationSchema.parse((await t.call(`${base()}/conversations/${cid}`)).json());

describe("conversations", () => {
  it("keeps each question with its answer, and reads them back as they were given", async () => {
    const first = await ask("Why did we choose Stripe for payments?");
    expect(first.turn.question).toBe("Why did we choose Stripe for payments?");
    expect(first.turn.answer.claims).toHaveLength(2);
    expect(await list()).toEqual([expect.objectContaining({ id: first.conversationId, title: "Why did we choose Stripe for payments?", turns: 1 })]);

    const second = await ask("Who chose it?", first.conversationId);
    expect(second.conversationId).toBe(first.conversationId);
    const conversation = await read(first.conversationId);
    expect(conversation.turns.map((turn) => turn.question)).toEqual(["Why did we choose Stripe for payments?", "Who chose it?"]);
    expect(conversation.turns[0]).toEqual(first.turn);
    expect(conversation.turns[1]).toEqual(second.turn);
    expect(conversation.turns[0]!.answer).toMatchObject({ kind: "answer", model: "tiny", reviewStatus: "unreviewed", stale: null, cannotTell: ["Who made the decision."] });

    const other = await ask("What does the shop sell?");
    expect((await list()).map((c) => [c.id, c.turns])).toEqual([
      [other.conversationId, 1],
      [first.conversationId, 2],
    ]);
  });

  it("sends a follow-up with the earlier questions, which also find its evidence, and never the earlier answers", async () => {
    const first = await ask("Why did we choose Stripe for payments?");
    await ask("And why was that?", first.conversationId);
    const [a, b] = fake.chats().map((c) => c.body!);
    const followUp = b!.messages.find((m) => m.role === "user")!.content;
    expect(followUp).toContain("Why did we choose Stripe for payments?");
    expect(followUp).toContain("And why was that?");
    expect(followUp).not.toContain("Stripe was chosen over PayPal for its API."); // the earlier answer's claim
    expect([...evidence(b!).values()].map((v) => v.ref)).toEqual([...evidence(a!).values()].map((v) => v.ref));
  });

  it("only continues a conversation of the same project", async () => {
    const res = await t.call({ method: "POST", url: `${base()}/ask`, payload: { question: "Why Stripe?", conversationId: "nope" } });
    expect(res.statusCode).toBe(404);
    expect(fake.chats()).toEqual([]);
  });

  it("keeps an answer whose claims all failed the checks, with what didn't hold up", async () => {
    fake.behaviour = "all-made-up";
    const out = await ask("Why did we choose Stripe for payments?");
    expect(out.turn.answer.claims).toEqual([]);
    expect(out.turn.answer.dropped).toEqual([{ text: "A security audit required it.", reason: "It cited no evidence Buddy supplied (E999)." }]);
    expect((await read(out.conversationId)).turns[0]!.answer).toEqual(out.turn.answer);
  });

  it("stores nothing, not even the question, when the request fails", async () => {
    const first = await ask("Why did we choose Stripe for payments?");
    fake.behaviour = "junk";
    expect((await t.call({ method: "POST", url: `${base()}/ask`, payload: { question: "Who chose it?", conversationId: first.conversationId } })).statusCode).toBe(502);
    expect((await t.call({ method: "POST", url: `${base()}/ask`, payload: { question: "A new one" } })).statusCode).toBe(502);
    expect((await list()).map((c) => c.turns)).toEqual([1]);
  });

  it("stores the question with secrets taken out", async () => {
    const out = await ask(`Is the key sk-live-${"q".repeat(30)} still used?`);
    expect(out.turn.question).toBe("Is the key [redacted] still used?");
    expect((await list())[0]!.title).toBe("Is the key [redacted] still used?");
    expect(JSON.stringify(t.database.db.select().from(kbMessages).all())).not.toContain("sk-live-");
  });

  it("deletes one conversation or all of them, with their answers, and nothing the project knows", async () => {
    const one = await ask("Why did we choose Stripe for payments?");
    const two = await ask("What does the shop sell?");
    const db = t.database.db;
    const counts = () => [kbCommits, kbDocs, kbNodes, memories].map((table) => db.select().from(table).all().length);
    const before = counts();
    const claimsOf = (insightId: string) => db.select({ id: kbClaims.id }).from(kbClaims).where(eq(kbClaims.insightId, insightId)).all().map((c) => c.id);
    const oneClaims = claimsOf(one.turn.answer.id);

    expect((await t.call({ method: "DELETE", url: `${base()}/conversations/${one.conversationId}` })).statusCode).toBe(204);
    expect((await t.call(`${base()}/conversations/${one.conversationId}`)).statusCode).toBe(404);
    expect(db.select().from(kbInsights).where(eq(kbInsights.id, one.turn.answer.id)).all()).toEqual([]);
    expect(db.select().from(kbClaimEvidence).where(inArray(kbClaimEvidence.claimId, oneClaims)).all()).toEqual([]);
    expect((await list()).map((c) => c.id)).toEqual([two.conversationId]);

    expect((await t.call({ method: "DELETE", url: `${base()}/conversations` })).statusCode).toBe(204);
    expect(await list()).toEqual([]);
    expect(db.select().from(kbInsights).where(and(eq(kbInsights.projectId, id), eq(kbInsights.kind, "answer"))).all()).toEqual([]);
    expect(counts()).toEqual(before);
    expect((await t.call({ method: "DELETE", url: `${base()}/conversations/${one.conversationId}` })).statusCode).toBe(404);
  });

  it("records your review of an answer", async () => {
    const out = await ask("Why did we choose Stripe for payments?");
    const review = (insightId: string, status: unknown) => t.call({ method: "PUT", url: `${base()}/insights/${insightId}/review`, payload: { status } });
    const res = await review(out.turn.answer.id, "confirmed");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: out.turn.answer.id, reviewStatus: "confirmed" });
    expect((await read(out.conversationId)).turns[0]!.answer!.reviewStatus).toBe("confirmed");
    expect((await review(out.turn.answer.id, "verified")).statusCode).toBe(400);
    expect((await review("nope", "rejected")).statusCode).toBe(404);
  });
});
