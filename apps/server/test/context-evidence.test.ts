import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DataControls } from "@buddy/shared";
import { buildContext, EvidenceCollector, historyIntents } from "../src/modules/intelligence/context-evidence";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { outboundPolicy } from "../src/modules/intelligence/outbound";
import { KnowledgeQueries } from "../src/modules/intelligence/queries";
import { MemoryService } from "../src/modules/memory/service";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

const ON = { commitMessages: true, filePaths: true, docText: true, noteText: true, codeExcerpts: true };
const OFF = { commitMessages: false, filePaths: false, docText: false, noteText: false, codeExcerpts: false };
const controls = (over: Partial<DataControls> = {}): DataControls => ({ cloudAllowed: false, local: ON, cloud: OFF, excludedPaths: [], ...over });

let t: TestApp;
let dir: string;
let id: string;
let collector: EvidenceCollector;
beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "shop");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  let day = 0;
  const commit = (message: string, files: Record<string, string>) => {
    writeFiles(dir, files);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message, "--date", `2026-11-0${++day}T10:00:00Z`); // a day apart, in order
  };
  commit("feat: start the shop", { "README.md": "# Shop\n\nA small shop that sells tea.\n", "src/app.ts": "app\n" });
  commit("feat: add payments through Stripe\n\nChose Stripe over PayPal for its API.", { "src/payments.ts": "pay\n", ".env": "KEY=1\n" });
  commit("fix: payments rounding\n\ntoken: ghp_" + "z".repeat(36), { "src/payments.ts": "pay2\n" });
  commit("docs: decide on Postgres", { "docs/adr/0001-postgres.md": "# Use Postgres\n\nStatus: Accepted\n\nWe need transactions.\n" });
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  const ingest = new HistoryIngestService(t.database.db, () => dir);
  ingest.start(id);
  await ingest.idle();
  await ingest.shutdown();
  const memory = new MemoryService(t.database.db);
  memory.create(id, { category: "decision", title: "Payments go through one module", content: "All payment code lives in src/payments.ts.", relatedFiles: ["src/payments.ts"] });
  collector = new EvidenceCollector(t.database.db, memory, new KnowledgeQueries(t.database.db));
});
afterEach(async () => {
  await t.close();
});

