import { eq } from "drizzle-orm";
import { z } from "zod";
import { appSettings, type BuddyDb } from "@buddy/database";
import type { ModelSettings, UpdateModelSettings } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { keyFileExists, readKeyFile, removeKeyFile, writeKeyFile } from "./model-key";

const KEY = "model_provider";
const DEFAULT_TIMEOUT_SECONDS = 120; // a small local model on a CPU can take a while

const StoredSchema = z.object({
  enabled: z.boolean().default(false),
  endpoint: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  timeoutSeconds: z.number().int().default(DEFAULT_TIMEOUT_SECONDS),
});
type Stored = z.infer<typeof StoredSchema>;

/** Where AI reasoning sends requests, and whether it may. Stored in `app_settings`; the key in its own file. */
export class ModelSettingsService {
  constructor(
    private readonly db: BuddyDb,
    private readonly dataDir: string,
    private readonly clock: () => number = Date.now,
  ) {}

  async get(): Promise<ModelSettings> {
    return { ...this.load(), keySet: await keyFileExists(this.dataDir) };
  }

  /** The key for a request; null when none is set. */
  apiKey(): Promise<string | null> {
    return readKeyFile(this.dataDir);
  }

  async update(input: UpdateModelSettings): Promise<ModelSettings> {
    const { apiKey, ...rest } = input;
    const next: Stored = { ...this.load(), ...rest };
    if (next.enabled && (!next.endpoint || !next.model)) {
      // switching on needs somewhere to send; clearing either while on switches off
      if (input.enabled) throw AppError.conflict("Choose an endpoint and a model before switching AI reasoning on.");
      next.enabled = false;
    }
    if (apiKey !== undefined) {
      if (apiKey === null) await removeKeyFile(this.dataDir);
      else await writeKeyFile(this.dataDir, apiKey);
    }
    const value = JSON.stringify(next);
    this.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedAt: this.clock() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: this.clock() } })
      .run();
    return this.get();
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
