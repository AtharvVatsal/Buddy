import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { briefingOutput, fetchBriefing, main } from "../buddy-hook.mjs";

const TOKEN = "d".repeat(64);
const BRIEFING = 'Buddy project briefing for "shop". Reference information.\n\nAbout this project (written by the developer):\nA furniture shop.';

interface FakeBuddy {
  port: number;
  urls: string[];
  events: any[];
  close(): Promise<void>;
}

/** A stand-in for Buddy that records what it is asked and answers the briefing route as told. */
async function fakeBuddy(briefing: { status?: number; body?: string; hang?: boolean } = {}): Promise<FakeBuddy> {
  const urls: string[] = [];
  const events: any[] = [];
  const sockets = new Set<import("node:net").Socket>();
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      urls.push(`${req.method} ${req.url} ${req.headers.authorization === `Bearer ${TOKEN}` ? "token" : "no-token"}`);
      res.setHeader("content-type", "application/json");
      if (req.url?.startsWith("/api/agent/briefing")) {
        if (briefing.hang) return;
        res.statusCode = briefing.status ?? 200;
        res.end(briefing.body ?? JSON.stringify({ text: BRIEFING }));
        return;
      }
      events.push(...(JSON.parse(body || "{}").events ?? []));
      res.end(JSON.stringify({ accepted: 1, duplicate: 0, ignored: 0, paused: false }));
    });
  });
  server.on("connection", (s) => sockets.add(s));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as { port: number }).port,
    urls,
    events,
    close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}

let dataDir: string;
const cleanup: (() => Promise<void> | void)[] = [];
beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "buddy-hook-brief-"));
  writeFileSync(path.join(dataDir, "agent-token"), TOKEN);
  cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
});
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const sessionStart = { session_id: "s1", cwd: "/work/shop/src", hook_event_name: "SessionStart", source: "startup", prompt: "SECRET_PROMPT" };

async function run(port: number, payload: unknown, argv: string[] = []) {
  const out: string[] = [];
  await main({
    stdin: Readable.from([JSON.stringify(payload)]),
    env: { BUDDY_DATA_DIR: dataDir, BUDDY_PORT: String(port) } as any,
    argv: [String((payload as any).hook_event_name), ...argv],
    out: (line) => out.push(line),
  });
  return out;
}

describe("the session briefing", () => {
  it("is printed at session start as exactly one JSON object the agent adds to the model's context", async () => {
    const buddy = await fakeBuddy();
    cleanup.push(() => buddy.close());
    const out = await run(buddy.port, sessionStart);
    expect(out).toEqual([briefingOutput(BRIEFING)]);
    expect(JSON.parse(out[0]!)).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: BRIEFING } });
    // asked for the agent's folder, naming the agent and its session, with the token; the event was still recorded
    expect(buddy.urls).toContain(`GET /api/agent/briefing?path=${encodeURIComponent("/work/shop/src")}&agent=claude-code&session=s1 token`);
    expect(buddy.events.map((e) => e.kind)).toEqual(["session_start"]);
    expect(out.join("")).not.toContain("SECRET_PROMPT");
  });

  it("works the same for Codex", async () => {
    const buddy = await fakeBuddy();
    cleanup.push(() => buddy.close());
    expect(await run(buddy.port, sessionStart, ["--agent", "codex"])).toEqual([briefingOutput(BRIEFING)]);
    expect(buddy.events[0].agent).toBe("codex");
    // Codex's hook payload does carry its session id, so its briefing can be tied to the session
    expect(buddy.urls.find((u) => u.includes("briefing"))).toContain("&agent=codex&session=s1 ");
  });

  it("is never asked for, or printed, on any other event", async () => {
    const buddy = await fakeBuddy();
    cleanup.push(() => buddy.close());
    for (const payload of [
      { ...sessionStart, hook_event_name: "UserPromptSubmit" },
      { ...sessionStart, hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/work/shop/a.ts" } },
      { ...sessionStart, hook_event_name: "Stop" },
      { ...sessionStart, hook_event_name: "SessionEnd", reason: "other" },
    ]) {
      expect(await run(buddy.port, payload), payload.hook_event_name).toEqual([]);
    }
    expect(buddy.urls.some((u) => u.includes("briefing"))).toBe(false);
  });

  it.each([
    ["no text", { body: JSON.stringify({ text: null }) }],
    ["blank text", { body: JSON.stringify({ text: "  " }) }],
    ["text that isn't a string", { body: JSON.stringify({ text: 42 }) }],
    ["oversized text", { body: JSON.stringify({ text: "x".repeat(9001) }) }],
    ["not JSON", { body: "<html>" }],
    ["a server error", { status: 500 }],
    ["a refused token", { status: 401 }],
  ])("prints nothing for %s, and the event is still recorded", async (_label, briefing) => {
    const buddy = await fakeBuddy(briefing);
    cleanup.push(() => buddy.close());
    expect(await run(buddy.port, sessionStart)).toEqual([]);
    expect(buddy.events).toHaveLength(1);
  });

  it("prints nothing, quickly, when Buddy is down or the briefing hangs", async () => {
    expect(await run(9, sessionStart)).toEqual([]); // nothing listens on port 9

    const buddy = await fakeBuddy({ hang: true });
    cleanup.push(() => buddy.close());
    const started = Date.now();
    expect(await run(buddy.port, sessionStart)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(3500);
  });

  it("does nothing at all where Buddy has never run (no token)", async () => {
    const buddy = await fakeBuddy();
    cleanup.push(() => buddy.close());
    rmSync(path.join(dataDir, "agent-token"));
    expect(await run(buddy.port, sessionStart)).toEqual([]);
    expect(buddy.urls).toEqual([]);
  });

  it("fetchBriefing returns the text only for a well-formed answer", async () => {
    const buddy = await fakeBuddy();
    cleanup.push(() => buddy.close());
    expect(await fetchBriefing({ baseUrl: `http://127.0.0.1:${buddy.port}`, token: TOKEN }, "/work/shop")).toBe(BRIEFING);
    expect(await fetchBriefing({ baseUrl: "http://127.0.0.1:9", token: TOKEN }, "/work/shop")).toBeNull();
  });
});
