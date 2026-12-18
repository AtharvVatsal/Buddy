import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySchema, type AttentionItem } from "@buddy/shared";
import { createTestApp, git, waitForIndexDone, type TestApp } from "./helpers";
import { collected, commit } from "./model-fixture";

// A note naming a file that was later renamed is not about a file that is gone: Buddy says where it went.
let t: TestApp;
let id: string;
let dir: string;

beforeAll(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  commit(dir, "feat: start", { "src/utils.ts": "export const round = (n: number) => Math.round(n * 100) / 100;\n", "src/app.ts": "import './utils';\n" });
  git(dir, "mv", "src/utils.ts", "src/helpers.ts");
  commit(dir, "refactor: rename utils to helpers", {});
  git(dir, "mv", "src/helpers.ts", "src/format.ts");
  commit(dir, "refactor: rename helpers to format", {});
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await waitForIndexDone(t, id);
}, 60_000);
afterAll(() => t.close());

async function note(title: string, relatedFiles: string[]) {
  const res = await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title, content: "Amounts are rounded in one place.", relatedFiles } });
  expect(res.statusCode, res.body).toBe(201);
  return MemorySchema.parse(res.json());
}
const attention = async () => (await t.call(`/api/projects/${id}/attention`)).json().items as AttentionItem[];

describe("a note naming a renamed file", () => {
  it("says nothing about renames while the history hasn't been collected", async () => {
    const m = await note("Rounding before collection", ["src/utils.ts"]);
    expect(m.missingFiles).toEqual(["src/utils.ts"]);
    expect(m.movedFiles).toEqual([]);
    await t.call({ method: "DELETE", url: `/api/projects/${id}/memories/${m.id}` });
  });

  it("follows the recorded renames to the file's current name", async () => {
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
    await collected(t, id);
    const m = await note("Rounding lives in utils", ["src/app.ts", "src/gone.ts", "src/utils.ts"]);
    // still not in the index under that name, so still listed as missing, but now with where it went
    expect(m.missingFiles).toEqual(["src/gone.ts", "src/utils.ts"]);
    expect(m.movedFiles).toEqual([{ from: "src/utils.ts", to: "src/format.ts" }]);
  });

  it("tells renamed files from deleted ones in Attention", async () => {
    const item = (await attention()).find((i) => i.kind === "missing_files")!;
    expect(item.evidence[0]!.text).toBe("Rounding lives in utils — src/gone.ts, src/utils.ts (renamed to src/format.ts)");
    expect(item.detail).toMatch(/the new name is given/);
  });

  it("lists a note's renamed files with their new names, from a middle name in the chain too", async () => {
    await note("Only renamed", ["src/helpers.ts"]);
    const list = (await t.call(`/api/projects/${id}/memories?limit=50`)).json() as { title: string; movedFiles: unknown }[];
    expect(list.find((m) => m.title === "Only renamed")!.movedFiles).toEqual([{ from: "src/helpers.ts", to: "src/format.ts" }]);
  });

  it("gives agents the new name in the context pack", async () => {
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/context`, payload: { task: "rounding in utils" } });
    expect(res.statusCode, res.body).toBe(200);
    const item = (res.json().items as { title: string; why: string[] }[]).find((i) => i.title === "Rounding lives in utils")!;
    expect(item.why.join(" ")).toMatch(/src\/utils\.ts, which was renamed to src\/format\.ts/);
  });

  it("titles the Attention item a rename when every missing file was renamed", async () => {
    const list = (await t.call(`/api/projects/${id}/memories?limit=50`)).json() as { id: string; title: string }[];
    await t.call({ method: "DELETE", url: `/api/projects/${id}/memories/${list.find((m) => m.title === "Rounding lives in utils")!.id}` });
    expect((await attention()).find((i) => i.kind === "missing_files")!.title).toBe("1 note refers to files that were renamed");
  });
});
