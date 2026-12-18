import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbInsights } from "@buddy/database";
import { InsightSchema, ProjectSummarySchema } from "@buddy/shared";
import type { TestApp } from "./helpers";
import { collectedShop, startFakeModel, type FakeModel } from "./model-fixture";

let t: TestApp;
let fake: FakeModel;
let id: string;

beforeEach(async () => {
  fake = await startFakeModel();
  ({ t, id } = await collectedShop(fake));
  // cites the README and a milestone, whatever ids they got
  fake.answer = (items) => {
    const find = (what: string) => [...items].find(([, v]) => String(v.what).includes(what))?.[0];
    const readme = [...items].find(([, v]) => JSON.stringify(v).includes("Sells rare oolong tea"))?.[0];
    return {
      claims: [
        { text: "The shop sells rare oolong tea.", label: "documented", confidence: "high", confidenceReason: "The README says so.", evidence: [readme], alternativeTo: null },
        { text: "Milestone candidate #1 is ongoing, with 3 commits.", label: "observed", confidence: "medium", confidenceReason: "One milestone candidate.", evidence: [find("milestone")], alternativeTo: null },
      ],
      cannotTell: ["Who uses the shop."],
    };
  };
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

const url = () => `/api/projects/${id}/intelligence/summary`;
const current = async () => ProjectSummarySchema.parse((await t.call(url())).json()).summary;
async function explain() {
  const res = await t.call({ method: "POST", url: url() });
  expect(res.statusCode).toBe(200);
  return InsightSchema.parse(res.json());
}

describe("the project explanation", () => {
  it("explains the project from its docs, milestones and history, and keeps the explanation", async () => {
    expect(await current()).toBeNull();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const summary = await explain();
    expect(summary).toMatchObject({ kind: "project_summary", reviewStatus: "unreviewed", stale: null, cannotTell: ["Who uses the shop."] });
    expect(summary.claims.map((c) => [c.label, c.validation, c.evidence[0]!.type])).toEqual([
      ["documented", "valid", "doc"],
      ["observed", "valid", "milestone"],
    ]);
    const [request] = fake.chats();
    expect(request!.body!.messages[0]!.content).toContain("what the software does");
    const sent = JSON.stringify(request!.body);
    expect(sent).toContain("Sells rare oolong tea");
    expect(sent).toContain("milestone candidate #1");
    expect(sent).toContain("feat: start the shop"); // the first commit
    expect(sent).toContain("fix: payments rounding"); // the latest
    expect(sent).not.toContain("sk-live-");
    expect(await current()).toEqual(summary);
  });

  it("keeps the earlier explanation, superseded by the new one, when it is made again", async () => {
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const first = await explain();
    const second = await explain();
    expect(await current()).toEqual(second);
    expect(t.database.db.select().from(kbInsights).where(eq(kbInsights.id, first.id)).get()).toMatchObject({ supersededBy: second.id });
  });

  it("stays when conversations are deleted, and can be reviewed", async () => {
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const summary = await explain();
    await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/ask`, payload: { question: "Why Stripe?" } });
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}/intelligence/conversations` })).statusCode).toBe(204);
    expect((await current())?.id).toBe(summary.id);
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/insights/${summary.id}/review`, payload: { status: "rejected" } });
    expect((await current())?.reviewStatus).toBe("rejected");
  });

  it("asks nothing while AI reasoning is off", async () => {
    const res = await t.call({ method: "POST", url: url() });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("AI reasoning is switched off. Switch it on in the model provider settings first.");
    expect(fake.requests).toEqual([]);
    expect(await current()).toBeNull();
  });
});
