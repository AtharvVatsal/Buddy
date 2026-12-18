import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchitectureStateSchema, type ArchitectureState } from "@buddy/shared";
import { createTestApp, TEST_TOKEN, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";
import { startFakeModel, type Chat, type FakeModel } from "./model-fixture";

const SHOP: Record<string, string> = {
  "README.md": "# Shop\n\nSells rare oolong tea online.\n\n## Setup\n\nRun it.\n",
  "api/server.ts": 'import { db } from "../store/db";\nimport Fastify from "fastify";\nexport function createServer() { return Fastify(db); }\n',
  "api/routes.ts": 'import { saveOrder } from "../store/orders";\nimport { log } from "../lib/log";\nexport const routes = () => { log(); saveOrder(); };\n',
  "api/pay.ts": 'import Stripe from "stripe";\nexport function charge() { return new Stripe("x"); }\n',
  "api/server.test.ts": 'import { createServer } from "./server";\ntest("s", () => createServer());\n',
  "store/db.ts": 'import Database from "better-sqlite3";\nimport { log } from "../lib/log";\nexport const db = new Database(log());\n',
  "store/orders.ts": 'import { db } from "./db";\nexport function saveOrder() { return db; }\n',
  "web/main.ts": "export function render() { return 1; }\n",
  "lib/log.ts": "export function log() { return 1; }\n",
  "tools/report.py": "import os\nimport json\nfrom collections import Counter\nimport requests\n\ndef report():\n    return Counter(os.listdir())\n",
  ".env": "STRIPE_KEY=sk_live_abc\n",
};

const PROPOSAL = {
  explanation: "An online tea shop: a web page, an HTTP API and a SQLite store.",
  groups: [
    { id: "backend", label: "Backend", description: "Serves orders." },
    { id: "frontend", label: "Frontend", description: null },
  ],
  nodes: [
    { id: "customer", label: "Customer", kind: "actor", description: null, group: null, path: null, packages: [] },
    { id: "web", label: "Web page", kind: "interface", description: "What customers see.", group: "frontend", path: "web", packages: [] },
    { id: "api", label: "HTTP API", kind: "interface", description: "Takes orders.", group: "backend", path: "api", packages: [] },
    { id: "store", label: "Order store", kind: "store", description: "Keeps orders.", group: "backend", path: "store", packages: [] },
    { id: "stripe", label: "Stripe", kind: "external", description: "Takes payments.", group: null, path: null, packages: ["stripe"] },
  ],
  edges: [
    { from: "customer", to: "web", label: "browses" },
    { from: "web", to: "api", label: "calls over HTTP" },
    { from: "api", to: "store", label: "saves orders" },
    { from: "api", to: "stripe", label: "charges cards" },
  ],
};

let fake: FakeModel;
let t: TestApp;
let id: string;
let dir: string;

async function setUp(cloud = false) {
  t = await createTestApp({}, cloud ? { modelLocality: async () => ({ local: false, addresses: ["10.0.0.5"] }) } : {});
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  writeFiles(dir, SHOP);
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

const state = async (): Promise<ArchitectureState> => ArchitectureStateSchema.parse((await t.call(`/api/projects/${id}/architecture`)).json());
const generate = (payload: Record<string, unknown> = {}) => t.call({ method: "POST", url: `/api/projects/${id}/architecture`, payload });
async function settled(): Promise<ArchitectureState> {
  let s: ArchitectureState | undefined;
  await vi.waitFor(
    async () => {
      s = await state();
      expect(s.generating).toBeNull();
    },
    { timeout: 10_000, interval: 25 },
  );
  return s!;
}
const userMessage = (c: { body: Chat | null }) => c.body!.messages.find((m) => m.role === "user")!.content;

describe("architecture diagram", () => {
  it("says why it can't be made while AI reasoning is off, and makes nothing", async () => {
    await setUp();
    expect(await state()).toEqual({ scope: null, trail: [], diagram: null, generating: null, failure: null, blocked: "AI reasoning is switched off. Switch it on in Settings to make an architecture diagram.", drawnBy: "model", views: [] });
    const res = await generate();
    expect(res.statusCode).toBe(409);
    expect(fake.chats()).toHaveLength(0);
  });

  it("makes a diagram in the background and checks every arrow against the imports", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const res = await generate();
    expect(res.statusCode).toBe(202);
    expect(ArchitectureStateSchema.parse(res.json()).generating).not.toBeNull();

    const { diagram, failure } = await settled();
    expect(failure).toBeNull();
    expect(diagram).toMatchObject({ scope: null, madeBy: "model", model: "tiny", instructions: null, explanation: PROPOSAL.explanation, stale: null, coverage: { codeFiles: 8, inComponents: 6 } });
    const edges = Object.fromEntries(diagram!.edges.map((e) => [`${e.from}>${e.to}`, e]));
    expect(edges["customer>web"]).toMatchObject({ origin: "inferred", imports: 0, addedByBuddy: false });
    expect(edges["web>api"]).toMatchObject({ origin: "inferred", imports: 0 });
    expect(edges["api>store"]).toMatchObject({
      origin: "detected",
      imports: 2,
      evidence: [
        { from: "api/routes.ts", to: "store/orders.ts", package: false },
        { from: "api/server.ts", to: "store/db.ts", package: false },
      ],
    });
    expect(edges["api>stripe"]).toMatchObject({ origin: "detected", imports: 1, evidence: [{ from: "api/pay.ts", to: "stripe", package: true }] });
    expect(diagram!.nodes.find((n) => n.id === "api")).toMatchObject({ path: "api", pathKind: "folder", files: 3 }); // the test file isn't counted
    expect(new Set(diagram!.nodes.map((n) => n.role))).toEqual(new Set(["part"]));
    expect(diagram!.context).toMatchObject({ local: true, folders: 5, foldersLeftOut: 0, readme: true, codeNames: true, withheld: [], excludedPaths: 0, attempts: 1 });
  });

  it("describes the code to the model by folder, never a secret file, a test or a token", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await generate({ instructions: "Show the payment flow. password=hunter2hunter2" });
    await settled();
    const [chat] = fake.chats();
    const sent = JSON.stringify(chat!.body);
    expect(userMessage(chat!)).toContain("- api: 3 code files (TypeScript). Uses store (2 imports), lib (1 import). Packages: fastify, stripe. Names: charge, routes, createServer.");
    // Python's own modules are part of the language, not outside packages
    expect(userMessage(chat!)).toContain("- tools: 1 code file (Python). Packages: requests.");
    expect(userMessage(chat!)).not.toMatch(/\b(os|json|collections) \(/);
    expect(userMessage(chat!)).toContain('The README begins: "Sells rare oolong tea online."');
    expect(userMessage(chat!)).toContain("The developer asks: Show the payment flow.");
    for (const secret of [".env", "sk_live_abc", "server.test", "hunter2"]) expect(sent).not.toContain(secret);
    expect(chat!.body!.response_format.type).toBe("json_schema");
    expect((await state()).diagram!.instructions).toBe("Show the payment flow. password=[redacted]");
  });

  it("to a cloud endpoint, sends nothing until allowed, needs file paths, and sends only what is switched on", async () => {
    await setUp(true);
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    expect((await generate()).statusCode).toBe(409);
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { cloudAllowed: true, cloud: { docText: true } } });
    const noPaths = await generate();
    expect(noPaths.statusCode).toBe(409);
    expect(noPaths.json().error.message).toMatch(/file paths are switched off for cloud endpoints/);
    expect(fake.chats()).toHaveLength(0);

    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { cloud: { docText: false, filePaths: true } } });
    expect((await generate()).statusCode).toBe(202);
    const { diagram } = await settled();
    const sent = userMessage(fake.chats()[0]!);
    for (const text of ["fastify", "stripe", "createServer", "oolong"]) expect(sent).not.toContain(text);
    expect(diagram!.context).toMatchObject({ local: false, readme: false, codeNames: false, withheld: ["docText", "codeExcerpts"] });
  });

  it("asks again with what was wrong, then fails clearly and keeps the last good diagram", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await generate();
    const first = (await settled()).diagram!;

    fake.answer = () => ({ explanation: "x", groups: [], nodes: [], edges: [] });
    const before = fake.chats().length;
    await generate();
    const after = await settled();
    const retries = fake.chats().slice(before);
    expect(retries).toHaveLength(3);
    expect(userMessage(retries[1]!)).toContain("Your previous answer couldn't be used: nodes: list at least one component.");
    expect(after.failure!.message).toBe("The model didn't give a usable diagram in 3 attempts. The last problem: nodes: list at least one component.");
    expect(after.diagram!.id).toBe(first.id);
  });

  it("keeps every diagram made, and shows the newest", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await generate();
    const first = (await settled()).diagram!;
    fake.answer = () => ({ ...PROPOSAL, explanation: "The same shop, drawn again." });
    await generate({ instructions: "again" });
    const second = await settled();
    expect(second.diagram).toMatchObject({ explanation: "The same shop, drawn again.", instructions: "again" });
    expect(second.diagram!.id).not.toBe(first.id);
    const rows = t.database.db.all<{ id: string; scope: string }>(sql`select id, scope from architecture_views order by created_at, rowid`);
    expect(rows).toEqual([
      { id: first.id, scope: "" },
      { id: second.diagram!.id, scope: "" },
    ]);
  });

  it("asks for fewer parts after an answer is cut off at its length limit", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.cutOffs = 2;
    const before = fake.chats().length;
    await generate();
    const { diagram } = await settled();
    expect(diagram!.context!.attempts).toBe(3);
    const asked = fake.chats().slice(before);
    const limits = (text: string) => [Number(text.match(/at most (\d+) components/)![1]), Number(text.match(/at most (\d+) arrows/)![1])];
    const [nodes, edges] = limits(asked[0]!.body!.messages[0]!.content);
    const fewer = /Your previous answer was cut off because it was too long\. Answer again with at most (\d+) components and (\d+) arrows, and keep each description to one short sentence\./;
    expect(userMessage(asked[1]!).match(fewer)!.slice(1).map(Number)).toEqual([Math.floor(nodes! / 2), Math.floor(edges! / 2)]);
    expect(userMessage(asked[2]!).match(fewer)!.slice(1).map(Number)).toEqual([Math.floor(nodes! / 4), Math.floor(edges! / 4)]);
  });

  it("uses a second attempt when the first can't be read", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    let calls = 0;
    fake.answer = () => (++calls === 1 ? { nodes: [{ id: "a" }, { id: "A" }] } : PROPOSAL);
    await generate();
    const { diagram } = await settled();
    expect(diagram!.context!.attempts).toBe(2);
  });

  it("refuses a second request while one is being made", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.behaviour = "slow";
    expect((await generate()).statusCode).toBe(202);
    const again = await generate();
    expect(again.statusCode).toBe(409);
    expect(again.json().error.message).toBe("A diagram is already being made for this project.");
  });

  it("says when the code no longer matches the diagram", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await generate();
    await settled();
    writeFileSync(join(dir, "api/server.ts"), "export function createServer() { return 1; }\n");
    writeFileSync(join(dir, "api/routes.ts"), 'import { log } from "../lib/log";\nexport const routes = () => log();\n');
    await t.call({ method: "POST", url: `/api/projects/${id}/index` });
    await waitForIndexDone(t, id);
    await new Promise((r) => setTimeout(r, 50));
    await waitForAnalysisDone(t, id);
    expect((await state()).diagram!.stale).toBe("HTTP API no longer imports Order store.");
  });

  it("lets an agent read it with its token, never make one", async () => {
    await setUp();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await generate();
    await settled();
    const url = `/api/agent/projects/${id}/architecture`;
    expect((await t.call({ url })).statusCode).toBe(401);
    const res = await t.call({ url, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(ArchitectureStateSchema.parse(res.json()).diagram!.nodes).toHaveLength(5);
    expect((await t.call({ method: "POST", url, headers: { authorization: `Bearer ${TEST_TOKEN}` } })).statusCode).toBe(404);
  });

  it("checks what it is given", async () => {
    await setUp();
    expect((await t.call({ method: "GET", url: "/api/projects/nope/architecture" })).statusCode).toBe(404);
    expect((await generate({ instructions: "x".repeat(501) })).statusCode).toBe(400);
    expect((await generate({ extra: 1 })).statusCode).toBe(400);
  });
});
