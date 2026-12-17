import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchitectureStateSchema, type ArchitectureState } from "@buddy/shared";
import { createTestApp, TEST_TOKEN, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";
import { startFakeModel, type FakeModel } from "./model-fixture";

/** A tea shop with a 13-file folder, one more than Buddy draws on its own. */
const SHOP: Record<string, string> = {
  "README.md": "# Shop\n\nSells rare oolong tea online.\n",
  "api/server.ts": 'import { db } from "../store/db";\nimport Fastify from "fastify";\nexport function createServer() { return Fastify(db); }\n',
  "api/routes.ts": 'import { saveOrder } from "../store/orders";\nexport const routes = () => saveOrder();\n',
  "api/pay.ts": 'import Stripe from "stripe";\nexport function charge() { return new Stripe("x"); }\n',
  "store/db.ts": 'import Database from "better-sqlite3";\nimport { log } from "../lib/log";\nexport const db = new Database(log());\n',
  "store/orders.ts": 'import { db } from "./db";\nexport function saveOrder() { return db; }\n',
  "web/main.ts": "export function render() { return 1; }\n",
  "lib/log.ts": "export function log() { return 1; }\n",
  "tools/report.py": "def report():\n    return 1\n",
  ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`big/part${i + 1}.ts`, i === 0 ? "export const one = 1;\n" : `import { one } from "./part1";\nexport const n${i + 1} = one;\n`])),
};

const PROPOSAL = {
  explanation: "An online tea shop.",
  groups: [{ id: "backend", label: "Backend", description: null }],
  nodes: [
    { id: "customer", label: "Customer", kind: "actor", description: null, group: null, path: null, packages: [] },
    { id: "web", label: "Web page", kind: "interface", description: null, group: null, path: "web", packages: [] },
    { id: "api", label: "HTTP API", kind: "interface", description: null, group: "backend", path: "api", packages: [] },
    { id: "store", label: "Order store", kind: "store", description: null, group: "backend", path: "store", packages: [] },
    { id: "big", label: "Big module", kind: "component", description: null, group: "backend", path: "big", packages: [] },
    { id: "report", label: "Report script", kind: "component", description: null, group: null, path: "tools/report.py", packages: [] },
    { id: "stripe", label: "Stripe", kind: "external", description: null, group: null, path: null, packages: ["stripe"] },
  ],
  edges: [{ from: "api", to: "store", label: "saves orders" }],
};

let fake: FakeModel;
let t: TestApp;
let id: string;
let dir: string;

async function setUp(extra: Record<string, string> = {}) {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  writeFiles(dir, { ...SHOP, ...extra });
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { endpoint: fake.base, model: "tiny", timeoutSeconds: 5 } });
}

