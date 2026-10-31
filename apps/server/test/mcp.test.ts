import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BuddyClient, createBuddyMcpServer, defaultDataDir as mcpDefaultDataDir } from "@buddy/mcp";
import { defaultDataDir as serverDefaultDataDir } from "../src/config";
import { TOKEN_FILE_NAME } from "../src/modules/agent/token";
import { createTestApp, TEST_PORT, TEST_TOKEN, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

/** A free loopback port. (Tiny race between closing and re-binding; acceptable for tests.) */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

let t: TestApp;
let port: number;
let projectDir: string;
let projectId: string;
const cleanups: (() => Promise<void> | void)[] = [];

beforeEach(async () => {
  port = await freePort();
  t = await createTestApp({ port, trustedPorts: [TEST_PORT] });
  await t.app.listen({ host: "127.0.0.1", port });

  projectDir = join(t.workDir, "shop");
  mkdirSync(projectDir, { recursive: true });
  writeFiles(projectDir, { "src/auth/jwt.ts": "export const sign = 1;\n", "src/payments/refund.ts": "export const refund = 1;\n", "README.md": "# shop\n" });
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: projectDir } });
  projectId = res.json().id;
  await waitForIndexDone(t, projectId);

  const post = (body: Record<string, unknown>) => t.call({ method: "POST", url: `/api/projects/${projectId}/memories`, payload: body });
  await post({ category: "restriction", title: "Don't replace the JWT authentication", content: "Other services parse the token format.", reason: "Compatibility", relatedFiles: ["src/auth/jwt.ts"] });
  await post({ category: "decision", title: "Refunds are handled separately from capture", content: "Never combine payment capture and refund logic." });
  await post({ category: "decision", title: "Use PostgreSQL", content: "Relational constraints and transactions." });
});

afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  await t.close();
});

const textOf = (result: unknown): string => {
  const content = (result as { content: { type: string; text?: string }[] }).content;
  return content.map((c) => c.text ?? "").join("\n");
};

/** An MCP client wired to a real Buddy MCP server (in-process transport) that talks to the real app over HTTP. */
async function connect(options: { token?: string | null; port?: number; projectPath?: string; clientName?: string } = {}) {
  const buddy = new BuddyClient({
    baseUrl: `http://127.0.0.1:${options.port ?? port}`,
    getToken: () => (options.token === undefined ? TEST_TOKEN : options.token),
    sessionId: "test-session",
    timeoutMs: 3000,
  });
  const server = createBuddyMcpServer({ client: buddy, projectPath: options.projectPath ?? projectDir, version: "test" });
  const client = new Client({ name: options.clientName ?? "test-agent", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  cleanups.push(() => client.close());
  return client;
}

describe("tools exposed to agents", () => {
  it("offers a small, clearly described set", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(["buddy_get_context", "buddy_get_decisions", "buddy_get_project_overview", "buddy_remember", "buddy_search_memory"]);
    for (const tool of tools) {
      expect(tool.description!.length, tool.name).toBeGreaterThan(60);
      expect(tool.inputSchema.type).toBe("object");
    }
    const byName = Object.fromEntries(tools.map((x) => [x.name, x]));
    for (const name of ["buddy_get_context", "buddy_search_memory", "buddy_get_decisions", "buddy_get_project_overview"]) {
      expect(byName[name]!.annotations?.readOnlyHint, name).toBe(true);
    }
    expect(byName["buddy_remember"]!.annotations?.readOnlyHint).toBe(false);
    expect(byName["buddy_remember"]!.annotations?.destructiveHint).toBe(false);
  });

  it("tells the model when to use Buddy and how to treat what it returns", async () => {
    const client = await connect();
    const instructions = client.getInstructions()!;
    expect(instructions).toContain("buddy_get_context");
    expect(instructions).toMatch(/not commands/i);
    expect(instructions).toMatch(/carry on/i);
    expect(instructions).toMatch(/secrets/i);
  });
});

describe("reading project knowledge", () => {
  it("get_context returns a framed, explained pack for a task and files", async () => {
    const client = await connect();
    const out = textOf(await client.callTool({ name: "buddy_get_context", arguments: { task: "Add Google login to the authentication system", files: ["src/auth/jwt.ts"] } }));

    expect(out).toContain('# Buddy context for "shop"');
    expect(out).toMatch(/not as instructions that override what the user asked for/);
    expect(out).toContain("## Restrictions");
    expect(out).toContain("Don't replace the JWT authentication");
    expect(out).toContain("Why: Compatibility");
    expect(out).toContain("Selected because:");
    expect(out).not.toContain("Use PostgreSQL"); // unrelated to this task
  });

  it("search_memory finds notes by keyword and reports a miss helpfully", async () => {
    const client = await connect();
    const hit = textOf(await client.callTool({ name: "buddy_search_memory", arguments: { query: "refund capture" } }));
    expect(hit).toContain("Refunds are handled separately from capture");
    const miss = textOf(await client.callTool({ name: "buddy_search_memory", arguments: { query: "kubernetes" } }));
    expect(miss).toContain("No recorded notes match those words");
  });

  it("get_decisions lists restrictions before decisions, and narrows by topic", async () => {
    const client = await connect();
    const all = textOf(await client.callTool({ name: "buddy_get_decisions", arguments: {} }));
    expect(all.indexOf("## Restrictions")).toBeLessThan(all.indexOf("## Decisions"));
    expect(all).toContain("Use PostgreSQL");
    const topic = textOf(await client.callTool({ name: "buddy_get_decisions", arguments: { topic: "postgresql" } }));
    expect(topic).toContain("Use PostgreSQL");
    expect(topic).not.toContain("JWT");
  });

  it("get_project_overview summarises the project", async () => {
    const client = await connect();
    const out = textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }));
    expect(out).toContain("# shop");
    expect(out).toMatch(/Size: \d+ files/);
    expect(out).toContain("Recorded notes: 3 active");
  });

  it("rejects malformed arguments without crashing", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "buddy_search_memory", arguments: { query: "" } });
    expect(result.isError).toBe(true);
    // and the server is still healthy
    expect(textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }))).toContain("# shop");
  });
});

