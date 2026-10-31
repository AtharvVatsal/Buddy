import { execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBackup, inspectDatabaseFile, listBackups, openDatabase, restoreDatabaseFile } from "@buddy/database";
import { formatBytes, readHealth, type Context, type Resolved } from "./context";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SERVER_MAIN = join(REPO_ROOT, "apps", "server", "src", "main.ts");
const WEB_INDEX = join(REPO_ROOT, "apps", "web", "dist", "index.html");
const HOOK_SOURCE = join(REPO_ROOT, "packages", "hook", "buddy-hook.mjs");
const MCP_SOURCE = join(REPO_ROOT, "packages", "mcp", "dist", "buddy-mcp.mjs");

// ---- start ------------------------------------------------------------------------------------------------------

export interface StartDeps {
  /** Starts the server and resolves with its exit code. Replaced in tests. */
  runServer(env: NodeJS.ProcessEnv): Promise<number>;
  openBrowser(url: string): void;
  /** Resolves once the server answers (or false if it didn't in time). */
  waitUntilUp(r: Resolved): Promise<boolean>;
}

export function defaultStartDeps(ctx: Context): StartDeps {
  return {
    runServer: (env) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [createRequireResolve("tsx/cli"), SERVER_MAIN], { env, stdio: "inherit" });
        const forward = (sig: NodeJS.Signals) => () => child.kill(sig);
        process.on("SIGINT", forward("SIGINT"));
        process.on("SIGTERM", forward("SIGTERM"));
        child.on("exit", (code) => resolve(code ?? 0));
        child.on("error", () => resolve(1));
      }),
    openBrowser: (url) => {
      const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
      try {
        spawn(cmd!, args as string[], { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => undefined).unref();
      } catch {
        /* opening a browser is a convenience */
      }
    },
    waitUntilUp: async (r) => {
      for (let i = 0; i < 100; i++) {
        if (await readHealth(ctx, r.baseUrl, 800)) return true;
        await new Promise((res) => setTimeout(res, 150));
      }
      return false;
    },
  };
}

function createRequireResolve(id: string): string {
  // resolved lazily so importing this module for tests never needs tsx
  return fileURLToPath(import.meta.resolve(id));
}

/** `buddy start`: runs Buddy in this terminal and opens it in the browser. If Buddy is already running, just opens it. */
export async function start(ctx: Context, r: Resolved, noOpen: boolean, deps: StartDeps = defaultStartDeps(ctx)): Promise<number> {
  const running = await readHealth(ctx, r.baseUrl);
  if (running) {
    ctx.out(`Buddy ${running.version} is already running at ${r.baseUrl}.`);
    if (!noOpen) deps.openBrowser(r.baseUrl);
    return 0;
  }
  if (!existsSync(WEB_INDEX)) ctx.out("The web app has not been built, so only the API will be served. Run `pnpm build` once, or use `pnpm dev`.");
  ctx.out(`Starting Buddy at ${r.baseUrl} (data in ${r.dataDir}). Press Ctrl+C to stop.`);

  const env = { ...ctx.env, BUDDY_PORT: String(r.port), BUDDY_DATA_DIR: r.dataDir };
  const exited = deps.runServer(env);
  if (!noOpen) {
    void deps.waitUntilUp(r).then((up) => {
      if (up) deps.openBrowser(r.baseUrl);
    });
  }
  const code = await exited;
  if (code !== 0) ctx.err(`Buddy stopped with an error (exit code ${code}). If port ${r.port} is in use, try --port.`);
  return code;
}

// ---- backup / restore ---------------------------------------------------------------------------------------------

