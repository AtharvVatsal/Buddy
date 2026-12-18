import { AppError } from "../../lib/errors";
import { ProviderError, type ChatMessage, type JsonSchemaSpec, type ModelProvider, type OutputMode } from "../intelligence/openai-compatible";

/** How many times the model is asked before giving up. */
export const MAX_ATTEMPTS = 3;

export interface AskInput<T> {
  provider: Pick<ModelProvider, "chatJson">;
  mode: OutputMode;
  system: string;
  user: string;
  schema: JsonSchemaSpec;
  maxTokens: number;
  signal: AbortSignal;
  /** The answer if usable, or what's wrong with it (told to the model on the next attempt). */
  read: (value: unknown) => { value: T } | { problems: string[] };
  /** What to tell the model after its answer was cut off at the length limit for the `shrink`-th time. */
  cutOffNote: (shrink: number) => string;
  /** What is being asked for, in the final error: "diagram", "answer". */
  noun: string;
  now: () => number;
  log?: (entry: Record<string, unknown>) => void;
  /** Logged with every attempt; never the text sent or received. */
  logBase: Record<string, unknown>;
}

/**
 * Asks the model for JSON, retrying an unreadable, cut-off or unusable answer with a note on what went wrong. An
 * endpoint that is down or too slow fails at once. Null when cancelled.
 */
export async function askJson<T>(input: AskInput<T>): Promise<{ value: T; attempts: number } | null> {
  const { provider, signal } = input;
  let note: string | null = null;
  let attempts = 0;
  let shrink = 0;
  let lastProblem = "";
  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    if (signal.aborted) return null;
    const messages: ChatMessage[] = [
      { role: "system", content: input.system },
      { role: "user", content: note ? `${input.user}\n\n${note}` : input.user },
    ];
    const logBase = { ...input.logBase, attempt: attempts, promptChars: messages.reduce((n, m) => n + m.content.length, 0) };
    const t0 = input.now();
    let value: unknown;
    try {
      const reply = await provider.chatJson(messages, input.schema, input.mode, { maxTokens: input.maxTokens, signal });
      value = reply.value;
      input.log?.({ ...logBase, ms: reply.ms, outcome: "ok", promptTokens: reply.usage?.promptTokens, completionTokens: reply.usage?.completionTokens });
    } catch (err) {
      if (signal.aborted) return null;
      input.log?.({ ...logBase, ms: input.now() - t0, outcome: err instanceof ProviderError ? err.kind : "error" });
      // an unreadable reply is worth another try; an endpoint that's down or slow isn't
      if (err instanceof ProviderError && err.kind === "malformed") {
        lastProblem = err.message;
        if (err.cutOff) note = input.cutOffNote(++shrink);
        else note = "Your previous answer couldn't be read as JSON. Answer with the JSON object only.";
        continue;
      }
      if (err instanceof ProviderError) throw AppError.model(err.message, err.kind === "timeout");
      throw err;
    }
    const read = input.read(value);
    if ("problems" in read) {
      lastProblem = read.problems.join(" ");
      note = `Your previous answer couldn't be used: ${read.problems.join(" ")} Answer again with the whole JSON object.`;
      continue;
    }
    return { value: read.value, attempts };
  }
  throw AppError.model(`The model didn't give a usable ${input.noun} in ${MAX_ATTEMPTS} attempts. The last problem: ${lastProblem}`);
}