describe("building the context for a question", () => {
  it("gathers matching commits, docs, notes and milestones, with ids to cite", async () => {
    const candidates = await collector.candidates(id, dir, "Why did we choose Stripe for payments?");
    const ctx = buildContext(candidates, outboundPolicy(controls(), true), 4_000);
    expect(ctx.items.map((i) => i.id)).toEqual(ctx.items.map((_, n) => `E${n + 1}`));
    const kinds = ctx.items.map((i) => i.ref.type);
    expect(kinds).toEqual(expect.arrayContaining(["commit", "doc", "note", "milestone"]));
    // the Stripe commit is in, with its message
    expect(ctx.prompt).toContain("Chose Stripe over PayPal for its API.");
    expect(ctx.prompt).toContain("A small shop that sells tea.");
    expect(ctx.prompt).toContain("All payment code lives in src/payments.ts.");
    // every line is one JSON object
    for (const line of ctx.prompt.split("\n")) expect(() => JSON.parse(line), line).not.toThrow();
    expect(ctx.tokens).toBeLessThanOrEqual(4_000);
    expect(ctx.leftOut).toBe(0);
  });

  it("never puts a secret file's name or a token in the prompt", async () => {
    const ctx = buildContext(await collector.candidates(id, dir, "payments"), outboundPolicy(controls(), true), 4_000);
    expect(ctx.prompt).not.toContain(".env");
    expect(ctx.prompt).not.toContain("ghp_");
    expect(ctx.prompt).toContain("[redacted]");
    // blanked and left out when the history was collected, so the gate (tested on its own in data-controls) has nothing left to remove
    expect(ctx.gate).toMatchObject({ redactions: 0, excludedPaths: 0 });
  });

  it("sends only the categories the project allows for a cloud endpoint", async () => {
    const policy = outboundPolicy(controls({ cloudAllowed: true, cloud: { ...OFF, commitMessages: true } }), false);
    const ctx = buildContext(await collector.candidates(id, dir, "Stripe payments"), policy, 4_000);
    expect(ctx.prompt).toContain("Chose Stripe over PayPal");
    expect(ctx.prompt).not.toContain("sells tea"); // doc text
    expect(ctx.prompt).not.toContain("All payment code lives"); // note text
    expect(ctx.prompt).not.toContain("src/payments.ts"); // file paths
    // counts, dates and branch names go wherever evidence may go, as the headings that carry them always have
    expect(ctx.items.every((i) => i.fields.every((f) => f.category === "commitMessages" || f.category === "structure"))).toBe(true);
    expect(ctx.prompt).toContain('"counts":"4 commits that a branch or tag reaches, from');
  });

  it("fits a small budget by leaving out the least useful evidence, and says how much", async () => {
    const candidates = await collector.candidates(id, dir, "Stripe payments");
    const roomy = buildContext(candidates, outboundPolicy(controls(), true), 4_000);
    const tight = buildContext(candidates, outboundPolicy(controls(), true), 120);
    expect(tight.items.length).toBeGreaterThan(0);
    expect(tight.items.length).toBeLessThan(roomy.items.length);
    expect(tight.leftOut).toBe(roomy.items.length - tight.items.length);
    expect(tight.tokens).toBeLessThanOrEqual(120);
    // the best match survives
    expect(tight.prompt).toContain("Stripe");
  });

  it("falls back to recent history when the question matches nothing", async () => {
    const ctx = buildContext(await collector.candidates(id, dir, "tell me everything"), outboundPolicy(controls(), true), 4_000);
    expect(ctx.items.filter((i) => i.ref.type === "commit").length).toBeGreaterThan(0);
    expect(ctx.prompt).toContain("decide on Postgres");
  });

  const first = async (question: string) => {
    const ctx = buildContext(await collector.candidates(id, dir, question), outboundPolicy(controls(), true), 4_000);
    return ctx.items.map((i) => (i.ref.type === "commit" ? `commit ${(i.fields[0]!.text ?? "").split("\n")[0]}` : i.ref.type === "fact" ? `fact ${i.ref.name}` : i.ref.type));
  };

  it("always sends the history's counts, and people by commits first when a question asks who", async () => {
    expect(await first("Why did we choose Stripe for payments?")).toContain("fact history");
    expect((await first("Who has worked on the shop?"))[0]).toBe("fact contributors");
  });

  it("brings the first commits when a question asks how it started, and the latest when it asks what's recent", async () => {
    expect((await first("How did the shop start?")).slice(0, 3)).toEqual(["commit feat: start the shop", "commit feat: add payments through Stripe", "commit fix: payments rounding"]);
    expect((await first("What was worked on most recently?"))[0]).toBe("commit docs: decide on Postgres");
  });

  it("puts milestone candidates ahead of word matches when a question asks how the project developed", async () => {
    expect((await first("How did payments develop over time?"))[0]).toBe("milestone");
    expect((await first("Why did we choose Stripe for payments?"))[0]).toMatch(/^commit /);
  });

  it("reads what a question asks about the history's shape from its words", () => {
    expect([...historyIntents("Who started Django?")]).toEqual(["people", "start"]);
    expect([...historyIntents("Does the main branch use merge commits?")]).toEqual(["merges"]);
    expect([...historyIntents("What has been worked on most recently?")]).toEqual(["recent"]);
    expect([...historyIntents("How did it develop over time? Give the main stages in order.")]).toEqual(["stages"]);
    expect([...historyIntents("Why is better-sqlite3 installed from prebuilds?")]).toEqual([]);
  });

  it("reads intents from the current question only, not the earlier ones sent with it", async () => {
    const items = await collector.candidates(id, dir, "And what about refunds?\nWho has worked on the shop?", "And what about refunds?");
    const people = items.find((c) => c.item.ref.type === "fact" && c.item.ref.name === "contributors")!;
    expect(people.priority).toBeLessThan(50);
  });
});