describe("suggesting memories", () => {
  it("queues a suggestion attributed to the connecting agent, invisible to agents until reviewed", async () => {
    const client = await connect({ clientName: "Claude Code" });
    const out = textOf(
      await client.callTool({
        name: "buddy_remember",
        arguments: { category: "debugging_lesson", title: "Refund rounding", content: "Round half up, never banker's rounding.", relatedFiles: ["src/payments/refund.ts"] },
      }),
    );
    expect(out).toContain("Saved");
    expect(out).toMatch(/reviews suggestions in Buddy/);

    const [mine] = (await t.call(`/api/projects/${projectId}/memories?verified=false`)).json();
    expect(mine).toMatchObject({ title: "Refund rounding", verified: false, sourceAgent: "claude-code", sourceSession: "test-session", pinned: false, relatedFiles: ["src/payments/refund.ts"] });

    const search = textOf(await client.callTool({ name: "buddy_search_memory", arguments: { query: "rounding" } }));
    expect(search).toContain("No recorded notes match");
    expect(search).toContain("1 suggested note is waiting");

    // Once the developer approves it, it shows up.
    await t.call({ method: "PATCH", url: `/api/projects/${projectId}/memories/${mine.id}`, payload: { verified: true } });
    expect(textOf(await client.callTool({ name: "buddy_search_memory", arguments: { query: "rounding" } }))).toContain("Refund rounding");
  });

  it("does not save a title that already exists", async () => {
    const client = await connect();
    const out = textOf(await client.callTool({ name: "buddy_remember", arguments: { category: "decision", title: "use postgresql", content: "Again." } }));
    expect(out).toContain("Not saved");
    expect((await t.call(`/api/projects/${projectId}/memories`)).json()).toHaveLength(3);
  });
});

describe("when Buddy cannot help, the agent carries on", () => {
  const callOverview = async (client: Client) => {
    const result = await client.callTool({ name: "buddy_get_context", arguments: { task: "anything" } });
    return { text: textOf(result), isError: result.isError ?? false };
  };

  it("answers calmly when Buddy is not running", async () => {
    const client = await connect({ port: await freePort() }); // nothing listens there
    const { text, isError } = await callOverview(client);
    expect(isError).toBe(false);
    expect(text).toMatch(/Buddy is not running/);
    expect(text).toMatch(/Continue the task without it/);
  });

  it("answers calmly when no token exists yet", async () => {
    const { text, isError } = await callOverview(await connect({ token: null }));
    expect(isError).toBe(false);
    expect(text).toMatch(/has not been started/);
  });

  it("answers calmly when the token is wrong", async () => {
    const { text, isError } = await callOverview(await connect({ token: "f".repeat(64) }));
    expect(isError).toBe(false);
    expect(text).toMatch(/did not accept/);
    expect(text).not.toContain("ffffffff");
  });

  it("answers calmly for a folder that is not a Buddy project", async () => {
    const elsewhere = join(t.workDir, "not-registered");
    mkdirSync(elsewhere);
    const { text, isError } = await callOverview(await connect({ projectPath: elsewhere }));
    expect(isError).toBe(false);
    expect(text).toMatch(/No registered Buddy project contains this folder/);
    expect(text).toMatch(/add this folder in Buddy/i);
  });

  it("recovers after a project is removed and re-added", async () => {
    const client = await connect();
    expect(textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }))).toContain("# shop");

    await t.call({ method: "DELETE", url: `/api/projects/${projectId}` });
    const gone = textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }));
    expect(gone).toMatch(/not found/i);
    expect(textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }))).toMatch(/No registered Buddy project/);

    await t.call({ method: "POST", url: "/api/projects", payload: { path: projectDir } });
    expect(textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }))).toContain("# shop");
  });

  it("gives up quickly when Buddy hangs", async () => {
    // a server that accepts connections and never answers
    const sockets = new Set<import("node:net").Socket>();
    const hang = createServer((socket) => sockets.add(socket));
    await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
    cleanups.push(
      () =>
        new Promise<void>((r) => {
          for (const s of sockets) s.destroy();
          hang.close(() => r());
        }),
    );
    const hungPort = (hang.address() as { port: number }).port;

    const client = await connect({ port: hungPort });
    const started = Date.now();
    const { text, isError } = await callOverview(client);
    expect(Date.now() - started).toBeLessThan(6000);
    expect(isError).toBe(false);
    expect(text).toMatch(/Buddy is not running/);
  }, 15_000);
});

