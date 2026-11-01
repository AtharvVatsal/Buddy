import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BuddyClient, DEFAULT_PORT, defaultDataDir, tokenFromFile } from "./client";
import { createBuddyMcpServer } from "./server";
import pkg from "../package.json" with { type: "json" };

/**
 * Entry point for `buddy-mcp`, started by the coding agent over stdio.
 *
 * stdout is the protocol channel: nothing else may ever be written to it. Diagnostics go to stderr.
 * Configuration (all optional):
 *   BUDDY_DATA_DIR      where Buddy keeps its token (default: the per-user Buddy data folder)
 *   BUDDY_PORT          the Buddy service port (default 47321)
 *   BUDDY_PROJECT_PATH  the folder to treat as the project (default: the current working directory)
 *   BUDDY_AGENT         id used to attribute suggested notes (default: the MCP client's name)
 */
const dataDir = resolve(process.env.BUDDY_DATA_DIR ?? defaultDataDir());
const port = Number(process.env.BUDDY_PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[buddy-mcp] BUDDY_PORT is not a valid port: ${process.env.BUDDY_PORT}`);
  process.exit(1);
}

const client = new BuddyClient({
  baseUrl: `http://127.0.0.1:${port}`,
  getToken: () => tokenFromFile(dataDir),
  ...(process.env.BUDDY_AGENT ? { agentId: process.env.BUDDY_AGENT } : {}),
  // Claude Code tells the processes it starts which session they belong to; sharing that id lets Buddy tie suggested
  // notes to the session that produced them. Otherwise one random id per server process.
  sessionId: /^[\w.:-]{1,80}$/.test(process.env.CLAUDE_CODE_SESSION_ID ?? "") ? process.env.CLAUDE_CODE_SESSION_ID! : randomUUID(),
});

const server = createBuddyMcpServer({ client, projectPath: resolve(process.env.BUDDY_PROJECT_PATH ?? process.cwd()), version: pkg.version });

process.on("uncaughtException", (err) => console.error("[buddy-mcp] uncaught:", err.message));
process.on("unhandledRejection", (err) => console.error("[buddy-mcp] unhandled:", err instanceof Error ? err.message : err));

await server.connect(new StdioServerTransport());
