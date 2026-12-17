import { mkdirSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kbClaimEvidence, kbClaims, kbInsights, projects as projectsTable } from "@buddy/database";
import { AskResultSchema, type IntelligenceState } from "@buddy/shared";
import { AskService } from "../src/modules/intelligence/ask";
import { EvidenceCollector } from "../src/modules/intelligence/context-evidence";
import { DataControlsService } from "../src/modules/intelligence/data-controls";
import { IntelligenceService } from "../src/modules/intelligence/service";
import { ModelSettingsService } from "../src/modules/intelligence/model-settings";
import { KnowledgeQueries } from "../src/modules/intelligence/queries";
import { MemoryService } from "../src/modules/memory/service";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

interface Chat {
  messages: { role: string; content: string }[];
  response_format: { type: string };
}

let t: TestApp;
let model: Server;
let base: string;
const requests: { url: string; body: Chat | null }[] = [];
/** How the fake model answers a real question (not the capability probe). */
let behaviour: "answer" | "junk" | "slow" | "made-up" = "answer";

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
const reply = (content: unknown) => ({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });

/** The evidence lines of a request, keyed by id. */
function evidence(body: Chat): Map<string, Record<string, unknown>> {
  const user = body.messages.find((m) => m.role === "user")!.content;
  const lines = user.slice(user.indexOf("\n{") + 1).split("\n");
  return new Map(lines.filter((l) => l.startsWith("{")).map((l) => [JSON.parse(l).id as string, JSON.parse(l) as Record<string, unknown>]));
}

beforeEach(async () => {
  requests.length = 0;
  behaviour = "answer";
  model = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Chat) : null;
      requests.push({ url: req.url!, body });
      if (req.url === "/v1/models") return send(res, 200, { data: [{ id: "tiny" }] });
      if (body!.messages[0]!.content.includes('{"answer": <integer>}')) return send(res, 200, reply({ answer: 4 }));
      if (behaviour === "junk") return send(res, 200, reply("I think Stripe was chosen."));
      if (behaviour === "slow") return void setTimeout(() => send(res, 200, reply({ claims: [], cannotTell: [] })), 7_000);
      const items = evidence(body!);
      const find = (word: string) => [...items].find(([, v]) => JSON.stringify(v).includes(word))?.[0];
      const stripe = find("Chose Stripe");
      const claims = [
        { text: "Stripe was chosen over PayPal for its API.", label: "documented", confidence: "high", confidenceReason: "The commit message says so.", evidence: [stripe], alternativeTo: null },
        { text: "Payments were added in their own commit.", label: "inferred", confidence: "medium", confidenceReason: "Seen in the history.", evidence: [stripe], alternativeTo: null },
        ...(behaviour === "made-up" ? [{ text: "A security audit required it.", label: "documented", confidence: "high", confidenceReason: "Audit report.", evidence: ["E999"], alternativeTo: null }] : []),
      ];
      send(res, 200, reply({ claims, cannotTell: ["Who made the decision."] }));
    });
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
afterEach(async () => {
  await t.close();
  model.closeAllConnections();
  await new Promise<void>((resolve) => model.close(() => resolve()));
});

