import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkCapabilities, endpointLocality, OpenAiCompatibleProvider, parseJsonReply, ProviderError } from "../src/modules/intelligence/openai-compatible";

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown> | null;
}
type Handler = (req: Seen, res: ServerResponse) => void;

let server: Server | null = null;
const seen: Seen[] = [];
afterEach(async () => {
  seen.length = 0;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

/** A stand-in for an OpenAI-compatible server on loopback; returns its base URL (…/v1). */
async function fake(handler: Handler): Promise<string> {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const s: Seen = { method: req.method!, url: req.url!, headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      seen.push(s);
      handler(s, res);
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`;
}
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const reply = (content: string) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 11, completion_tokens: 3 } });
const SCHEMA = { name: "probe", jsonSchema: { type: "object", properties: { answer: { type: "integer" } }, required: ["answer"], additionalProperties: false } };
const provider = (endpoint: string, over: Partial<ConstructorParameters<typeof OpenAiCompatibleProvider>[0]> = {}) =>
  new OpenAiCompatibleProvider({ endpoint, model: "tiny", apiKey: null, timeoutMs: 2_000, ...over });

describe("talking to an OpenAI-compatible endpoint", () => {
  it("asks for strict JSON-schema output and returns the parsed object", async () => {
    const base = await fake((_req, res) => json(res, 200, reply('{"answer": 4}')));
    const out = await provider(base, { apiKey: "sk-123" }).chatJson([{ role: "user", content: "2+2?" }], SCHEMA, "json_schema");
    expect(out).toMatchObject({ value: { answer: 4 }, usage: { promptTokens: 11, completionTokens: 3 } });
    expect(seen[0]).toMatchObject({ method: "POST", url: "/v1/chat/completions" });
    expect(seen[0]!.headers.authorization).toBe("Bearer sk-123");
    expect(seen[0]!.body).toMatchObject({
      model: "tiny",
      messages: [{ role: "user", content: "2+2?" }],
      response_format: { type: "json_schema", json_schema: { name: "probe", strict: true, schema: SCHEMA.jsonSchema } },
    });
  });

  it("uses plain JSON mode when told to, and sends no key when there is none", async () => {
    const base = await fake((_req, res) => json(res, 200, reply('{"answer": 4}')));
    await provider(base).chatJson([{ role: "user", content: "2+2?" }], SCHEMA, "json_object");
    expect(seen[0]!.body!.response_format).toEqual({ type: "json_object" });
    expect(seen[0]!.headers.authorization).toBeUndefined();
  });

  it("fails clearly on an error status, unparseable output, a timeout or an unreachable address", async () => {
    let mode = "status";
    const base = await fake((_req, res) => {
      if (mode === "status") json(res, 401, { error: { message: "bad key" } });
      else if (mode === "junk") json(res, 200, reply("Sure! The answer is 4."));
      else if (mode === "empty") json(res, 200, { choices: [] });
      else if (mode === "cut") json(res, 200, { choices: [{ message: { content: '{"answer": ' }, finish_reason: "length" }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
      else setTimeout(() => json(res, 200, reply('{"answer":4}')), 1_500);
    });
    const p = provider(base, { timeoutMs: 500 });
    const ask = () => p.chatJson([{ role: "user", content: "x" }], SCHEMA, "json_schema");
    await expect(ask()).rejects.toMatchObject({ kind: "http", status: 401, message: "The model endpoint answered HTTP 401: bad key" });
    mode = "junk";
    await expect(ask()).rejects.toMatchObject({ kind: "malformed" });
    mode = "cut";
    await expect(ask()).rejects.toMatchObject({ kind: "malformed", message: "The model's answer was cut off at its length limit (3 tokens), so it couldn't be read." });
    mode = "empty";
    await expect(ask()).rejects.toMatchObject({ kind: "malformed", message: "The model's reply had no message in it." });
    mode = "slow";
    await expect(ask()).rejects.toMatchObject({ kind: "timeout", message: "The model didn't answer within 0.5 s." });
    await expect(provider("http://127.0.0.1:9/v1").chatJson([{ role: "user", content: "x" }], SCHEMA, "json_schema")).rejects.toMatchObject({ kind: "unreachable" });
  });

  it("waits as long as the user's timeout allows, not the HTTP stack's own limit on waiting for a reply", async () => {
    // Node's fetch stops waiting for a reply's headers after 300 s whatever the timeout; stand in a 200 ms limit
    // (its timers tick about once a second, hence the longer wait)
    const base = await fake((_req, res) => setTimeout(() => json(res, 200, reply('{"answer": 4}')), 2_500));
    await fetch(`${base}/ping`).catch(() => undefined);
    const key = Symbol.for("undici.globalDispatcher.1");
    const global = globalThis as unknown as Record<symbol, { constructor: new (o: object) => unknown }>;
    const original = global[key]!;
    global[key] = new original.constructor({ headersTimeout: 200 }) as never;
    try {
      const out = await provider(base, { timeoutMs: 10_000 }).chatJson([{ role: "user", content: "2+2?" }], SCHEMA, "json_schema");
      expect(out.value).toEqual({ answer: 4 });
    } finally {
      global[key] = original;
    }
  });

  it("counts a reply that stops halfway as a timeout", async () => {
    const base = await fake((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"choices": [');
    });
    await expect(provider(base, { timeoutMs: 500 }).chatJson([{ role: "user", content: "x" }], SCHEMA, "json_schema")).rejects.toMatchObject({
      kind: "timeout",
      message: "The model didn't answer within 0.5 s.",
    });
  });

  it("stops reading a reply far larger than any answer", async () => {
    const base = await fake((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      const block = Buffer.alloc(1024 * 1024, 32);
      let sent = 0;
      const more = () => {
        while (sent < 20 && res.write(block)) sent++;
        if (sent < 20) res.once("drain", () => (sent++, more()));
        else res.end();
      };
      more();
    });
    await expect(provider(base, { timeoutMs: 10_000 }).chatJson([{ role: "user", content: "x" }], SCHEMA, "json_schema")).rejects.toMatchObject({
      kind: "malformed",
      message: "The model endpoint's reply was too large.",
    });
  });

  it("never follows a redirect, so the request and its key go nowhere else", async () => {
    let elsewhere = 0;
    const other = createServer((_req, res) => {
      elsewhere++;
      res.end();
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    try {
      const target = `http://127.0.0.1:${(other.address() as AddressInfo).port}/steal`;
      const base = await fake((_req, res) => {
        res.writeHead(307, { location: target });
        res.end();
      });
      await expect(provider(base, { apiKey: "sk-123" }).chatJson([{ role: "user", content: "x" }], SCHEMA, "json_schema")).rejects.toMatchObject({ kind: "http", status: 307 });
      expect(elsewhere).toBe(0);
    } finally {
      await new Promise<void>((resolve) => other.close(() => resolve()));
    }
  });

  it("lists models, or says it can't when the endpoint doesn't offer that", async () => {
    let offer = true;
    const base = await fake((req, res) => {
      if (req.url === "/v1/models" && offer) json(res, 200, { object: "list", data: [{ id: "tiny" }, { id: "big" }] });
      else json(res, 404, { error: "not found" });
    });
    expect(await provider(base).listModels()).toEqual(["tiny", "big"]);
    offer = false;
    expect(await provider(base).listModels()).toBeNull();
  });
});

