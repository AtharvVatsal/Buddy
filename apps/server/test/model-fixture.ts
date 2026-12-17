import { mkdirSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, vi } from "vitest";
import type { IntelligenceState } from "@buddy/shared";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

export interface Chat {
  messages: { role: string; content: string }[];
  response_format: { type: string };
}

type Answer = { claims: Record<string, unknown>[]; cannotTell: string[] };

/**
 * An OpenAI-compatible model on loopback that records every request. By default it answers about the shop's Stripe
 * decision; `behaviour` makes it misbehave, `answer` replaces what it says.
 */
export interface FakeModel {
  base: string;
  requests: { url: string; body: Chat | null }[];
  behaviour: "answer" | "junk" | "slow" | "made-up" | "all-made-up";
  /** How many of the next questions get an answer cut off at the length limit, as a model that ran out of room. */
  cutOffs: number;
  /** Replaces the reply: an answer, or any other JSON (an architecture proposal…), or a string sent as-is. */
  answer: ((items: Map<string, Record<string, unknown>>, body: Chat) => Answer | unknown) | null;
  /** The real questions it was asked (not the capability probe). */
  chats(): { url: string; body: Chat | null }[];
  close(): Promise<void>;
}

const PROBE = '{"answer": <integer>}';

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
const reply = (content: unknown) => ({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });

/** The evidence lines of a request, keyed by id. */
export function evidence(body: Chat): Map<string, Record<string, unknown>> {
  const user = body.messages.find((m) => m.role === "user")!.content;
  const lines = user.slice(user.indexOf("\n{") + 1).split("\n");
  return new Map(lines.filter((l) => l.startsWith("{")).map((l) => [JSON.parse(l).id as string, JSON.parse(l) as Record<string, unknown>]));
}

export async function startFakeModel(): Promise<FakeModel> {
  const fake: FakeModel = {
    base: "",
    requests: [],
    behaviour: "answer",
    cutOffs: 0,
    answer: null,
    chats: () => fake.requests.filter((r) => r.url === "/v1/chat/completions" && !r.body!.messages[0]!.content.includes(PROBE)),
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Chat) : null;
      fake.requests.push({ url: req.url!, body });
      if (req.url === "/v1/models") return send(res, 200, { data: [{ id: "tiny" }] });
      if (body!.messages[0]!.content.includes(PROBE)) return send(res, 200, reply({ answer: 4 }));
      if (fake.cutOffs > 0) {
        fake.cutOffs--;
        return send(res, 200, { choices: [{ message: { content: '{"explanation": "A long answer that' }, finish_reason: "length" }], usage: { prompt_tokens: 900, completion_tokens: 2048 } });
      }
      if (fake.behaviour === "junk") return send(res, 200, reply("I think Stripe was chosen."));
      if (fake.behaviour === "slow") return void setTimeout(() => send(res, 200, reply({ claims: [], cannotTell: [] })), 7_000);
      const items = evidence(body!);
      if (fake.answer) return send(res, 200, reply(fake.answer(items, body!)));
      // the Stripe commit when it was supplied, otherwise the first item: always a real id
      const stripe = [...items].find(([, v]) => JSON.stringify(v).includes("Chose Stripe"))?.[0] ?? [...items.keys()][0];
      const madeUp = { text: "A security audit required it.", label: "documented", confidence: "high", confidenceReason: "Audit report.", evidence: ["E999"], alternativeTo: null };
      const claims =
        fake.behaviour === "all-made-up"
          ? [madeUp]
          : [
              { text: "Stripe was chosen over PayPal for its API.", label: "documented", confidence: "high", confidenceReason: "The commit message says so.", evidence: [stripe], alternativeTo: null },
              { text: "Payments were added in their own commit.", label: "inferred", confidence: "medium", confidenceReason: "Seen in the history.", evidence: [stripe], alternativeTo: null },
              ...(fake.behaviour === "made-up" ? [madeUp] : []),
            ];
      send(res, 200, reply({ claims, cannotTell: ["Who made the decision."] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  return fake;
}

/**
 * A collected project with a doc, a note, a secret file and a token in a message, pointed at the fake model with AI
 * reasoning still off.
 */
export async function collectedShop(fake: FakeModel, opts: { cloud?: boolean } = {}): Promise<{ t: TestApp; id: string; dir: string }> {
  const t = await createTestApp({}, opts.cloud ? { modelLocality: async () => ({ local: false, addresses: ["10.0.0.5"] }) } : {});
  const dir = join(t.workDir, "shop");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Ada Lovelace");
  git(dir, "config", "user.email", "ada@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  commit(dir, "feat: start the shop", { "README.md": "# Shop\n\nSells rare oolong tea.\n", "src/app.ts": "a\n" });
  commit(dir, "feat: add payments through Stripe\n\nChose Stripe over PayPal for its API.", { "src/payments.ts": "p\n", ".env": "K=1\n" });
  commit(dir, "fix: payments rounding\n\napi_key = sk-live-" + "q".repeat(30), { "src/payments.ts": "p2\n" });
  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Payments in one module", content: "All payment code stays in payments.ts, says the team." } });
  await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
  await collected(t, id);
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { endpoint: fake.base, model: "tiny", timeoutSeconds: 5 } });
  return { t, id, dir };
}

export function commit(dir: string, message: string, files: Record<string, string>): void {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

/** Waits until the project's latest collection run has completed. */
export async function collected(t: TestApp, id: string): Promise<IntelligenceState> {
  let state: IntelligenceState | undefined;
  await vi.waitFor(
    async () => {
      state = (await t.call(`/api/projects/${id}/intelligence`)).json();
      expect(state!.collection.lastRun?.status).toBe("completed");
    },
    { timeout: 10_000, interval: 50 },
  );
  return state!;
}

/** Runs collection again and waits until that run, not an earlier one, has completed. */
export async function recollect(t: TestApp, id: string): Promise<IntelligenceState> {
  const before = (await t.call(`/api/projects/${id}/intelligence`)).json().collection.coverage?.asOf as string | undefined;
  await t.call({ method: "POST", url: `/api/projects/${id}/intelligence/collect` });
  let state: IntelligenceState | undefined;
  await vi.waitFor(
    async () => {
      state = (await t.call(`/api/projects/${id}/intelligence`)).json();
      expect(state!.collection.lastRun?.status).toBe("completed");
      expect(state!.collection.coverage?.asOf).not.toBe(before);
    },
    { timeout: 10_000, interval: 50 },
  );
  return state!;
}
