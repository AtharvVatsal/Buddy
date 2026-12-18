import { isIP } from "node:net";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { appSettings, type BuddyDb } from "@buddy/database";
import type { ModelCheck, ModelSettings, UpdateModelSettings } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { keyFileExists, readKeyFile, removeKeyFile, writeKeyFile } from "./model-key";
import { checkCapabilities, OpenAiCompatibleProvider, type ModelProvider } from "./openai-compatible";

const KEY = "model_provider";
// a 7B model on a CPU took up to about three minutes to explain a project in the answer-quality evaluation
const DEFAULT_TIMEOUT_SECONDS = 300;
// local servers such as Ollama run models with a window of a few thousand tokens unless configured otherwise, and may
// drop what doesn't fit without saying so: assume a small window until the developer says more
const DEFAULT_CONTEXT_TOKENS = 4_096;

const StoredSchema = z.object({
  enabled: z.boolean().default(false),
  endpoint: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  timeoutSeconds: z.number().int().default(DEFAULT_TIMEOUT_SECONDS),
  contextTokens: z.number().int().default(DEFAULT_CONTEXT_TOKENS),
  outputMode: z.enum(["json_schema", "json_object"]).nullable().default(null),
  checkedAt: z.number().int().nullable().default(null),
});
type Stored = z.infer<typeof StoredSchema>;

const origin = (endpoint: string | null): string | null => (endpoint ? new URL(endpoint).origin : null);

const SELF = "That address is Buddy itself, not a model server. Use the address of the server that runs your model, such as Ollama's http://127.0.0.1:11434/v1.";

/** Whether an endpoint is one of Buddy's own ports on this computer, by name or address (no lookup needed for these). */
function isBuddyItself(endpoint: string, ownPorts: readonly number[]): boolean {
  const url = new URL(endpoint);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const here = host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || host === "::1" || (isIP(host) === 4 && host.startsWith("127."));
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return here && ownPorts.includes(port);
}

/** Where AI reasoning sends requests, and whether it may. Stored in `app_settings`; the key in its own file. */
export class ModelSettingsService {
  constructor(
    private readonly db: BuddyDb,
    private readonly dataDir: string,
    private readonly clock: () => number = Date.now,
    /** The ports Buddy answers on (its own and the web dev server's): never an endpoint. */
    private readonly ownPorts: readonly number[] = [],
  ) {}

  async get(): Promise<ModelSettings> {
    const { checkedAt, ...rest } = this.load();
    return { ...rest, checkedAt: checkedAt === null ? null : new Date(checkedAt).toISOString(), keySet: await keyFileExists(this.dataDir) };
  }

  /** The key for a request; null when none is set. */
  apiKey(): Promise<string | null> {
    return readKeyFile(this.dataDir);
  }

  async update(input: UpdateModelSettings): Promise<ModelSettings> {
    const { apiKey, ...rest } = input;
    // pointing AI reasoning at Buddy gets its web page back, which reads as a broken model: say what's wrong instead
    if (rest.endpoint && isBuddyItself(rest.endpoint, this.ownPorts)) throw AppError.validation(SELF);
    const current = this.load();
    const next: Stored = { ...current, ...rest };
    // what a check found belongs to the endpoint and model it checked
    if (next.endpoint !== current.endpoint || next.model !== current.model) {
      next.outputMode = null;
      next.checkedAt = null;
    }
    if (next.enabled && (!next.endpoint || !next.model)) {
      // switching on needs somewhere to send; clearing either while on switches off
      if (input.enabled) throw AppError.conflict("Choose an endpoint and a model before switching AI reasoning on.");
      next.enabled = false;
    }
    if (apiKey !== undefined) {
      if (apiKey === null) await removeKeyFile(this.dataDir);
      else await writeKeyFile(this.dataDir, apiKey);
    } else if (origin(next.endpoint) !== origin(current.endpoint)) {
      // a key belongs to the service it was set for: never send it to a different host without being given it again
      await removeKeyFile(this.dataDir);
    }
    this.save(next);
    return this.get();
  }

  /** Runs the capability check on the configured endpoint and remembers which output mode works. */
  async check(lookup?: Parameters<typeof checkCapabilities>[1]["lookup"]): Promise<ModelCheck> {
    const s = this.load();
    if (!s.endpoint || !s.model) throw AppError.conflict("Choose an endpoint and a model first.");
    // saved before Buddy refused its own address: name it without asking Buddy for a model
    const report: ModelCheck = isBuddyItself(s.endpoint, this.ownPorts)
      ? { reachable: true, local: true, models: null, modelAvailable: null, outputMode: null, problems: [SELF] }
      : await checkCapabilities(await this.provider(), { endpoint: s.endpoint, model: s.model, lookup });
    // the settings may have changed while the check ran: only record it for what was checked
    const now = this.load();
    if (now.endpoint === s.endpoint && now.model === s.model) this.save({ ...now, outputMode: report.outputMode, checkedAt: this.clock() });
    return report;
  }

  /** A provider for the configured endpoint and model (whether AI reasoning is on is the caller's question). */
  async provider(): Promise<ModelProvider> {
    const s = this.load();
    if (!s.endpoint || !s.model) throw AppError.conflict("Choose an endpoint and a model first.");
    return new OpenAiCompatibleProvider({ endpoint: s.endpoint, model: s.model, apiKey: await this.apiKey(), timeoutMs: s.timeoutSeconds * 1000 });
  }

  private save(next: Stored): void {
    const value = JSON.stringify(next);
    this.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedAt: this.clock() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: this.clock() } })
      .run();
  }

  /** A damaged or hand-edited value falls back to "off", never to sending somewhere unexpected. */
  private load(): Stored {
    const row = this.db.select().from(appSettings).where(eq(appSettings.key, KEY)).get();
    if (!row) return StoredSchema.parse({});
    try {
      return StoredSchema.parse(JSON.parse(row.value));
    } catch {
      return StoredSchema.parse({});
    }
  }
}
