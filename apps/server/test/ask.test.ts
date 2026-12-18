import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kbClaimEvidence, kbClaims, kbInsights, projects as projectsTable } from "@buddy/database";
import { AskResultSchema, type IntelligenceState } from "@buddy/shared";
import { AskService } from "../src/modules/intelligence/ask";
import { ConversationService } from "../src/modules/intelligence/conversations";
import { EvidenceCollector } from "../src/modules/intelligence/context-evidence";
import { DataControlsService } from "../src/modules/intelligence/data-controls";
import { IntelligenceService } from "../src/modules/intelligence/service";
import { ModelSettingsService } from "../src/modules/intelligence/model-settings";
import { KnowledgeQueries } from "../src/modules/intelligence/queries";
import { MemoryService } from "../src/modules/memory/service";
import { git, writeFiles, type TestApp } from "./helpers";
import { collectedShop, startFakeModel, type FakeModel } from "./model-fixture";

let t: TestApp;
let fake: FakeModel;

beforeEach(async () => {
  fake = await startFakeModel();
});
afterEach(async () => {
  await t.close();
  await fake.close();
});

async function project(opts: { cloud?: boolean } = {}): Promise<string> {
  const shop = await collectedShop(fake, opts);
  t = shop.t;
  return shop.id;
}
const ask = (id: string, question = "Why did we choose Stripe for payments?") => t.call({ method: "POST", url: `/api/projects/${id}/intelligence/ask`, payload: { question } });
const chats = () => fake.chats();