/** A collected project with a doc, a note, a secret file and a token in a message; AI reasoning set up but off. */
async function project(opts: { cloud?: boolean } = {}): Promise<string> {
  t = await createTestApp({}, opts.cloud ? { modelLocality: async () => ({ local: false, addresses: ["10.0.0.5"] }) } : {});
  const dir = join(t.workDir, "shop");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  const commit = (message: string, files: Record<string, string>) => {
    writeFiles(dir, files);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
  };
  commit("feat: start the shop", { "README.md": "# Shop\n\nSells rare oolong tea.\n", "src/app.ts": "a\n" });
  commit("feat: add payments through Stripe\n\nChose Stripe over PayPal for its API.", { "src/payments.ts": "p\n", ".env": "K=1\n" });
  commit("fix: payments rounding\n\napi_key = sk-live-" + "q".repeat(30), { "src/payments.ts": "p2\n" });
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Payments in one module", content: "All payment code stays in payments.ts, says the team." } });
  await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
  await vi.waitFor(
    async () => {
      const s: IntelligenceState = (await t.call(`/api/projects/${id}/intelligence`)).json();
      expect(s.collection.lastRun?.status).toBe("completed");
    },
    { timeout: 10_000, interval: 50 },
  );
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { endpoint: base, model: "tiny", timeoutSeconds: 5 } });
  return id;
}
const ask = (id: string, question = "Why did we choose Stripe for payments?") => t.call({ method: "POST", url: `/api/projects/${id}/intelligence/ask`, payload: { question } });
const chats = () => requests.filter((r) => r.url === "/v1/chat/completions" && !r.body!.messages[0]!.content.includes('{"answer": <integer>}'));

