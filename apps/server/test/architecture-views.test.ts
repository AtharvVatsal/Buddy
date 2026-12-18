import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, type TestApp } from "./helpers";
import { architectureUrl, drawStore, makeOverview, PROPOSAL, readState, shopApp } from "./architecture-fixture";
import { startFakeModel, type FakeModel } from "./model-fixture";

let fake: FakeModel;
let t: TestApp;
let id: string;

beforeEach(async () => {
  fake = await startFakeModel();
  fake.answer = () => PROPOSAL;
  ({ t, id } = await shopApp(fake));
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

const remove = (viewId: string) => t.call({ method: "DELETE", url: `/api/projects/${id}/architecture/views/${encodeURIComponent(viewId)}` });

describe("kept architecture diagrams", () => {
  it("lists every kept diagram of a level, newest first", async () => {
    await drawStore(t, id);
    await new Promise((r) => setTimeout(r, 5));
    const s = await drawStore(t, id);
    expect(s.views).toHaveLength(2);
    expect(s.views[0]!.id).toBe(s.diagram!.id);
    expect(s.views[0]).toMatchObject({ madeBy: "buddy", model: null, instructions: null });
    expect(s.views[1]!.id).not.toBe(s.diagram!.id);
  });

  it("shows an older diagram when asked by id", async () => {
    const first = await drawStore(t, id);
    await new Promise((r) => setTimeout(r, 5));
    await drawStore(t, id);
    const s = await readState(t, id, { path: "store", view: first.diagram!.id });
    expect(s.diagram!.id).toBe(first.diagram!.id);
    expect(s.views).toHaveLength(2);
  });

  it("refuses a view id of another level or another project", async () => {
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const overview = await makeOverview(t, id);
    await drawStore(t, id);
    for (const view of [overview.diagram!.id, "no-such-view"]) {
      const res = await t.call(architectureUrl(id, { path: "store", view }));
      expect(res.statusCode).toBe(404);
      expect(res.json().error.message).toBe("That diagram isn't kept any more.");
    }
  });

  it("deletes a diagram; the level then shows the one before, or none", async () => {
    const first = await drawStore(t, id);
    await new Promise((r) => setTimeout(r, 5));
    const second = await drawStore(t, id);
    expect((await remove(second.diagram!.id)).statusCode).toBe(204);
    expect((await readState(t, id, { path: "store" })).diagram!.id).toBe(first.diagram!.id);
    expect((await remove(first.diagram!.id)).statusCode).toBe(204);
    const none = await readState(t, id, { path: "store" });
    expect(none.diagram).toBeNull();
    expect(none.views).toEqual([]);
    const again = await remove(first.diagram!.id);
    expect(again.statusCode).toBe(404);
    expect(again.json().error.message).toBe("That diagram isn't kept any more.");
  });

  it("deleting the overview keeps the levels reachable", async () => {
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const overview = await makeOverview(t, id);
    await drawStore(t, id);
    expect((await readState(t, id, { path: "store" })).trail.at(-1)!.label).toBe("Order store");
    expect((await remove(overview.diagram!.id)).statusCode).toBe(204);
    const s = await readState(t, id, { path: "store" });
    expect(s.diagram).not.toBeNull();
    expect(s.trail.at(-1)).toEqual({ label: "store", path: "store" });
  });

  it("the agent route takes no view", async () => {
    const res = await t.call({ url: `/api/agent/projects/${id}/architecture?view=x`, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(res.statusCode).toBe(400);
  });
});
