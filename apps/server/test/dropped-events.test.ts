import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDroppedEvents } from "../src/modules/integrations/dropped-events";

// The hook counts events a full spool turned away (spool/dropped.json); Buddy reports recent drops per agent.
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-18T12:00:00.000Z");
let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "buddy-dropped-"));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));
const write = (text: string) => {
  mkdirSync(join(dataDir, "spool"), { recursive: true });
  writeFileSync(join(dataDir, "spool", "dropped.json"), text);
};

describe("events the hook couldn't keep", () => {
  it("reports an agent's dropped events with when they happened", () => {
    write(JSON.stringify({ "claude-code": { count: 12, firstAt: NOW - 2 * DAY, lastAt: NOW - DAY }, codex: { count: 1, firstAt: NOW, lastAt: NOW } }));
    expect(readDroppedEvents(dataDir, "claude-code", NOW)).toEqual({ count: 12, firstAt: new Date(NOW - 2 * DAY).toISOString(), lastAt: new Date(NOW - DAY).toISOString() });
    expect(readDroppedEvents(dataDir, "codex", NOW)?.count).toBe(1);
  });

  it("says nothing when there is no file, it can't be read, or the drops are over 30 days old", () => {
    expect(readDroppedEvents(dataDir, "claude-code", NOW)).toBeNull();
    write("{not json");
    expect(readDroppedEvents(dataDir, "claude-code", NOW)).toBeNull();
    write(JSON.stringify({ "claude-code": { count: 3, firstAt: NOW - 40 * DAY, lastAt: NOW - 31 * DAY } }));
    expect(readDroppedEvents(dataDir, "claude-code", NOW)).toBeNull();
    write(JSON.stringify({ "claude-code": { count: "many", firstAt: 1, lastAt: 2 } }));
    expect(readDroppedEvents(dataDir, "claude-code", NOW)).toBeNull();
  });
});
