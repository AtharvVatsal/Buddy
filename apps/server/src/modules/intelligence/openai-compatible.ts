import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

/** How a reply is made machine-readable: strict JSON schema where the endpoint supports it, plain JSON mode otherwise. */
export type OutputMode = "json_schema" | "json_object";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface JsonSchemaSpec {
  name: string;
  jsonSchema: Record<string, unknown>;
}

export interface ChatJsonResult {
  value: unknown;
  usage: { promptTokens: number; completionTokens: number } | null;
  ms: number;
}

/** What a model provider offers Buddy. One implementation for now: the OpenAI-compatible protocol. */
export interface ModelProvider {
  readonly hasKey: boolean;
  /** The models the endpoint offers; null when it doesn't say (not every compatible server lists them). */
  listModels(): Promise<string[] | null>;
  chatJson(messages: ChatMessage[], schema: JsonSchemaSpec, mode: OutputMode, opts?: { maxTokens?: number; signal?: AbortSignal }): Promise<ChatJsonResult>;
}

/** `not_a_model_server`: the address answers, but as a web page (a mistyped address, or Buddy's own). */
export type ProviderErrorKind = "unreachable" | "timeout" | "http" | "malformed" | "not_a_model_server";

const WEB_PAGE = "This address answered with a web page, not as a model server. Check the endpoint: a model server's address usually ends in /v1, such as Ollama's http://127.0.0.1:11434/v1.";
const isWebPage = (res: Response) => (res.headers.get("content-type") ?? "").toLowerCase().includes("text/html");

/** A failure talking to the model, in words fit to show. Never carries what was sent. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
    /** The answer stopped at the length limit: asking again for the same thing would stop there again. */
    readonly cutOff = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface OpenAiCompatibleOptions {
  /** The base URL, e.g. http://127.0.0.1:11434/v1; `/chat/completions` and `/models` are appended. */
  endpoint: string;
  model: string;
  apiKey: string | null;
  timeoutMs: number;
}

export class OpenAiCompatibleProvider implements ModelProvider {
  private readonly base: string;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.base = opts.endpoint.replace(/\/+$/, "");
  }

  get hasKey(): boolean {
    return this.opts.apiKey !== null;
  }

  async listModels(): Promise<string[] | null> {
    const res = await this.request("GET", "/models", undefined, undefined);
    // a page found at /models is a web app; one only "not found" may be a server that just doesn't list its models
    if (res.ok && isWebPage(res)) throw new ProviderError("not_a_model_server", WEB_PAGE);
    if (!res.ok) return null;
    try {
      const body = (await res.json()) as { data?: { id?: unknown }[] };
      const ids = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
      return Array.isArray(body.data) ? ids : null;
    } catch {
      return null;
    }
  }

  async chatJson(messages: ChatMessage[], schema: JsonSchemaSpec, mode: OutputMode, opts: { maxTokens?: number; signal?: AbortSignal } = {}): Promise<ChatJsonResult> {
    const started = performance.now();
    const response_format = mode === "json_schema" ? { type: "json_schema", json_schema: { name: schema.name, strict: true, schema: schema.jsonSchema } } : { type: "json_object" };
    const body = { model: this.opts.model, messages, response_format, temperature: 0, ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}) };
    const res = await this.request("POST", "/chat/completions", body, opts.signal);
    if (isWebPage(res)) throw new ProviderError("not_a_model_server", WEB_PAGE, res.status);
    if (!res.ok) throw new ProviderError("http", `The model endpoint answered HTTP ${res.status}${await errorText(res)}`, res.status);
    let parsed: { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } };
    try {
      parsed = (await res.json()) as typeof parsed;
    } catch {
      throw new ProviderError("malformed", "The model endpoint's reply wasn't JSON.");
    }
    const content = parsed.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new ProviderError("malformed", "The model's reply had no message in it.");
    const u = parsed.usage;
    const usage = u && typeof u.prompt_tokens === "number" && typeof u.completion_tokens === "number" ? { promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens } : null;
    let value: unknown;
    try {
      value = parseJsonReply(content);
    } catch (err) {
      // a reply cut off at the length limit is unreadable for a reason worth naming
      if (parsed.choices?.[0]?.finish_reason === "length") {
        throw new ProviderError("malformed", `The model's answer was cut off at its length limit${usage ? ` (${usage.completionTokens} tokens)` : ""}, so it couldn't be read.`, undefined, true);
      }
      throw err;
    }
    return { value, usage, ms: Math.round(performance.now() - started) };
  }

  private async request(method: string, path: string, body: unknown, signal: AbortSignal | undefined): Promise<Response> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    try {
      return await exchange(new URL(`${this.base}${path}`), {
        method,
        headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      if (timeout.aborted) throw new ProviderError("timeout", `The model didn't answer within ${+(this.opts.timeoutMs / 1000).toFixed(1)} s.`);
      if (signal?.aborted) throw new ProviderError("timeout", "The request was cancelled.");
      if (err instanceof ProviderError) throw err;
      const e = err as { code?: string; cause?: { code?: string } };
      const code = e.code ?? e.cause?.code;
      throw new ProviderError("unreachable", `Couldn't reach the endpoint${code ? ` (${code === "ECONNREFUSED" ? "connection refused" : code})` : ""}.`);
    }
  }
}

