import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base } from "@playwright/test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(ROOT, "packages", "cli", "bin", "buddy.mjs");

export function tempDir(name: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), `buddy-e2e-${name}-`)));
}

export function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
    s.on("error", fail);
  });
}

export interface Running {
  baseUrl: string;
  port: number;
  dataDir: string;
  /** The agent token Buddy created in its data folder (what an agent or hook would use). */
  token(): string;
  /** Calls Buddy's API the way a browser on this machine would. */
  api<T = any>(path: string, init?: { method?: string; body?: unknown; agent?: boolean }): Promise<{ status: number; body: T }>;
  stop(): Promise<void>;
}

/**
 * Starts the real thing: `buddy start --no-open`, which runs the server from this checkout serving the built web app.
 * Agent configuration folders are pointed at empty temp folders so no test can touch the developer's real ones.
 */
export async function startBuddy(opts: { dataDir?: string; port?: number } = {}): Promise<Running> {
  const dataDir = opts.dataDir ?? join(tempDir("data"), "buddy");
  const port = opts.port ?? (await freePort());
  const configs = tempDir("agent-config");
  const child: ChildProcess = spawn(process.execPath, [CLI, "start", "--no-open", "--port", String(port), "--data-dir", dataDir], {
    cwd: ROOT,
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(configs, "claude"), CODEX_HOME: join(configs, "codex") },
    stdio: "ignore",
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  const running: Running = {
    baseUrl,
    port,
    dataDir,
    token: () => readFileSync(join(dataDir, "agent-token"), "utf8").trim(),
    async api(path, init = {}) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...(init.agent ? { authorization: `Bearer ${running.token()}` } : {}) },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : (undefined as never) };
    },
    async stop() {
      if (child.exitCode !== null || child.pid === undefined) return;
      const exited = new Promise<void>((done) => child.once("exit", () => done()));
      try {
        // the command starts the server as a child of a child: take the whole tree down
        if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        else child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    },
  };

  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(`buddy start exited early (code ${child.exitCode})`);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return running;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await running.stop();
  throw new Error("Buddy did not start within 30 seconds");
}

/** A small git project with TypeScript and Python in it, committed, ready to be added. */
export function makeProject(name = "shop"): string {
  const dir = join(tempDir("project"), name);
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  write("package.json", JSON.stringify({ name, private: true }));
  write("src/auth/login.ts", 'import { sign } from "./token";\nexport function login(user: string) {\n  return sign(user);\n}\n');
  write("src/auth/token.ts", "export function sign(user: string) {\n  return `token:${user}`;\n}\n");
  write("src/api.ts", 'import { login } from "./auth/login";\nimport { format } from "./util/format";\nexport const handler = (u: string) => format(login(u));\n');
  write("src/util/format.ts", "export const format = (s: string) => s.trim();\n");
  write("src/api.test.ts", 'import { handler } from "./api";\ntest("handler", () => handler("a"));\n');
  write("tools/report.py", "import os\nfrom . import helpers\n\nclass Report:\n    def render(self):\n        return os.getcwd()\n");
  write("tools/helpers.py", "def clean(x):\n    return x\n");
  write("README.md", `# ${name}\n`);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-b", "main");
  git("config", "user.email", "e2e@example.com");
  git("config", "user.name", "E2E");
  git("config", "commit.gpgsign", "false");
  git("add", "-A");
  git("commit", "-m", "initial");
  return dir;
}

export function edit(dir: string, rel: string, text: string): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

/** Console errors and uncaught exceptions fail a test, except the browser's own note about a 4xx/5xx the test provoked on purpose. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`console.error: ${m.text()}`);
      });
      await use(errors);
      if (errors.length) throw new Error(`The page logged errors:\n${errors.join("\n")}`);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";

/** Registers hooks that start one Buddy for the spec file and stop it afterwards. */
export function useBuddy(): { current: Running } {
  const holder = {} as { current: Running };
  test.beforeAll(async () => {
    holder.current = await startBuddy();
  });
  test.afterAll(async () => {
    await holder.current?.stop();
  });
  return holder;
}

/** Adds a project through the API (for tests that are about something else) and waits for the index and analysis. */
export async function addProject(b: Running, path: string): Promise<{ id: string; name: string }> {
  const created = await b.api("/api/projects", { method: "POST", body: { path } });
  if (created.status !== 201) throw new Error(`could not add the project: ${JSON.stringify(created.body)}`);
  const id = created.body.id as string;
  for (let i = 0; i < 150; i++) {
    const run = (await b.api(`/api/projects/${id}/index`)).body.run;
    const analysis = (await b.api(`/api/projects/${id}/codebase`)).body.analysis;
    if (run && run.status !== "running" && analysis && analysis.status !== "running") return created.body;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the project was not indexed and analysed in time");
}