/** `buddy backup`: asks the running Buddy to make one, or makes one itself if Buddy is stopped. */
export async function backup(ctx: Context, r: Resolved): Promise<number> {
  if (await readHealth(ctx, r.baseUrl)) {
    try {
      const res = await ctx.fetch(`${r.baseUrl}/api/storage/backups`, { method: "POST", signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const b = (await res.json()) as { path: string; sizeBytes: number };
      ctx.out(`Backup saved: ${b.path} (${formatBytes(b.sizeBytes)})`);
      return 0;
    } catch (err) {
      ctx.err(`Buddy is running but couldn't make the backup (${err instanceof Error ? err.message : "unknown error"}).`);
      return 1;
    }
  }
  if (!existsSync(r.dbFile)) {
    ctx.err(`There is no Buddy database at ${r.dbFile}. Nothing to back up. (Use --data-dir if Buddy keeps its data elsewhere.)`);
    return 1;
  }
  // Opening the database also lets SQLite finish anything an unclean shutdown left in its log, which a plain file copy would miss.
  const db = openDatabase(r.dbFile);
  try {
    const b = await createBackup(db, r.dataDir, ctx.now());
    ctx.out(`Backup saved: ${b.path} (${formatBytes(b.sizeBytes)})`);
    return 0;
  } catch (err) {
    ctx.err(`The backup could not be made: ${err instanceof Error ? err.message : "unknown error"}`);
    return 1;
  } finally {
    db.close();
  }
}

/** `buddy restore <file>`: replaces Buddy's database with a backup. Buddy must be stopped. The old database is kept. */
export async function restore(ctx: Context, r: Resolved, file: string | undefined, yes: boolean): Promise<number> {
  if (!file) {
    ctx.err("Say which backup to restore: buddy restore <file>");
    const recent = listBackups(r.dataDir).slice(0, 5);
    if (recent.length) {
      ctx.err("Recent backups:");
      for (const b of recent) ctx.err(`  ${b.path}  (${formatBytes(b.sizeBytes)}, ${b.createdAt.toLocaleString()})`);
    }
    return 2;
  }
  if (await readHealth(ctx, r.baseUrl)) {
    ctx.err(`Buddy is running at ${r.baseUrl}. Stop it first (Ctrl+C in its terminal), then run this again.`);
    return 1;
  }
  const check = inspectDatabaseFile(file);
  if (!check.ok) {
    ctx.err(`Can't restore ${file}: ${check.problem}`);
    return 1;
  }
  const c = check.counts!;
  ctx.out(`${file} holds ${c.projects} project(s), ${c.memories} note(s) and ${c.sessions} recorded session(s) (${formatBytes(check.sizeBytes)}).`);
  ctx.out(`It will replace the database at ${r.dbFile}. The current one is kept next to it, so this can be undone.`);
  if (!yes && !(await ctx.confirm("Restore it?"))) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  try {
    const { previous } = restoreDatabaseFile(r.dbFile, file, ctx.now());
    ctx.out(previous ? `Restored. The database it replaced is at ${previous}.` : "Restored.");
    ctx.out("Start Buddy again with `buddy start`.");
    return 0;
  } catch (err) {
    ctx.err(`The restore failed: ${err instanceof Error ? err.message : "unknown error"}. Your current database was not changed.`);
    return 1;
  }
}

// ---- doctor ---------------------------------------------------------------------------------------------------------

export type CheckStatus = "ok" | "warn" | "fail" | "info";
export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
}

/**
 * Runs a fixed, built-in command and returns its first output line, or null if it isn't there. On Windows,
 * tools installed with npm are `.cmd` shims that only a shell can start, so those go through `cmd.exe`; nothing
 * a person typed is ever part of the command line.
 */
const run = (cmd: string, args: string[]): Promise<string | null> =>
  new Promise((resolve) => {
    const [file, fileArgs] = process.platform === "win32" && cmd !== "git" ? ["cmd.exe", ["/d", "/s", "/c", cmd, ...args]] : [cmd, args];
    execFile(file as string, fileArgs as string[], { timeout: 8000, windowsHide: true }, (err, stdout) => resolve(err ? null : (stdout.trim().split(/\r?\n/)[0] ?? "")));
  });

async function apiJson<T>(ctx: Context, url: string, timeoutMs = 20_000): Promise<T | null> {
  try {
    const res = await ctx.fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export interface DoctorDeps {
  runCommand(cmd: string, args: string[]): Promise<string | null>;
  nodeVersion: string;
  sources: { webIndex: string; hook: string; mcp: string };
}

export const defaultDoctorDeps: DoctorDeps = { runCommand: run, nodeVersion: process.versions.node, sources: { webIndex: WEB_INDEX, hook: HOOK_SOURCE, mcp: MCP_SOURCE } };

/** Everything `buddy doctor` looks at, as data, so it can be tested and printed any way. */
export async function diagnose(ctx: Context, r: Resolved, deps: DoctorDeps = defaultDoctorDeps): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  const major = Number(deps.nodeVersion.split(".")[0]);
  add(major >= 22 ? { name: "Node.js", status: "ok", detail: `version ${deps.nodeVersion}` } : { name: "Node.js", status: "fail", detail: `version ${deps.nodeVersion}; Buddy needs 22 or newer`, fix: "Install a current Node.js LTS." });

  if (!existsSync(r.dataDir)) {
    add({ name: "Data folder", status: "info", detail: `${r.dataDir} doesn't exist yet; Buddy creates it on first start.` });
  } else {
    try {
      const probe = join(r.dataDir, `.write-test-${process.pid}`);
      writeFileSync(probe, "x");
      rmSync(probe, { force: true });
      accessSync(r.dataDir, constants.R_OK | constants.W_OK);
      add({ name: "Data folder", status: "ok", detail: r.dataDir });
    } catch {
      add({ name: "Data folder", status: "fail", detail: `${r.dataDir} is not writable`, fix: "Check the folder's permissions, or choose another with --data-dir / BUDDY_DATA_DIR." });
    }
  }

  if (existsSync(r.dbFile)) {
    const db = inspectDatabaseFile(r.dbFile);
    add(
      db.ok
        ? { name: "Database", status: "ok", detail: `${formatBytes(db.sizeBytes)}; ${db.counts!.projects} project(s), ${db.counts!.memories} note(s), ${db.counts!.sessions} session(s)` }
        : { name: "Database", status: "fail", detail: db.problem ?? "unreadable", fix: "Restore a backup with `buddy restore <file>`." },
    );
    const backups = listBackups(r.dataDir);
    add(backups.length > 0 ? { name: "Backups", status: "ok", detail: `${backups.length}; newest ${backups[0]!.createdAt.toLocaleString()}` } : { name: "Backups", status: "info", detail: "none yet", fix: "Run `buddy backup` (or use Settings → Back up now)." });
  } else {
    add({ name: "Database", status: "info", detail: "not created yet (Buddy creates it on first start)" });
  }

  const health = await readHealth(ctx, r.baseUrl);
  add(health ? { name: "Buddy service", status: "ok", detail: `running at ${r.baseUrl} (version ${health.version}, database ${health.database})` } : { name: "Buddy service", status: "warn", detail: `not answering at ${r.baseUrl}`, fix: "Start it with `buddy start`. Agents work without it, but nothing is recorded or served." });

  add(existsSync(deps.sources.webIndex) ? { name: "Web app", status: "ok", detail: "built" } : { name: "Web app", status: "warn", detail: "not built", fix: "Run `pnpm build` (or use `pnpm dev`)." });

  const bin = join(r.dataDir, "bin");
  const same = (a: string, b: string) => existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b));
  if (!existsSync(bin)) {
    add({ name: "Agent files", status: "info", detail: "not installed yet; Buddy copies them into its data folder when it starts" });
  } else {
    const hookOk = same(join(bin, "buddy-hook.mjs"), deps.sources.hook);
    const mcpBuilt = existsSync(deps.sources.mcp);
    const mcpOk = !mcpBuilt || same(join(bin, "buddy-mcp.mjs"), deps.sources.mcp);
    add(
      hookOk && mcpOk
        ? { name: "Agent files", status: "ok", detail: `hook${mcpBuilt ? " and MCP server" : ""} installed in ${bin}` }
        : { name: "Agent files", status: "warn", detail: "the copies in the data folder are missing or older than this checkout", fix: "Restart Buddy; it refreshes them on start." },
    );
    if (!mcpBuilt) add({ name: "MCP bundle", status: "info", detail: "not built, so agents start the MCP server from this checkout (slower, needs the checkout to stay put)", fix: "Run `pnpm build`." });
  }

  const git = await deps.runCommand("git", ["--version"]);
  add(git ? { name: "git", status: "ok", detail: git } : { name: "git", status: "warn", detail: "not found", fix: "Install git: Buddy reads project history and changes through it." });
  for (const [cmd, label] of [["claude", "Claude Code"], ["codex", "Codex"]] as const) {
    const v = await deps.runCommand(cmd, ["--version"]);
    add(v ? { name: label, status: "ok", detail: `${cmd} command found (${v})` } : { name: label, status: "info", detail: `no \`${cmd}\` command on the PATH` });
  }

  if (health) {
    const projects = await apiJson<{ id: string; name: string }[]>(ctx, `${r.baseUrl}/api/projects`);
    if (projects && projects.length === 0) add({ name: "Projects", status: "info", detail: "none added yet", fix: "Add one in the web app." });
    for (const p of projects ?? []) {
      const parts: string[] = [];
      for (const agent of ["claude", "codex"] as const) {
        const s = await apiJson<{ installed: boolean; overall: string }>(ctx, `${r.baseUrl}/api/projects/${p.id}/integrations/${agent}`);
        parts.push(`${agent}: ${s ? (s.installed || s.overall !== "not_connected" ? s.overall.replace("_", " ") : "not installed") : "couldn't check"}`);
      }
      add({ name: `Project ${p.name}`, status: "info", detail: parts.join(" · ") });
    }
  }
  return checks;
}

const MARK: Record<CheckStatus, string> = { ok: "✓", warn: "!", fail: "✗", info: "·" };

export async function doctor(ctx: Context, r: Resolved, deps: DoctorDeps = defaultDoctorDeps): Promise<number> {
  const checks = await diagnose(ctx, r, deps);
  const width = Math.max(...checks.map((c) => c.name.length));
  for (const c of checks) {
    ctx.out(`${MARK[c.status]} ${c.name.padEnd(width)}  ${c.detail}`);
    if (c.fix && c.status !== "ok") ctx.out(`  ${" ".repeat(width)}  → ${c.fix}`);
  }
  const failed = checks.filter((c) => c.status === "fail").length;
  const warned = checks.filter((c) => c.status === "warn").length;
  ctx.out(failed ? `\n${failed} problem(s) found.` : warned ? `\nNo problems; ${warned} thing(s) worth a look.` : "\nEverything looks fine.");
  return failed ? 1 : 0;
}