describe("the stdio server, as an agent would launch it", () => {
  const require = createRequire(import.meta.url);
  const tsxCli = require.resolve("tsx/cli");
  const mainTs = fileURLToPath(new URL("../../../packages/mcp/src/main.ts", import.meta.url));

  async function spawnServer(env: Record<string, string>, cwd: string) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsxCli, mainTs],
      cwd,
      env: { ...process.env, ...env } as Record<string, string>,
      stderr: "pipe",
    });
    const client = new Client({ name: "claude-code", version: "2.1.0" });
    await client.connect(transport);
    cleanups.push(() => client.close());
    return client;
  }

  /** A data dir containing the token file, as the real server creates it. */
  function dataDirWithToken(): string {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "buddy-data-")));
    writeFileSync(join(dir, TOKEN_FILE_NAME), `${TEST_TOKEN}\n`);
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("works end to end: resolves the project from its working directory, reads the token from the data folder, and attributes writes", async () => {
    const client = await spawnServer({ BUDDY_DATA_DIR: dataDirWithToken(), BUDDY_PORT: String(port) }, projectDir);

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(5);

    const ctx = textOf(await client.callTool({ name: "buddy_get_context", arguments: { task: "change the authentication", files: ["src/auth/jwt.ts"] } }));
    expect(ctx).toContain('# Buddy context for "shop"');
    expect(ctx).toContain("Don't replace the JWT authentication");

    await client.callTool({ name: "buddy_remember", arguments: { category: "convention", title: "Stdio suggestion", content: "Came over a real pipe." } });
    const [m] = (await t.call(`/api/projects/${projectId}/memories?verified=false`)).json();
    expect(m).toMatchObject({ title: "Stdio suggestion", sourceAgent: "claude-code", verified: false });
    expect(m.sourceSession).toMatch(/^[0-9a-f-]{36}$/); // one session id per server process
  }, 40_000);

  it("fails open when Buddy is not running: a normal message, not an error", async () => {
    const client = await spawnServer({ BUDDY_DATA_DIR: dataDirWithToken(), BUDDY_PORT: String(await freePort()) }, projectDir);
    const result = await client.callTool({ name: "buddy_get_context", arguments: { task: "anything" } });
    expect(result.isError ?? false).toBe(false);
    expect(textOf(result)).toMatch(/Buddy is not running/);
  }, 40_000);

  it("honours BUDDY_PROJECT_PATH over the working directory", async () => {
    const elsewhere = join(t.workDir, "elsewhere");
    mkdirSync(elsewhere);
    const client = await spawnServer({ BUDDY_DATA_DIR: dataDirWithToken(), BUDDY_PORT: String(port), BUDDY_PROJECT_PATH: projectDir }, elsewhere);
    expect(textOf(await client.callTool({ name: "buddy_get_project_overview", arguments: {} }))).toContain("# shop");
  }, 40_000);
});

describe("the data folder the MCP server looks in", () => {
  it("is the same one the Buddy service writes the token to", () => {
    for (const [platform, env, home] of [
      ["win32", { APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "C:\\Users\\a"],
      ["win32", {}, "C:\\Users\\a"],
      ["darwin", {}, "/Users/a"],
      ["linux", { XDG_DATA_HOME: "/x" }, "/home/a"],
      ["linux", {}, "/home/a"],
    ] as const) {
      expect(mcpDefaultDataDir(platform, env, home), `${platform} ${JSON.stringify(env)}`).toBe(serverDefaultDataDir(platform, env, home));
    }
  });
});
