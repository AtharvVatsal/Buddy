import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { AGENT_ID_HEADER } from "@buddy/shared";
import { afterEach, describe, expect, it } from "vitest";
import { BuddyClient } from "./client";

let server: Server | null = null;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** A stand-in for Buddy that records the agent id header of each request. */
async function listen(): Promise<{ baseUrl: string; seen: (string | undefined)[] }> {
  const seen: (string | undefined)[] = [];
  server = createServer((req, res) => {
    seen.push(req.headers[AGENT_ID_HEADER.toLowerCase()] as string | undefined);
    res.setHeader("content-type", "application/json");
    res.statusCode = 404;
    res.end(JSON.stringify({ error: { code: "not_found", message: "no" } }));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

const client = (baseUrl: string, agentId?: string) => new BuddyClient({ baseUrl, getToken: () => "a".repeat(64), sessionId: "s1", ...(agentId ? { agentId } : {}) });

describe("who suggested notes are attributed to", () => {
  it("uses the MCP client's own name when nothing was configured", async () => {
    const { baseUrl, seen } = await listen();
    const c = client(baseUrl);
    c.setAgentId("Claude-Code");
    await c.resolve("C:/x");
    expect(seen).toEqual(["claude-code"]);
  });

  it("keeps an explicitly configured agent even after the client introduces itself (Codex announces 'codex-mcp-client')", async () => {
    const { baseUrl, seen } = await listen();
    const c = client(baseUrl, "codex");
    c.setAgentId("codex-mcp-client");
    await c.resolve("C:/x");
    expect(seen).toEqual(["codex"]);
  });

  it("falls back to a neutral id before the client has introduced itself", async () => {
    const { baseUrl, seen } = await listen();
    await client(baseUrl).resolve("C:/x");
    expect(seen).toEqual(["agent"]);
  });
});
