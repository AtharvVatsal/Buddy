import { PassThrough } from "node:stream";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TraceStateSchema, type TraceState } from "@buddy/shared";
import type { TestApp } from "./helpers";
import { architectureUrl, makeOverview, PROPOSAL, readState, shopApp } from "./architecture-fixture";
import { startFakeModel, type Chat, type FakeModel } from "./model-fixture";

const TRACE_SYSTEM = "You explain how something happens";
const isTrace = (body: Chat | null) => body!.messages[0]!.content.startsWith(TRACE_SYSTEM);
const TRACE_ANSWER = {
  steps: [
    { from: "customer", to: "web", what: "places an order" },
    { from: "api", to: "store", what: "saves the order" },
    { from: "store", to: "api", what: "confirms it" },
    { from: "payments", to: "store", what: "records the payment" },
  ],
  cannotTell: "The diagram doesn't show how payments are retried.",
};

let fake: FakeModel;
let t: TestApp;
let id: string;
let logs: string[];

async function setUp() {
  fake = await startFakeModel();
  fake.answer = (_items, body) => (isTrace(body) ? TRACE_ANSWER : PROPOSAL);
  logs = [];
  const stream = new PassThrough();
  stream.on("data", (chunk: Buffer) => logs.push(chunk.toString()));
  ({ t, id } = await shopApp(fake, stream));
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
  return (await makeOverview(t, id)).diagram!.id;
}
afterEach(async () => {
  await t.close();
  await fake.close();
});

const tracesUrl = (view: string) => `/api/projects/${id}/architecture/views/${encodeURIComponent(view)}/traces`;
const trace = (view: string, question: string) => t.call({ method: "POST", url: tracesUrl(view), payload: { question } });
async function traces(view: string): Promise<TraceState> {
  const res = await t.call(tracesUrl(view));
  expect(res.statusCode, res.body).toBe(200);
  return TraceStateSchema.parse(res.json());
}
async function settled(view: string): Promise<TraceState> {
  await vi.waitFor(async () => expect((await traces(view)).generating).toBeNull(), { timeout: 10_000, interval: 25 });
  return traces(view);
}
const traceChats = () => fake.chats().filter((c) => isTrace(c.body));
const userText = (c: { body: Chat | null }) => c.body!.messages.find((m) => m.role === "user")!.content;

