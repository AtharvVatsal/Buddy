import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AskResultSchema, DocTextSchema } from "@buddy/shared";
import type { TestApp } from "./helpers";
import { collectedShop, commit, recollect, startFakeModel, type FakeModel } from "./model-fixture";

let t: TestApp;
let fake: FakeModel;
let id: string;
let dir: string;

beforeEach(async () => {
  fake = await startFakeModel();
  ({ t, id, dir } = await collectedShop(fake));
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

const blobOf = (spec: string) => execFileSync("git", ["rev-parse", spec], { cwd: dir, encoding: "utf8" }).trim();
const doc = (path: string, blob: string) => t.call(`/api/projects/${id}/intelligence/doc?path=${encodeURIComponent(path)}&blob=${blob}`);

describe("opening a cited doc", () => {
  it("shows a registered doc at its recorded version", async () => {
    const res = await doc("README.md", blobOf("HEAD:README.md"));
    expect(res.statusCode).toBe(200);
    expect(DocTextSchema.parse(res.json())).toEqual({ path: "README.md", blobSha: blobOf("HEAD:README.md"), current: true, text: "# Shop\n\nSells rare oolong tea.\n", truncated: false });
  });

  it("still shows the version an answer cited after the doc changed, marked as not current", async () => {
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.answer = (items) => ({
      claims: [{ text: "It sells oolong.", label: "documented", confidence: "high", confidenceReason: "README.", evidence: [[...items].find(([, v]) => JSON.stringify(v).includes("oolong"))?.[0]], alternativeTo: null }],
      cannotTell: [],
    });
    const out = AskResultSchema.parse((await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/ask`, payload: { question: "What does the shop sell?" } })).json());
    const cited = out.turn.answer.claims[0]!.evidence[0]!;
    expect(cited.type).toBe("doc");
    const old = cited.type === "doc" ? cited.blobSha : "";
    commit(dir, "docs: green tea now", { "README.md": "# Shop\n\nSells green tea.\n" });
    await recollect(t, id);
    expect(DocTextSchema.parse((await doc("README.md", old)).json())).toMatchObject({ current: false, text: "# Shop\n\nSells rare oolong tea.\n" });
    expect(DocTextSchema.parse((await doc("README.md", blobOf("HEAD:README.md"))).json())).toMatchObject({ current: true, text: "# Shop\n\nSells green tea.\n" });
  });

  it("refuses anything Buddy didn't record as a doc, and secret files", async () => {
    // a real blob, under a registered path it isn't the doc's version of
    expect((await doc("README.md", blobOf("HEAD:src/app.ts"))).statusCode).toBe(404);
    expect((await doc("src/app.ts", blobOf("HEAD:src/app.ts"))).statusCode).toBe(404);
    expect((await doc(".env", blobOf("HEAD~1:.env"))).statusCode).toBe(404);
  });

  it("rejects paths outside the project and ids that aren't blob ids", async () => {
    expect((await doc("../secret.md", blobOf("HEAD:README.md"))).statusCode).toBe(400);
    expect((await doc("README.md", "HEAD")).statusCode).toBe(400);
  });
});