/** A model's reply is a few kilobytes; anything near this is not one. */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

/**
 * One HTTP exchange, read to the end under the signal. node:http rather than fetch: fetch stops waiting for a reply's
 * headers after 300 s whatever the timeout, and a model on a CPU can take longer. Redirects are never followed, so the
 * request and its key go nowhere else.
 */
function exchange(url: URL, init: { method: string; headers: Record<string, string>; body: string | undefined; signal: AbortSignal }): Promise<Response> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(url, { method: init.method, headers: init.headers, signal: init.signal }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const tooLarge = new ProviderError("malformed", "The model endpoint's reply was too large.");
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_REPLY_BYTES) req.destroy(tooLarge);
        else chunks.push(chunk);
      });
      res.on("error", (err) => reject(size > MAX_REPLY_BYTES ? tooLarge : err));
      res.on("close", () => {
        if (size > MAX_REPLY_BYTES) return reject(tooLarge);
        if (!res.complete) return reject(new Error("The reply ended early."));
        try {
          const status = res.statusCode ?? 0;
          const empty = status === 204 || status === 205 || status === 304;
          resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers: plainHeaders(res.headers) }));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("error", (err) => reject(err));
    req.end(init.body);
  });
}

function plainHeaders(h: IncomingHttpHeaders): [string, string][] {
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(h)) {
    if (typeof value === "string") out.push([name, value]);
    else if (Array.isArray(value)) for (const v of value) out.push([name, v]);
  }
  return out;
}

/** The endpoint's own error message, if it gave one in the usual place; never the raw body (it may echo the request). */
async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    const msg = typeof body.error === "string" ? body.error : typeof (body.error as { message?: unknown })?.message === "string" ? (body.error as { message: string }).message : null;
    return msg ? `: ${msg.slice(0, 200)}` : "";
  } catch {
    return "";
  }
}

/**
 * A structured reply: a JSON object or array, alone or as the only fenced code block (some JSON-mode servers wrap it).
 * Anything else is refused rather than dug out of surrounding prose.
 */
export function parseJsonReply(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  const candidate = fenced && !fenced[1]!.includes("```") ? fenced[1]!.trim() : trimmed;
  if (!candidate.startsWith("{") && !candidate.startsWith("[")) throw new ProviderError("malformed", "The model's reply wasn't a JSON object.");
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    throw new ProviderError("malformed", "The model's reply wasn't valid JSON.");
  }
}

type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
const systemLookup: Lookup = (host) => dnsLookup(host, { all: true });

function isLoopback(address: string): boolean {
  const v4 = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (isIP(v4) === 4) return v4.startsWith("127.");
  return address === "::1";
}

