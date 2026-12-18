import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { vi, expect } from "vitest";
import { ArchitectureStateSchema, type ArchitectureState } from "@buddy/shared";
import { createTestApp, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";
import type { FakeModel } from "./model-fixture";

/** A tea shop: a small `store/` folder Buddy draws on its own, and a 13-file `big/` folder that needs the model. */
export const SHOP: Record<string, string> = {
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

export const PROPOSAL = {
  explanation: "An online tea shop.",
  groups: [{ id: "backend", label: "Backend", description: null }],
  nodes: [
    { id: "customer", label: "Customer", kind: "actor", description: null, group: null, path: null, packages: [] },
    { id: "web", label: "Web page", kind: "interface", description: null, group: null, path: "web", packages: [] },
    { id: "api", label: "HTTP API", kind: "interface", description: "Takes orders.", group: "backend", path: "api", packages: [] },
    { id: "store", label: "Order store", kind: "store", description: "Keeps orders.", group: "backend", path: "store", packages: [] },
    { id: "big", label: "Big module", kind: "component", description: null, group: "backend", path: "big", packages: [] },
    { id: "report", label: "Report script", kind: "component", description: null, group: null, path: "tools/report.py", packages: [] },
    { id: "stripe", label: "Stripe", kind: "external", description: null, group: null, path: null, packages: ["stripe"] },
  ],
  edges: [{ from: "api", to: "store", label: "saves orders" }],
};

/** The shop registered, indexed and analysed, pointed at the fake model with AI reasoning still off. */
export async function shopApp(fake: FakeModel, logStream?: NodeJS.WritableStream): Promise<{ t: TestApp; id: string; dir: string }> {
  const t = await createTestApp({}, logStream ? { logStream } : {});
  const dir = join(t.workDir, "shop");
  mkdirSync(dir);
  writeFiles(dir, SHOP);
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { endpoint: fake.base, model: "tiny", timeoutSeconds: 5 } });
  return { t, id, dir };
}

export const architectureUrl = (id: string, query: Record<string, string> = {}) => {
  const q = new URLSearchParams(query).toString();
  return `/api/projects/${id}/architecture${q ? `?${q}` : ""}`;
};

export async function readState(t: TestApp, id: string, query: Record<string, string> = {}): Promise<ArchitectureState> {
  const res = await t.call(architectureUrl(id, query));
  expect(res.statusCode, res.body).toBe(200);
  return ArchitectureStateSchema.parse(res.json());
}

/** Makes the overview with the fake model and waits until it is stored. */
export async function makeOverview(t: TestApp, id: string): Promise<ArchitectureState> {
  const res = await t.call({ method: "POST", url: architectureUrl(id), payload: {} });
  expect(res.statusCode, res.body).toBe(202);
  await vi.waitFor(async () => expect((await readState(t, id)).generating).toBeNull(), { timeout: 10_000, interval: 25 });
  return readState(t, id);
}

/** Draws the small `store/` folder (Buddy alone, no model). */
export async function drawStore(t: TestApp, id: string): Promise<ArchitectureState> {
  const res = await t.call({ method: "POST", url: architectureUrl(id), payload: { path: "store" } });
  expect(res.statusCode, res.body).toBe(200);
  return ArchitectureStateSchema.parse(res.json());
}