describe("tracing a flow", () => {
  it("traces a flow in the background and stores the checked steps", async () => {
    const view = await setUp();
    const res = await trace(view, "How is an order saved?");
    expect(res.statusCode, res.body).toBe(202);
    expect(TraceStateSchema.parse(res.json()).generating).toMatchObject({ question: "How is an order saved?" });
    const s = await settled(view);
    expect(s.failure).toBeNull();
    expect(s.traces).toHaveLength(1);
    const [flow] = s.traces;
    expect(flow).toMatchObject({ viewId: view, question: "How is an order saved?", model: "tiny", cannotTell: "The diagram doesn't show how payments are retried.", stale: null });
    expect(flow!.steps.map((x) => [x.from, x.to, x.origin, x.reverse])).toEqual([
      ["customer", "web", "inferred", false],
      ["api", "store", "detected", false],
      ["store", "api", "inferred", true],
    ]);
    expect(flow!.steps[1]!.evidence.length).toBeGreaterThan(0);
    expect(flow!.dropped).toEqual([`"payments" isn't a component of this diagram, so the step "records the payment" was left out.`]);
    expect(flow!.context).toEqual({ local: true, components: PROPOSAL.nodes.length, withheld: 0, attempts: 1 });
    const sent = userText(traceChats()[0]!);
    expect(sent).toContain("Question: How is an order saved?");
    expect(sent).toContain('"id":"store","label":"Order store"');
  });

  it("blanks a secret in the question before sending and storing it, and logs no text", async () => {
    const view = await setUp();
    const secret = `ghp_${"a1B2".repeat(9)}`;
    expect((await trace(view, `How does the order store use ${secret}?`)).statusCode).toBe(202);
    const s = await settled(view);
    expect(s.traces[0]!.question).toBe("How does the order store use [redacted]?");
    expect(userText(traceChats()[0]!)).not.toContain(secret);
    const lines = logs.filter((l) => l.includes("architecture-trace"));
    expect(lines.length).toBeGreaterThan(0);
    expect(logs.join("")).not.toContain("order store use");
    expect(logs.join("")).not.toContain(secret);
  });

  it("says why a flow can't be traced: AI off, an older diagram, file paths off", async () => {
    const older = await setUp();
    await new Promise((r) => setTimeout(r, 5));
    const newest = (await makeOverview(t, id)).diagram!.id;
    const before = fake.chats().length;

    expect((await traces(older)).blocked).toBe("Flows are traced on the newest diagram of this level.");
    const old = await trace(older, "q");
    expect(old.statusCode).toBe(409);
    expect(old.json().error.message).toBe("Flows are traced on the newest diagram of this level.");

    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { local: { filePaths: false } } });
    const paths = await trace(newest, "q");
    expect(paths.statusCode).toBe(409);
    expect(paths.json().error.message).toBe("A flow is traced from the components' paths, and file paths are switched off for local endpoints. Switch them on in the project's data controls.");

    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: false } });
    const off = "AI reasoning is switched off. Switch it on in Settings to trace a flow.";
    expect((await traces(newest)).blocked).toBe(off);
    const res = await trace(newest, "q");
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(off);
    expect(fake.chats()).toHaveLength(before);
  });

  it("runs one model request at a time per project: a flow blocks a diagram", async () => {
    const view = await setUp();
    fake.behaviour = "slow";
    expect((await trace(view, "q")).statusCode).toBe(202);
    expect((await traces(view)).generating).not.toBeNull();
    const diagram = await t.call({ method: "POST", url: architectureUrl(id), payload: {} });
    expect(diagram.statusCode).toBe(409);
    expect(diagram.json().error.message).toBe("A flow is already being traced for this project.");
    expect((await readState(t, id)).generating).toBeNull();
  });

  it("runs one model request at a time per project: a diagram blocks a flow", async () => {
    const view = await setUp();
    fake.behaviour = "slow";
    expect((await t.call({ method: "POST", url: architectureUrl(id), payload: {} })).statusCode).toBe(202);
    const res = await trace(view, "q");
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("A diagram is already being made for this project.");
    expect((await traces(view)).generating).toBeNull();
  });

  it("refuses to delete a diagram while a flow is traced on it", async () => {
    const view = await setUp();
    fake.behaviour = "slow";
    expect((await trace(view, "q")).statusCode).toBe(202);
    const res = await t.call({ method: "DELETE", url: `/api/projects/${id}/architecture/views/${view}` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("A flow is being traced on this diagram. Delete it when that finishes.");
    expect((await readState(t, id)).diagram!.id).toBe(view);
  });

  it("keeps nothing when the model fails, and says why", async () => {
    const view = await setUp();
    fake.behaviour = "junk";
    expect((await trace(view, "q")).statusCode).toBe(202);
    const s = await settled(view);
    expect(s.traces).toEqual([]);
    expect(s.failure!.message).toMatch(/^The model didn't give a usable answer in 3 attempts\./);
    fake.behaviour = "answer";
    expect((await trace(view, "q")).statusCode).toBe(202);
    expect((await traces(view)).failure).toBeNull();
  });

  it("marks a trace out of date when its diagram is replaced, and deletes it with its diagram", async () => {
    const first = await setUp();
    expect((await trace(first, "q")).statusCode).toBe(202);
    await settled(first);
    await new Promise((r) => setTimeout(r, 5));
    await makeOverview(t, id);
    expect((await traces(first)).traces[0]!.stale).toBe("A newer diagram of this level was made since; the steps refer to this one.");
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}/architecture/views/${first}` })).statusCode).toBe(204);
    expect((await t.call(tracesUrl(first))).statusCode).toBe(404);
    expect(t.database.db.all<{ n: number }>(sql`select count(*) as n from architecture_traces`)[0]!.n).toBe(0);
  });

  it("deletes one traced flow", async () => {
    const view = await setUp();
    expect((await trace(view, "q")).statusCode).toBe(202);
    const flow = (await settled(view)).traces[0]!;
    const url = `/api/projects/${id}/architecture/traces/${flow.id}`;
    expect((await t.call({ method: "DELETE", url })).statusCode).toBe(204);
    expect((await traces(view)).traces).toEqual([]);
    const again = await t.call({ method: "DELETE", url });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.message).toBe("That flow isn't kept any more.");
  });

  it("leaves out components the data controls hold back", async () => {
    const view = await setUp();
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { excludedPaths: ["tools/"] } });
    expect((await trace(view, "q")).statusCode).toBe(202);
    const s = await settled(view);
    expect(userText(traceChats()[0]!)).not.toContain('"id":"report"');
    expect(s.traces[0]!.context).toMatchObject({ components: PROPOSAL.nodes.length - 1, withheld: 1 });
  });
});