/**
 * Whether requests to this endpoint stay on this machine: only when every address its host resolves to is loopback.
 * Decided from addresses, not names ("localhost.example.com" is not local), and a name that doesn't resolve is not local.
 */
export async function endpointLocality(endpoint: string, lookup: Lookup = systemLookup): Promise<{ local: boolean; addresses: string[] }> {
  const host = new URL(endpoint).hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = (await lookup(host)).map((a) => a.address);
    } catch {
      addresses = [];
    }
  }
  return { local: addresses.length > 0 && addresses.every(isLoopback), addresses };
}

export interface CapabilityReport {
  reachable: boolean;
  local: boolean;
  /** Null when the endpoint can't list them. */
  models: string[] | null;
  /** Null when that couldn't be checked. */
  modelAvailable: boolean | null;
  /** The output mode that worked; null when none did. */
  outputMode: OutputMode | null;
  problems: string[];
}

const PROBE: JsonSchemaSpec = { name: "probe", jsonSchema: { type: "object", properties: { answer: { type: "integer" } }, required: ["answer"], additionalProperties: false } };
const PROBE_MESSAGES: ChatMessage[] = [
  { role: "system", content: 'Reply with a JSON object only, of the form {"answer": <integer>}.' },
  { role: "user", content: "What is 2 + 2?" },
];

/**
 * What works on an endpoint: reachable, the model there (when it lists models), and which structured-output mode
 * gives a reply of the right shape on a tiny probe. Says plainly what's missing.
 */
export async function checkCapabilities(provider: ModelProvider, opts: { endpoint: string; model: string; lookup?: Lookup }): Promise<CapabilityReport> {
  const { local } = await endpointLocality(opts.endpoint, opts.lookup);
  const report: CapabilityReport = { reachable: true, local, models: null, modelAvailable: null, outputMode: null, problems: [] };
  if (!local && new URL(opts.endpoint).protocol === "http:") {
    report.problems.push(`This endpoint is another machine reached over plain http: requests${provider.hasKey ? " and the API key" : ""} travel unencrypted.`);
  }
  try {
    report.models = await provider.listModels();
  } catch (err) {
    if (err instanceof ProviderError && err.kind === "not_a_model_server") return { ...report, problems: [...report.problems, err.message] };
    return { ...report, reachable: false, problems: [...report.problems, err instanceof ProviderError ? err.message : "Couldn't reach the endpoint."] };
  }
  const cantList = "The endpoint can't list its models, so the model name couldn't be checked; requests will use it as typed.";
  if (report.models === null) {
    report.problems.push(cantList);
  } else {
    report.modelAvailable = report.models.includes(opts.model);
    if (!report.modelAvailable) {
      report.problems.push(`The endpoint has no model called "${opts.model}" (it has: ${report.models.slice(0, 10).join(", ") || "none"}).`);
      return report;
    }
  }
  for (const mode of ["json_schema", "json_object"] as const) {
    try {
      const { value } = await provider.chatJson(PROBE_MESSAGES, PROBE, mode, { maxTokens: 50 });
      if (value !== null && typeof value === "object" && Number.isInteger((value as { answer?: unknown }).answer)) {
        report.outputMode = mode;
        return report;
      }
    } catch (err) {
      if (err instanceof ProviderError && err.kind === "not_a_model_server") {
        // a web page also explains why no models were listed: that line would send the reader looking at the model
        return { ...report, problems: [...report.problems.filter((p) => p !== cantList), err.message] };
      }
      if (err instanceof ProviderError && (err.kind === "unreachable" || err.kind === "timeout")) {
        return { ...report, reachable: err.kind !== "unreachable", problems: [...report.problems, err.message] };
      }
      // an error status or an unreadable reply: try the next mode
    }
  }
  report.problems.push("The model didn't return valid structured output in JSON-schema or JSON mode, so Buddy can't check its answers.");
  return report;
}
