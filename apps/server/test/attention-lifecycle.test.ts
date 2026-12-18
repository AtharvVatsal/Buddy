import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttentionListSchema, type AttentionList } from "@buddy/shared";
import { createTestApp, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

// Dismissing an item hides that version of it: the same evidence stays hidden (and counted), changed evidence
// brings it back marked as reopened, and a restore undoes the dismissal.
let t: TestApp;
let id: string;

beforeEach(async () => {
  t = await createTestApp();
  const dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, { "src/greet.ts": "export const greet = (n: string) => n;\n" });
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  await waitForIndexDone(t, id);
  await note("Greeting rules", ["src/greet.ts", "src/gone.ts"]);
});
afterEach(() => t.close());

async function note(title: string, relatedFiles: string[]) {
  const res = await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title, content: "x", relatedFiles } });
  expect(res.statusCode, res.body).toBe(201);
}
const attention = async (): Promise<AttentionList> => {
  const res = await t.call(`/api/projects/${id}/attention`);
  expect(res.statusCode, res.body).toBe(200);
  return AttentionListSchema.parse(res.json());
};
const missing = async () => (await attention()).items.find((i) => i.kind === "missing_files");
const dismiss = (body: Record<string, unknown>) => t.call({ method: "POST", url: `/api/projects/${id}/attention/dismissals`, payload: body });

describe("dismissing an attention item", () => {
  it("gives every item a fingerprint of its evidence, and nothing is dismissed at first", async () => {
    const item = (await missing())!;
    expect(item.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(item.reopened).toBeNull();
    expect((await attention()).dismissed).toEqual([]);
    // the same evidence gives the same fingerprint on every request
    expect((await missing())!.fingerprint).toBe(item.fingerprint);
  });

  it("hides the item while its evidence is unchanged, and lists it as dismissed with the reason", async () => {
    const item = (await missing())!;
    const res = await dismiss({ kind: "missing_files", fingerprint: item.fingerprint, reason: "not_useful" });
    expect(res.statusCode, res.body).toBe(204);
    const list = await attention();
    expect(list.items.map((i) => i.kind)).not.toContain("missing_files");
    expect(list.dismissed).toEqual([{ kind: "missing_files", title: item.title, reason: "not_useful", dismissedAt: expect.any(String) }]);
  });

  it("brings the item back, marked reopened, when its evidence changes", async () => {
    const item = (await missing())!;
    await dismiss({ kind: "missing_files", fingerprint: item.fingerprint, reason: "handled" });
    await note("Another rule", ["src/also-gone.ts"]);
    const back = (await missing())!;
    expect(back.fingerprint).not.toBe(item.fingerprint);
    expect(back.reopened).toEqual({ reason: "handled", dismissedAt: expect.any(String) });
    expect((await attention()).dismissed).toEqual([]);
  });

  it("restores a dismissed item", async () => {
    const item = (await missing())!;
    await dismiss({ kind: "missing_files", fingerprint: item.fingerprint, reason: "wrong" });
    const res = await t.call({ method: "DELETE", url: `/api/projects/${id}/attention/dismissals/missing_files` });
    expect(res.statusCode, res.body).toBe(204);
    expect((await missing())!.reopened).toBeNull();
    expect((await attention()).dismissed).toEqual([]);
  });

  it("refuses to dismiss a version of an item that is no longer shown, so nothing is hidden unseen", async () => {
    const item = (await missing())!;
    await note("Another rule", ["src/also-gone.ts"]);
    const res = await dismiss({ kind: "missing_files", fingerprint: item.fingerprint, reason: "not_useful" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/changed since/);
    expect((await missing())!.reopened).toBeNull();
  });

  it("validates what it is given", async () => {
    const fp = (await missing())!.fingerprint;
    expect((await dismiss({ kind: "nonsense", fingerprint: fp, reason: "handled" })).statusCode).toBe(400);
    expect((await dismiss({ kind: "missing_files", fingerprint: fp, reason: "because" })).statusCode).toBe(400);
    expect((await dismiss({ kind: "missing_files", fingerprint: "not hex", reason: "handled" })).statusCode).toBe(400);
    expect((await t.call({ method: "POST", url: "/api/projects/nope/attention/dismissals", payload: { kind: "missing_files", fingerprint: fp, reason: "handled" } })).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}/attention/dismissals/nonsense` })).statusCode).toBe(400);
  });
});
