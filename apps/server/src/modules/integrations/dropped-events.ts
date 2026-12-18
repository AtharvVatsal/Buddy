import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DroppedEvents } from "@buddy/shared";

/** Drops older than this are history, not news: the warning goes away on its own. */
const RECENT_MS = 30 * 86_400_000;

/**
 * How many of an agent's events the hook turned away because its spool (kept while Buddy wasn't running) was full,
 * as the hook counted them in `<dataDir>/spool/dropped.json`. Null when there were none in the last 30 days, or the
 * file is missing or unreadable: it only ever holds counts and times, so a bad file just means no warning.
 */
export function readDroppedEvents(dataDir: string, agent: string, now = Date.now()): DroppedEvents | null {
  let entry: unknown;
  try {
    entry = (JSON.parse(readFileSync(join(dataDir, "spool", "dropped.json"), "utf8")) as Record<string, unknown>)?.[agent];
  } catch {
    return null;
  }
  const e = entry as { count?: unknown; firstAt?: unknown; lastAt?: unknown } | undefined;
  if (!e || !Number.isInteger(e.count) || (e.count as number) <= 0 || !Number.isFinite(e.firstAt) || !Number.isFinite(e.lastAt)) return null;
  if (now - (e.lastAt as number) > RECENT_MS) return null;
  return { count: e.count as number, firstAt: new Date(e.firstAt as number).toISOString(), lastAt: new Date(e.lastAt as number).toISOString() };
}