describe("asking about a project", () => {
  it("answers with checked claims and stores them with their evidence", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.behaviour = "made-up";
    const res = await ask(id);
    expect(res.statusCode).toBe(200);
    const out = AskResultSchema.parse(res.json()).turn.answer;
    expect(out.claims.map((c) => [c.text, c.label, c.validation])).toEqual([
      ["Stripe was chosen over PayPal for its API.", "documented", "valid"],
      ["Payments were added in their own commit.", "inferred", "downgraded"], // inferred from a single piece: low confidence
    ]);
    expect(out.dropped).toEqual([{ text: "A security audit required it.", reason: "It cited no evidence Buddy supplied (E999)." }]);
    expect(out.cannotTell).toEqual(["Who made the decision."]);
    // the token and the .env path never reached storage, so nothing had to be removed on the way out
    expect(out.context).toMatchObject({ local: true, redactions: 0, excludedPaths: 0 });
    expect(out.claims[0]!.evidence[0]).toMatchObject({ type: "commit" });

    const insight = t.database.db.select().from(kbInsights).where(eq(kbInsights.id, out.id)).get()!;
    expect(insight).toMatchObject({ projectId: id, kind: "answer", provider: "openai-compatible", model: "tiny", reviewStatus: "unreviewed", stale: false });
    const claims = t.database.db.select().from(kbClaims).where(eq(kbClaims.insightId, insight.id)).all();
    expect(claims.map((c) => [c.ordinal, c.label, c.validation])).toEqual([
      [0, "documented", "valid"],
      [1, "inferred", "downgraded"],
    ]);
    const ev = t.database.db.select().from(kbClaimEvidence).where(eq(kbClaimEvidence.claimId, claims[0]!.id)).all();
    expect(ev).toEqual([expect.objectContaining({ refType: "commit", sha: out.claims[0]!.evidence[0]!.type === "commit" ? out.claims[0]!.evidence[0]!.sha : "" })]);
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
    const probe = JSON.stringify(fake.requests.find((r) => r.body?.messages[0]!.content.includes('{"answer": <integer>}'))!.body);
    expect(probe).not.toMatch(/Stripe|oolong|payments|shop/i);
  });

  it("to a cloud endpoint, sends nothing until allowed, then only the switched-on categories", async () => {
    // the fake listens on loopback; Buddy is told it is another machine
    const id = await project({ cloud: true });
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const refused = await ask(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toMatch(/^This project doesn't allow sending anything to a cloud endpoint\./);
    expect(fake.requests).toEqual([]); // not even the capability probe

    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence/data-controls`, payload: { cloudAllowed: true, cloud: { commitMessages: true } } });
    const res = await ask(id);
    expect(res.statusCode).toBe(200);
    const sent = JSON.stringify(chats()[0]!.body);
    expect(sent).toContain("Chose Stripe over PayPal");
    expect(sent).not.toContain("oolong"); // doc text
    expect(sent).not.toContain("says the team"); // note text
    expect(sent).not.toContain("payments.ts"); // file paths
    expect(sent).not.toContain("sk-live-");
    const out = AskResultSchema.parse(res.json()).turn.answer;
    expect(out.context!.local).toBe(false);
    expect(out.context!.withheld.map((w) => w.category)).toEqual(["filePaths", "docText", "noteText"]);
  });

  it("asks nothing while AI reasoning is off, or before history is collected", async () => {
    const id = await project();
    const off = await ask(id);
    expect(off.statusCode).toBe(409);
    expect(off.json().error.message).toBe("AI reasoning is switched off. Switch it on in the model provider settings first.");
    expect(fake.requests).toEqual([]);
  });

  it("fails clearly, and stores nothing, when the model answers junk or too slowly", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.behaviour = "junk";
    const junk = await ask(id);
    expect(junk.statusCode).toBe(502);
    expect(junk.json().error).toEqual({ code: "model_error", message: "The model's reply wasn't a JSON object." });
    fake.behaviour = "slow";
    const slow = await ask(id);
    expect(slow.statusCode).toBe(504);
    expect(slow.json().error.message).toBe("The model didn't answer within 5 s.");
    expect(t.database.db.select().from(kbInsights).all()).toEqual([]);
    // Buddy itself is unaffected
    expect((await t.call("/api/health")).statusCode).toBe(200);
  }, 30_000);

  it("names evidence by what it is, not by the ids the model was given", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.answer = (items) => {
      const commit = [...items].find(([, v]) => JSON.stringify(v).includes("Chose Stripe"))![0];
      const readme = [...items].find(([, v]) => JSON.stringify(v).includes("oolong"))![0];
      return {
        claims: [{ text: `Stripe came in ${commit}.`, label: "inferred", confidence: "medium", confidenceReason: `${commit} says so and ${readme} describes the shop; E99 is not real.`, evidence: [commit, readme], alternativeTo: null }],
        cannotTell: [`Whether ${readme} is current.`],
      };
    };
    const out = AskResultSchema.parse((await ask(id)).json()).turn.answer;
    const sha = out.claims[0]!.evidence[0]!.type === "commit" ? out.claims[0]!.evidence[0]!.sha.slice(0, 7) : "";
    expect(out.claims[0]!.text).toBe(`Stripe came in commit ${sha}.`);
    expect(out.claims[0]!.confidenceReason).toBe(`commit ${sha} says so and README.md describes the shop; E99 is not real.`);
    expect(out.cannotTell).toEqual(["Whether README.md is current."]);
  });

  it("doesn't expect evidence to repeat the project's name when checking a claim", async () => {
    const id = await project();
    t.database.db.update(projectsTable).set({ name: "Teahouse" }).where(eq(projectsTable.id, id)).run(); // a name that isn't the folder's
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.answer = (items) => {
      const readme = [...items].find(([, v]) => JSON.stringify(v).includes("oolong"))![0];
      return { claims: [{ text: "Teahouse sells rare oolong tea.", label: "documented", confidence: "high", confidenceReason: "The README says so.", evidence: [readme], alternativeTo: null }], cannotTell: [] };
    };
    const out = AskResultSchema.parse((await ask(id, "What does Teahouse sell?")).json()).turn.answer;
    expect(out.claims.map((c) => [c.label, c.confidence, c.validation])).toEqual([["documented", "high", "valid"]]);
  });

  it("answers from the counts Buddy worked out from the whole history, and keeps them as evidence", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    fake.answer = (items) => {
      const counts = [...items].find(([, v]) => v.what === "facts · the whole history, as Buddy counted it")![0];
      const people = [...items].find(([, v]) => v.what === "facts · people by commits, as Buddy counted them")![0];
      return {
        claims: [{ text: `Ada Lovelace made all 3 commits (${people}).`, label: "observed", confidence: "high", confidenceReason: `${counts} and ${people} count them.`, evidence: [counts, people], alternativeTo: null }],
        cannotTell: [],
      };
    };
    const out = AskResultSchema.parse((await ask(id, "Who has worked on the shop?")).json()).turn.answer;
    expect(out.claims.map((c) => [c.text, c.label, c.validation])).toEqual([["Ada Lovelace made all 3 commits (the people-by-commits count).", "observed", "valid"]]);
    expect(out.claims[0]!.confidenceReason).toBe("the history's counts and the people-by-commits count count them.");
    expect(out.claims[0]!.evidence).toEqual([
      { type: "fact", name: "history" },
      { type: "fact", name: "contributors" },
    ]);
    const stored = t.database.db.select().from(kbClaimEvidence).all().filter((e) => e.refType === "fact");
    expect(stored.map((e) => e.refName)).toEqual(["history", "contributors"]);
  });

  it("tells the model to question a question's premise and never to supply a reason the evidence doesn't state", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    const out = AskResultSchema.parse((await ask(id, "Why did the shop move from PayPal to Stripe?")).json()).turn.answer;
    const system = chats().at(-1)!.body!.messages[0]!.content;
    expect(system).toContain("If the question assumes something the evidence doesn't show");
    expect(system).toContain("Give a reason (why) only when the evidence states it");
    expect(system).toContain('Items whose "what" starts with "facts" are counts Buddy worked out from the whole history');
    const stored = t.database.db.select().from(kbInsights).where(eq(kbInsights.id, out.id)).get()!;
    expect(stored.promptVersion).toBe("answer-4");
  });

  it("refuses an empty or oversized question", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    for (const question of ["", "   ", "x".repeat(2_001)]) expect((await ask(id, question)).statusCode).toBe(400);
  });

  it("keeps collecting history while a model request is slow", async () => {
    const id = await project();
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
    await ask(id, "warm up"); // runs the capability check, so the slow request below is the only one
    fake.behaviour = "slow";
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
      conversations: new ConversationService(t.database.db),
      rootOf: () => t.database.db.select().from(projectsTable).all()[0]!.rootPath,
      hasCollected: (p) => intelligence.hasCollected(p),
      log: (e) => entries.push(e),
    });
    await service.ask(id, "Why did we choose Stripe for payments?");
    fake.behaviour = "junk";
    await expect(service.ask(id, "Why did we choose Stripe for payments?")).rejects.toThrow();
    expect(entries.map((e) => e.outcome)).toEqual(["ok", "malformed"]);
    for (const e of entries) {
      expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(["event", "items", "local", "model", "ms", "outcome", "promptChars"]));
      expect(Object.keys(e).every((k) => ["event", "items", "local", "model", "ms", "outcome", "promptChars", "promptTokens", "completionTokens"].includes(k))).toBe(true);
      expect(JSON.stringify(e)).not.toMatch(/Stripe|oolong|payments/i);
    }
  });
});