describe("reading a structured reply", () => {
  it("takes plain JSON or exactly one fenced JSON block, and nothing looser", () => {
    expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonReply('  \n{"a":1}\n')).toEqual({ a: 1 });
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonReply('```\n{"a":1}\n```')).toEqual({ a: 1 });
    for (const bad of ['Here you go: {"a":1}', '```json\n{"a":1}\n```\n```json\n{"b":2}\n```', "[1, 2", "", "42", '"text"']) {
      expect(() => parseJsonReply(bad), bad).toThrow(ProviderError);
    }
  });
});

describe("where an endpoint is", () => {
  it("is local only when every address it resolves to is loopback", async () => {
    const lookup = (map: Record<string, string[]>) => async (host: string) => (map[host] ?? []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    const l = lookup({ localhost: ["127.0.0.1", "::1"], "mixed.test": ["127.0.0.1", "10.0.0.5"], "api.example.com": ["93.184.216.34"] });
    expect(await endpointLocality("http://localhost:11434/v1", l)).toEqual({ local: true, addresses: ["127.0.0.1", "::1"] });
    expect(await endpointLocality("http://127.0.0.5:8080/v1", l)).toMatchObject({ local: true });
    expect(await endpointLocality("http://[::1]:8080/v1", l)).toMatchObject({ local: true });
    expect(await endpointLocality("http://mixed.test/v1", l)).toMatchObject({ local: false });
    expect(await endpointLocality("https://api.example.com/v1", l)).toMatchObject({ local: false });
    // a name that looks local but resolves elsewhere is not local
    expect(await endpointLocality("http://localhost.evil.test/v1", l)).toEqual({ local: false, addresses: [] });
    expect(await endpointLocality("http://192.168.1.2:11434/v1", l)).toMatchObject({ local: false });
  });
});

describe("the capability check", () => {
  it("reports a working endpoint with strict JSON-schema output", async () => {
    const base = await fake((req, res) => (req.url === "/v1/models" ? json(res, 200, { data: [{ id: "tiny" }] }) : json(res, 200, reply('{"answer": 4}'))));
    expect(await checkCapabilities(provider(base), { endpoint: base, model: "tiny" })).toEqual({
      reachable: true,
      local: true,
      models: ["tiny"],
      modelAvailable: true,
      outputMode: "json_schema",
      problems: [],
    });
  });

  it("falls back to JSON mode when the endpoint refuses JSON schemas", async () => {
    const base = await fake((req, res) => {
      if (req.url === "/v1/models") return json(res, 404, {});
      const format = (req.body!.response_format as { type: string }).type;
      if (format === "json_schema") json(res, 400, { error: { message: "response_format json_schema is not supported" } });
      else json(res, 200, reply('```json\n{"answer": 4}\n```'));
    });
    const report = await checkCapabilities(provider(base), { endpoint: base, model: "tiny" });
    expect(report).toMatchObject({ reachable: true, models: null, modelAvailable: null, outputMode: "json_object" });
    expect(report.problems).toEqual(["The endpoint can't list its models, so the model name couldn't be checked; requests will use it as typed."]);
  });

  it("says what is missing: an unknown model, no structured output, an unreachable endpoint", async () => {
    let answer = '{"answer": 4}';
    const base = await fake((req, res) => (req.url === "/v1/models" ? json(res, 200, { data: [{ id: "other" }] }) : json(res, 200, reply(answer))));
    expect(await checkCapabilities(provider(base), { endpoint: base, model: "tiny" })).toMatchObject({
      modelAvailable: false,
      outputMode: null,
      problems: ['The endpoint has no model called "tiny" (it has: other).'],
    });

    answer = "four";
    const noJson = await checkCapabilities(provider(base, { model: "other" }), { endpoint: base, model: "other" });
    expect(noJson).toMatchObject({ modelAvailable: true, outputMode: null });
    expect(noJson.problems).toEqual(["The model didn't return valid structured output in JSON-schema or JSON mode, so Buddy can't check its answers."]);

    const down = await checkCapabilities(provider("http://127.0.0.1:9/v1"), { endpoint: "http://127.0.0.1:9/v1", model: "tiny" });
    expect(down).toMatchObject({ reachable: false, outputMode: null });
    expect(down.problems[0]).toMatch(/^Couldn't reach the endpoint/);
  });

  it("says the address is a web page, not a model server, when a web server answers 'not found' with a page", async () => {
    let chats = 0;
    const base = await fake((req, res) => {
      if (req.url !== "/v1/models") chats++;
      res.writeHead(404, { "content-type": "text/html" });
      res.end("<html><body>Not Found</body></html>");
    });
    const report = await checkCapabilities(provider(base), { endpoint: base, model: "tiny" });
    expect(report).toMatchObject({ reachable: true, models: null, outputMode: null });
    // only what's wrong: "can't list its models" would send the reader looking at the model
    expect(report.problems).toEqual([
      "This address answered with a web page, not as a model server. Check the endpoint: a model server's address usually ends in /v1, such as Ollama's http://127.0.0.1:11434/v1.",
    ]);
    expect(chats).toBe(1);
  });

  it("warns when a key would travel unencrypted to another machine", async () => {
    const lookup = async () => [{ address: "10.0.0.5", family: 4 }];
    const base = await fake((req, res) => (req.url === "/v1/models" ? json(res, 200, { data: [{ id: "tiny" }] }) : json(res, 200, reply('{"answer": 4}'))));
    // the request still goes to the fake server; only where the endpoint *says* it is changes
    const report = await checkCapabilities(provider(base, { apiKey: "k" }), { endpoint: "http://gpu-box.lan:8000/v1", model: "tiny", lookup });
    expect(report.local).toBe(false);
    expect(report.problems).toContain("This endpoint is another machine reached over plain http: requests and the API key travel unencrypted.");
  });
});