beforeEach(async () => {
  fake = await startFakeModel();
  fake.answer = () => PROPOSAL;
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

const url = (path?: string) => `/api/projects/${id}/architecture${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`;
const state = async (path?: string): Promise<ArchitectureState> => ArchitectureStateSchema.parse((await t.call(url(path))).json());
const open = (path: string) => t.call({ method: "POST", url: url(), payload: { path } });
const aiOn = () => t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
async function makeOverview(): Promise<void> {
  expect((await t.call({ method: "POST", url: url(), payload: {} })).statusCode).toBe(202);
  await vi.waitFor(async () => expect((await state()).generating).toBeNull(), { timeout: 10_000, interval: 25 });
  expect((await state()).diagram).not.toBeNull();
}
async function reindex(): Promise<void> {
  await t.call({ method: "POST", url: `/api/projects/${id}/index` });
  await waitForIndexDone(t, id);
  await new Promise((r) => setTimeout(r, 50));
  await waitForAnalysisDone(t, id);
}
const views = () => t.database.db.all<{ scope: string }>(sql`select scope from architecture_views`);
const parts = (s: ArchitectureState) => s.diagram!.nodes.filter((n) => n.role === "part");

describe("the inside of a component", () => {
  it("draws a small folder from its files and imports, without a model, even with AI reasoning off", async () => {
    await setUp();
    const res = await open("store");
    expect(res.statusCode).toBe(200);
    const s = ArchitectureStateSchema.parse(res.json());
    expect(s).toMatchObject({ scope: "store", generating: null, failure: null, blocked: null });
    expect(s.diagram).toMatchObject({
      scope: "store",
      madeBy: "buddy",
      model: null,
      context: null,
      instructions: null,
      explanation: "Made by Buddy from the files in store and the imports between them; no model was used.",
      adjustments: [],
      coverage: { codeFiles: 2, inComponents: 2 },
      stale: null,
    });
    expect(parts(s).map((n) => ({ id: n.id, label: n.label, path: n.path, pathKind: n.pathKind, description: n.description, inside: n.inside }))).toEqual([
      { id: "db_ts", label: "db.ts", path: "store/db.ts", pathKind: "file", description: "Exports db.", inside: null },
      { id: "orders_ts", label: "orders.ts", path: "store/orders.ts", pathKind: "file", description: "Exports saveOrder.", inside: null },
    ]);
    expect(s.diagram!.edges.find((e) => e.from === "orders_ts" && e.to === "db_ts")).toEqual({
      from: "orders_ts",
      to: "db_ts",
      label: null,
      origin: "detected",
      addedByBuddy: false,
      imports: 1,
      evidence: [{ from: "store/orders.ts", to: "store/db.ts", package: false }],
    });
    expect(fake.chats()).toHaveLength(0);
    // stored: reading it again gives the same view
    expect((await state("store")).diagram!.id).toBe(s.diagram!.id);
  });

  it("shows what the folder imports and what imports it as neighbour boxes", async () => {
    await setUp();
    await aiOn();
    await makeOverview();
    const s = ArchitectureStateSchema.parse((await open("store")).json());
    const neighbours = s.diagram!.nodes.filter((n) => n.role === "neighbour");
    expect(neighbours.map((n) => ({ id: n.id, label: n.label, path: n.path, inside: n.inside }))).toEqual([
      { id: "nb_api", label: "HTTP API", path: "api", inside: null },
      { id: "nb_elsewhere", label: "Elsewhere in the project", path: null, inside: null },
    ]);
    const edges = Object.fromEntries(s.diagram!.edges.map((e) => [`${e.from}>${e.to}`, e]));
    expect(edges["nb_api>db_ts"]).toMatchObject({ origin: "detected", imports: 1, evidence: [{ from: "api/server.ts", to: "store/db.ts", package: false }] });
    expect(edges["nb_api>orders_ts"]).toMatchObject({ origin: "detected", imports: 1, evidence: [{ from: "api/routes.ts", to: "store/orders.ts", package: false }] });
    expect(edges["db_ts>nb_elsewhere"]).toMatchObject({ origin: "detected", imports: 1, evidence: [{ from: "store/db.ts", to: "lib/log.ts", package: false }] });
    expect(s.diagram!.edges.every((e) => e.origin === "detected")).toBe(true);
  });

  it("keeps to six neighbours and puts the rest elsewhere", async () => {
    const callers = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`c${i}/use.ts`, `import { db } from "../store/db";\nexport const u${i} = db;\n`]));
    await setUp(callers);
    await aiOn();
    fake.answer = () => ({
      ...PROPOSAL,
      nodes: [...PROPOSAL.nodes, ...Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, label: `Caller ${i}`, kind: "component", description: null, group: null, path: `c${i}`, packages: [] }))],
    });
    await makeOverview();
    const s = ArchitectureStateSchema.parse((await open("store")).json());
    const neighbours = s.diagram!.nodes.filter((n) => n.role === "neighbour");
    expect(neighbours).toHaveLength(7);
    expect(neighbours.at(-1)!.label).toBe("Elsewhere in the project");
    const elsewhere = s.diagram!.edges.filter((e) => e.from === "nb_elsewhere" || e.to === "nb_elsewhere");
    // lib/log.ts, plus the callers that didn't make the six
    expect(elsewhere.reduce((n, e) => n + e.imports, 0)).toBe(1 + 9 - 6);
  });

  it("says how a new view of each place would be made", async () => {
    await setUp();
    expect((await state()).drawnBy).toBe("model");
    expect((await state("store")).drawnBy).toBe("buddy");
    expect((await state("big")).drawnBy).toBe("model");
  });

  it("marks which components have an inside, and how it would be made", async () => {
    await setUp();
    await aiOn();
    await makeOverview();
    const inside = Object.fromEntries((await state()).diagram!.nodes.map((n) => [n.id, n.inside]));
    expect(inside).toEqual({ customer: null, web: "buddy", api: "buddy", store: "buddy", big: "model", report: null, stripe: null });
  });

  it("leads back through the levels it came from", async () => {
    await setUp();
    await aiOn();
    expect((await state()).trail).toEqual([]);
    await makeOverview();
    await open("store");
    expect((await state("store")).trail).toEqual([
      { label: "shop", path: null },
      { label: "Order store", path: "store" },
    ]);
    // the overview made again without that component: the level is still there, named by its folder
    fake.answer = () => ({ ...PROPOSAL, nodes: PROPOSAL.nodes.filter((n) => n.id !== "store"), edges: [] });
    await makeOverview();
    const s = await state("store");
    expect(s.trail).toEqual([
      { label: "shop", path: null },
      { label: "store", path: "store" },
    ]);
    expect(s.diagram).not.toBeNull();
  });

  it("says a level is out of date when files come or go", async () => {
    await setUp();
    await open("store");
    writeFileSync(join(dir, "store/cart.ts"), "export const cart = 1;\n");
    await reindex();
    expect((await state("store")).diagram!.stale).toBe('"store/cart.ts" was added.');
  });

  it("opens a folder whose name has spaces, # and non-ASCII letters", async () => {
    await setUp({ "my files#1/ü/a.ts": "export const a = 1;\n", "my files#1/ü/b.ts": 'import { a } from "./a";\nexport const b = a;\n' });
    const res = await open("my files#1/ü");
    expect(res.statusCode).toBe(200);
    const s = await state("my files#1/ü");
    expect(s.scope).toBe("my files#1/ü");
    expect(parts(s).map((n) => n.path)).toEqual(["my files#1/ü/a.ts", "my files#1/ü/b.ts"]);
  });

  it("refuses a path that isn't a folder of the project holding code, and stores nothing", async () => {
    await setUp();
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { excludedPaths: ["web/"] } });
    for (const path of ["../x", "/etc", "C:/Windows", "store/db.ts", "not/indexed", "web", ".ssh", "store/"]) {
      const read = await t.call(url(path));
      const made = await open(path);
      if (path === "store/") {
        // an agent may write a folder with its slash
        expect(read.statusCode, path).toBe(200);
        expect(made.statusCode, path).toBe(200);
        continue;
      }
      expect(read.statusCode, path).toBe(404);
      expect(read.json().error.message, path).toBe(`"${path}" isn't a folder of this project that holds code.`);
      expect(made.statusCode, path).toBe(404);
    }
    expect(views()).toEqual([{ scope: "store" }]);
    expect((await t.call(`/api/projects/${id}/architecture?path=`)).statusCode).toBe(400);
    expect((await t.call(`/api/projects/${id}/architecture?other=1`)).statusCode).toBe(400);
  });

  it("keeps a level whose folder is gone, says so, and won't make it again", async () => {
    await setUp();
    await open("store");
    rmSync(join(dir, "store"), { recursive: true });
    await reindex();
    expect((await state("store")).diagram!.stale).toMatch(/^"store\/db\.ts" is no longer in the project/);
    const again = await open("store");
    expect(again.statusCode).toBe(409);
    expect(again.json().error.message).toBe('"store" is no longer in the project, so there is nothing to draw.');
  });

  it("asks the model for the parts of a large folder and checks them the same way", async () => {
    await setUp();
    await aiOn();
    await makeOverview();
    fake.answer = () => ({
      explanation: "The big module: one core file the rest build on.",
      groups: [{ id: "core", label: "Core", description: null }],
      nodes: [
        { id: "first", label: "First part", kind: "component", description: "Where it starts.", group: "core", path: "big/part1.ts", packages: [] },
        { id: "rest", label: "The rest", kind: "component", description: null, group: "core", path: "big", packages: [] },
        { id: "orders", label: "Orders", kind: "store", description: null, group: null, path: "store", packages: [] },
      ],
      edges: [{ from: "first", to: "rest", label: "feeds" }],
    });
    const before = fake.chats().length;
    const res = await open("big");
    expect(res.statusCode).toBe(202);
    expect(ArchitectureStateSchema.parse(res.json())).toMatchObject({ scope: "big", generating: { startedAt: expect.any(String) } });
    await vi.waitFor(async () => expect((await state("big")).generating).toBeNull(), { timeout: 10_000, interval: 25 });
    const s = await state("big");
    expect(s.failure).toBeNull();
    expect(s.diagram).toMatchObject({ scope: "big", madeBy: "model", model: "tiny", explanation: "The big module: one core file the rest build on.", coverage: { codeFiles: 13, inComponents: 13 } });
    expect(s.diagram!.context).toMatchObject({ readme: false, attempts: 1 });
    expect(s.diagram!.adjustments).toContain('Orders: "store" isn\'t inside big, so it was removed.');
    // the code shows the rest importing the first part, so the arrow is turned around and solid
    expect(s.diagram!.edges.find((e) => e.from === "rest" && e.to === "first")).toMatchObject({ origin: "detected", imports: 12 });
    expect(s.trail).toEqual([
      { label: "shop", path: null },
      { label: "Big module", path: "big" },
    ]);
    const sent = fake.chats().slice(before);
    expect(sent).toHaveLength(1);
    const user = sent[0]!.body!.messages.find((m) => m.role === "user")!.content;
    expect(user).toContain('This is the inside of big ("Big module" in the overview).');
    expect(user).not.toContain("oolong");
    expect(user).not.toMatch(/\bstore\b|\bapi\b/);
    // the overview is untouched
    expect((await state()).diagram!.explanation).toBe("An online tea shop.");
  });

  it("refuses a level while another request runs for the project", async () => {
    await setUp();
    await aiOn();
    fake.behaviour = "slow";
    expect((await t.call({ method: "POST", url: url(), payload: {} })).statusCode).toBe(202);
    const again = await open("big");
    expect(again.statusCode).toBe(409);
    expect(again.json().error.message).toBe("A diagram is already being made for this project.");
    expect((await state()).generating).not.toBeNull();
    expect((await state("big")).generating).toBeNull();
    // a small folder needs no model, so it can still be drawn
    expect((await open("store")).statusCode).toBe(200);
  });

  it("says a large folder can't be drawn with AI reasoning off, and a small one can", async () => {
    await setUp();
    expect((await state("big")).blocked).toBe("AI reasoning is switched off. Switch it on in Settings to make an architecture diagram.");
    expect((await open("big")).statusCode).toBe(409);
    expect((await state("store")).blocked).toBeNull();
  });

  it("lets an agent read a level with its token, never make one", async () => {
    await setUp();
    const agentUrl = `/api/agent/projects/${id}/architecture?path=store`;
    const auth = { authorization: `Bearer ${TEST_TOKEN}` };
    expect(ArchitectureStateSchema.parse((await t.call({ url: agentUrl, headers: auth })).json())).toMatchObject({ scope: "store", diagram: null });
    expect(views()).toEqual([]);
    await open("store");
    expect(ArchitectureStateSchema.parse((await t.call({ url: agentUrl, headers: auth })).json()).diagram!.madeBy).toBe("buddy");
    expect((await t.call({ url: `/api/agent/projects/${id}/architecture?path=nope`, headers: auth })).statusCode).toBe(404);
  });
});
