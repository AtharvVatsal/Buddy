import { ApiClientError } from "./api";

/** A failed write that may still have changed something: anything but a refusal, which comes before the first change. */
export const outcomeUnknown = (err: Error) => !(err instanceof ApiClientError && err.status !== undefined && err.status >= 400 && err.status < 500);

/** A change whose answer never came, while what is saved couldn't be read, or couldn't settle it. */
export class OutcomeUnknownError extends Error {
  constructor(what = "that was saved") {
    super(`Buddy didn't answer, so it isn't known whether ${what}.`);
    this.name = "OutcomeUnknownError";
  }
}

/** Does `saved` hold everything `attempt` asked for? Lists are sets here: the server drops repeats. */
function holds(saved: unknown, attempt: unknown): boolean {
  if (Array.isArray(attempt)) {
    const want = new Set(attempt);
    return Array.isArray(saved) && new Set(saved).size === want.size && saved.every((x) => want.has(x));
  }
  if (attempt !== null && typeof attempt === "object") {
    return saved !== null && typeof saved === "object" && Object.entries(attempt).every(([k, v]) => v === undefined || holds((saved as Record<string, unknown>)[k], v));
  }
  return saved === attempt;
}

/**
 * Sends a change of settings and, when the answer is lost, reads what is saved to find out what came of it. So a
 * control only ever shows a value the server gave: a change that was made isn't reported as failed, and one that
 * can't be settled is said to be unknown.
 */
export async function saveAndConfirm<T>(attempt: object, send: () => Promise<T>, read: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    if (!(err instanceof Error) || !outcomeUnknown(err)) throw err;
    let saved: T;
    try {
      saved = await read();
    } catch {
      throw new OutcomeUnknownError();
    }
    const { apiKey, ...visible } = attempt as { apiKey?: unknown };
    if (!holds(saved, visible)) throw err;
    if (apiKey !== undefined) throw new OutcomeUnknownError(); // the key is never sent back, so nothing shows whether it was taken
    return saved;
  }
}

/** Why a change isn't saved, in words: the server's own when it refused it. */
export function saveErrorText(err: Error): string {
  if (err instanceof OutcomeUnknownError) return err.message;
  return outcomeUnknown(err) ? "That didn't save. Try again." : err.message;
}
