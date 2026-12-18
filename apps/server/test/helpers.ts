import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { openDatabase, type DatabaseHandle } from "@buddy/database";
import { createApp, type AppDeps } from "../src/app";
import type { Config } from "../src/config";
import type { WatchFn } from "../src/modules/indexing/watcher";
import { FakeClaudeCli } from "./fake-claude";
import { FakeCodexCli } from "./fake-codex";

export const TEST_PORT = 47321;
export const LOCAL_HOST = `127.0.0.1:${TEST_PORT}`;
export const TEST_TOKEN = "a".repeat(64);

export interface TestApp {
  app: FastifyInstance;
  database: DatabaseHandle;
  /** The stand-in for the `claude` command (tests never run the real one unless they build their own app). */
  claude: FakeClaudeCli;
  /** The stand-in for the `codex` command. */
  codex: FakeCodexCli;
  /** Where the app believes Codex keeps its configuration (inside the temp work dir, never the real one). */
  codexDir: string;
  /** Real (canonical) temp directory for fixtures. */
  workDir: string;
  /** inject() with a valid loopback Host header by default. */
  call(opts: string | InjectOptions): Promise<LightMyRequestResponse>;
  close(): Promise<void>;
}

export async function createTestApp(overrides: Partial<Config> = {}, extra: { watchFiles?: WatchFn; modelLocality?: AppDeps["modelLocality"]; logStream?: NodeJS.WritableStream } = {}): Promise<TestApp> {
  const workDir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-test-")));
  const config: Config = {
    host: "127.0.0.1",
    port: TEST_PORT,
    trustedPorts: [5173],
    dataDir: join(workDir, "data"),
    dbFile: ":memory:",
    webDistDir: null,
    ...overrides,
  };
  const database = openDatabase(config.dbFile);
  const claude = new FakeClaudeCli();
  const codex = new FakeCodexCli();
  const codexDir = join(workDir, "codex-home");
  // Folders are "watched" by a no-op unless a test supplies its own: a real watcher would re-index behind a test's back.
  const watchFiles = extra.watchFiles ?? (() => ({ close: () => undefined }));
  const app = await createApp({ config, database, agentToken: TEST_TOKEN, claudeCli: claude, codexCli: codex, codexConfigDir: codexDir, watchFiles, logger: extra.logStream ? { level: "info", stream: extra.logStream } : false, ...(extra.modelLocality ? { modelLocality: extra.modelLocality } : {}) });

  return {
    app,
    database,
    claude,
    codex,
    codexDir,
    workDir,
    call(opts) {
      const o: InjectOptions = typeof opts === "string" ? { url: opts } : opts;
      return app.inject({ ...o, headers: { host: LOCAL_HOST, ...o.headers } });
    },
    async close() {
      await app.close();
      database.close();
      rmSync(workDir, { recursive: true, force: true });
    },
  };
}

/** Writes files (relative path → content) under `dir`, creating folders as needed. */
export function writeFiles(dir: string, spec: Record<string, string | Buffer>): void {
  for (const [rel, content] of Object.entries(spec)) {
    const abs = join(dir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" });
}

/** Creates a git repo with `commits` commits and returns its path. */
export function createGitRepo(parent: string, name: string, commits = 2): string {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test User");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  for (let i = 1; i <= commits; i++) {
    writeFileSync(join(dir, `file${i}.txt`), `content ${i}\n`);
    git(dir, "add", "-A");
    git(dir, "commit", "-m", `commit number ${i}`);
  }
  return dir;
}

/** Polls the index status API until the project's latest run has finished. */
export async function waitForIndexDone(t: TestApp, projectId: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const run = (await t.call(`/api/projects/${projectId}/index`)).json().run;
    if (run && run.status !== "running") return;
    if (Date.now() > deadline) throw new Error("index did not finish in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Polls until the project's code analysis (which starts by itself after each index) has finished. */
export async function waitForAnalysisDone(t: TestApp, projectId: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const analysis = (await t.call(`/api/projects/${projectId}/codebase`)).json().analysis;
    if (analysis && analysis.status !== "running") return;
    if (Date.now() > deadline) throw new Error("code analysis did not finish in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}
