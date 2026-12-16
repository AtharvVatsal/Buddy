import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { kbProjectState } from "@buddy/database";
import { IntelligenceStateSchema } from "@buddy/shared";
import { createTestApp, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => t.close());

async function addProject(name = "proj"): Promise<string> {
  const dir = `${t.workDir}/${name}`;
  writeFiles(dir, { "a.txt": "a" });
  return (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
}
const state = async (id: string) => IntelligenceStateSchema.parse((await t.call(`/api/projects/${id}/intelligence`)).json());
const update = (id: string, payload: unknown) => t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: payload as object });

describe("knowledge collection switches", () => {
  it("is off for a new project", async () => {
    const id = await addProject();
    expect(await state(id)).toEqual({ enabled: false, collectionPaused: false, enabledAt: null, collection: { lastRun: null, coverage: null, limits: [] } });
  });

  it("can be enabled, paused and turned off, and remembers when it was first enabled", async () => {
    const id = await addProject();
    const before = Date.now();
    const on = await update(id, { enabled: true });
    expect(on.statusCode).toBe(200);
    const first = IntelligenceStateSchema.parse(on.json());
    expect(first).toMatchObject({ enabled: true, collectionPaused: false });
    expect(Date.parse(first.enabledAt!)).toBeGreaterThanOrEqual(before);

    expect((await update(id, { collectionPaused: true })).json()).toMatchObject({ enabled: true, collectionPaused: true });
    expect((await update(id, { enabled: false })).json()).toMatchObject({ enabled: false, collectionPaused: true });

    await new Promise((r) => setTimeout(r, 5)); // a later moment, so a reset would show
    await update(id, { enabled: true, collectionPaused: false });
    expect(await state(id)).toMatchObject({ enabled: true, collectionPaused: false, enabledAt: first.enabledAt });
  });

  it("keeps projects apart, and forgets the state with the project", async () => {
    const a = await addProject("a");
    const b = await addProject("b");
    await update(a, { enabled: true });
    expect((await state(b)).enabled).toBe(false);

    expect((await t.call({ method: "DELETE", url: `/api/projects/${a}` })).statusCode).toBe(204);
    expect((await t.call(`/api/projects/${a}/intelligence`)).statusCode).toBe(404);
    expect(t.database.db.select().from(kbProjectState).where(eq(kbProjectState.projectId, a)).all()).toEqual([]);
  });

  it("answers 404 for an unknown project and 400 for an empty or unknown update", async () => {
    const id = await addProject();
    expect((await t.call("/api/projects/nope/intelligence")).statusCode).toBe(404);
    expect((await update("nope", { enabled: true })).statusCode).toBe(404);
    for (const bad of [{}, { enabled: "yes" }, { enabled: true, extra: 1 }, { enabledAt: 1 }]) {
      const res = await update(id, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect(await state(id)).toEqual({ enabled: false, collectionPaused: false, enabledAt: null, collection: { lastRun: null, coverage: null, limits: [] } });
  });
});