describe("asking about a project", () => {
  it("answers with checked claims and stores them with their evidence", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    behaviour = "made-up";
    const res = await ask(id);
    expect(res.statusCode).toBe(200);
    const out = AskResultSchema.parse(res.json());
    expect(out.claims.map((c) => [c.text, c.label, c.validation])).toEqual([
      ["Stripe was chosen over PayPal for its API.", "documented", "valid"],
      ["Payments were added in their own commit.", "hypothetical", "downgraded"], // inferred from a single piece
    ]);
    expect(out.dropped).toEqual([{ text: "A security audit required it.", reason: "It cited no evidence Buddy supplied (E999)." }]);
    expect(out.cannotTell).toEqual(["Who made the decision."]);
    expect(out.context).toMatchObject({ local: true, redactions: 1, excludedPaths: 1 });
    expect(out.claims[0]!.evidence[0]!.ref).toMatchObject({ type: "commit" });

    const insight = t.database.db.select().from(kbInsights).where(eq(kbInsights.id, out.insightId!)).get()!;
    expect(insight).toMatchObject({ projectId: id, kind: "answer", provider: "openai-compatible", model: "tiny", reviewStatus: "unreviewed", stale: false });
    const claims = t.database.db.select().from(kbClaims).where(eq(kbClaims.insightId, insight.id)).all();
    expect(claims.map((c) => [c.ordinal, c.label, c.validation])).toEqual([
      [0, "documented", "valid"],
      [1, "hypothetical", "downgraded"],
    ]);
    const ev = t.database.db.select().from(kbClaimEvidence).where(eq(kbClaimEvidence.claimId, claims[0]!.id)).all();
    expect(ev).toEqual([expect.objectContaining({ refType: "commit", sha: out.claims[0]!.evidence[0]!.ref.type === "commit" ? out.claims[0]!.evidence[0]!.ref.sha : "" })]);
  });

  it("sends a local endpoint the allowed evidence, never a secret file's name or a token", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await ask(id);
    const sent = JSON.stringify(chats()[0]!.body);
    expect(sent).toContain("Chose Stripe over PayPal");
    expect(sent).toContain("Sells rare oolong tea");
    expect(sent).not.toContain(".env");
    expect(sent).not.toContain("sk-live-");
    // the capability probe carried no project data at all
    const probe = JSON.stringify(requests.find((r) => r.body?.messages[0]!.content.includes('{"answer": <integer>}'))!.body);
    expect(probe).not.toMatch(/Stripe|oolong|payments|shop/i);
  });

  it("to a cloud endpoint, sends nothing until allowed, then only the switched-on categories", async () => {
    // the fake listens on loopback; Buddy is told it is another machine
    const id = await project({ cloud: true });
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const refused = await ask(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toMatch(/^This project doesn't allow sending anything to a cloud endpoint\./);
    expect(requests).toEqual([]); // not even the capability probe

    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { cloudAllowed: true, cloud: { commitMessages: true } } });
    const res = await ask(id);
    expect(res.statusCode).toBe(200);
    const sent = JSON.stringify(chats()[0]!.body);
    expect(sent).toContain("Chose Stripe over PayPal");
    expect(sent).not.toContain("oolong"); // doc text
    expect(sent).not.toContain("says the team"); // note text
    expect(sent).not.toContain("payments.ts"); // file paths
    expect(sent).not.toContain("sk-live-");
    const out = AskResultSchema.parse(res.json());
    expect(out.context.local).toBe(false);
    expect(out.context.withheld.map((w) => w.category)).toEqual(["filePaths", "docText", "noteText"]);
  });

  it("asks nothing while AI reasoning is off, or before history is collected", async () => {
    const id = await project();
    const off = await ask(id);
    expect(off.statusCode).toBe(409);
    expect(off.json().error.message).toBe("AI reasoning is switched off. Switch it on in the model provider settings first.");
    expect(requests).toEqual([]);
  });

  it("fails clearly, and stores nothing, when the model answers junk or too slowly", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    behaviour = "junk";
    const junk = await ask(id);
    expect(junk.statusCode).toBe(502);
    expect(junk.json().error).toEqual({ code: "model_error", message: "The model's reply wasn't a JSON object." });
    behaviour = "slow";
    const slow = await ask(id);
    expect(slow.statusCode).toBe(504);
    expect(slow.json().error.message).toBe("The model didn't answer within 5 s.");
    expect(t.database.db.select().from(kbInsights).all()).toEqual([]);
    // Buddy itself is unaffected
    expect((await t.call("/api/health")).statusCode).toBe(200);
  }, 30_000);

  it("refuses an empty or oversized question", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    for (const question of ["", "   ", "x".repeat(2_001)]) expect((await ask(id, question)).statusCode).toBe(400);
  });

  it("keeps collecting history while a model request is slow", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await ask(id, "warm up"); // runs the capability check, so the slow request below is the only one
    behaviour = "slow";
    const pending = ask(id);
    const dir = t.database.db.select().from(projectsTable).all()[0]!.rootPath;
    writeFiles(dir, { "src/new.ts": "n\n" });
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "feat: something new");
    await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
    await vi.waitFor(
      async () => {
        const s: IntelligenceState = (await t.call(`/api/projects/${id}/intelligence`)).json();
        expect(s.collection.lastRun).toMatchObject({ status: "completed", commitsAdded: 1 });
      },
      { timeout: 4_000, interval: 50 },
    );
    expect((await pending).statusCode).toBe(504);
  }, 30_000);

  it("logs sizes, timings, model and outcome, never the question or the evidence", async () => {
    const id = await project();
    const models = new ModelSettingsService(t.database.db, join(t.workDir, "data"));
    await models.update({ enabled: true });
    const entries: Record<string, unknown>[] = [];
    const intelligence = new IntelligenceService(t.database.db);
    const service = new AskService({
      db: t.database.db,
      models,
      dataControls: new DataControlsService(t.database.db),
      collector: new EvidenceCollector(t.database.db, new MemoryService(t.database.db), new KnowledgeQueries(t.database.db)),
      rootOf: () => t.database.db.select().from(projectsTable).all()[0]!.rootPath,
      hasCollected: (p) => intelligence.hasCollected(p),
      log: (e) => entries.push(e),
    });
    await service.ask(id, "Why did we choose Stripe for payments?");
    behaviour = "junk";
    await expect(service.ask(id, "Why did we choose Stripe for payments?")).rejects.toThrow();
    expect(entries.map((e) => e.outcome)).toEqual(["ok", "malformed"]);
    for (const e of entries) {
      expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(["event", "items", "local", "model", "ms", "outcome", "promptChars"]));
      expect(Object.keys(e).every((k) => ["event", "items", "local", "model", "ms", "outcome", "promptChars", "promptTokens", "completionTokens"].includes(k))).toBe(true);
      expect(JSON.stringify(e)).not.toMatch(/Stripe|oolong|payments/i);
    }
  });
});

