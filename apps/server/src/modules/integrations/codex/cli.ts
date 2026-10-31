import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { CliResult } from "../claude/cli";

/** What `codex mcp get --json` says about a registered server (only the parts Buddy reads). */
export type CodexMcpInfo =
  | { exists: false }
  | { exists: true; enabled: boolean; command: string; args: string[]; env: Record<string, string> }
  /** The question could not be answered (CLI missing, timed out, unexpected output…). */
  | { exists: null; detail: string };

/** The slice of the `codex` command line Buddy uses. An interface so tests can substitute a fake. */
export interface CodexCli {
  version(): Promise<string | null>;
  mcpGet(name: string): Promise<CodexMcpInfo>;
  mcpAdd(name: string, env: Record<string, string>, command: string[]): Promise<CliResult>;
  mcpRemove(name: string): Promise<CliResult>;
}

/** How to start Codex: a program and the arguments that must come before the real ones. */
export interface CodexLauncher {
  bin: string;
  prefix: string[];
}

/**
 * Finds a Codex command Buddy can start without a shell. In order: a real executable on the PATH; the npm
 * shim's JavaScript entry point run through Node (`codex.cmd` itself can't be launched without a shell);
 * the copy bundled with the OpenAI VS Code extension. Returns null if none exists.
 */
export function findCodex(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir(), nodeBin = process.execPath): CodexLauncher | null {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const exe = platform === "win32" ? "codex.exe" : "codex";
  for (const dir of dirs) {
    if (existsSync(join(dir, exe))) return { bin: join(dir, exe), prefix: [] };
    if (platform === "win32" && existsSync(join(dir, "codex.cmd"))) {
      const entry = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
      if (existsSync(entry)) return { bin: nodeBin, prefix: [entry] };
    }
  }
  return findInVsCodeExtension(home, platform);
}

function findInVsCodeExtension(home: string, platform: NodeJS.Platform): CodexLauncher | null {
  try {
    const root = join(home, ".vscode", "extensions");
    const folders = readdirSync(root)
      .filter((n) => n.startsWith("openai.chatgpt-"))
      .sort()
      .reverse(); // newest-looking first
    const sub = platform === "win32" ? ["windows-x86_64", "codex.exe"] : platform === "darwin" ? ["macos-aarch64", "codex"] : ["linux-x86_64", "codex"];
    for (const f of folders) {
      const candidate = join(root, f, "bin", ...sub);
      if (existsSync(candidate)) return { bin: candidate, prefix: [] };
    }
  } catch {
    /* no VS Code extensions folder */
  }
  return null;
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  missing: boolean;
  timedOut: boolean;
}

function run(launcher: CodexLauncher, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<Run> {
  return new Promise((resolve) => {
    // No shell: arguments are passed as an array, so paths and names cannot be reinterpreted.
    execFile(launcher.bin, [...launcher.prefix, ...args], { env, timeout: timeoutMs, windowsHide: true, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const e = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({ code: e ? (typeof e.code === "number" ? e.code : null) : 0, stdout: stdout ?? "", stderr: stderr ?? "", missing: e?.code === "ENOENT", timedOut: e?.killed === true });
    });
  });
}

/** One line of CLI output for a person, without Codex's start-up warnings. */
function summarize(r: Run): string {
  const lines = `${r.stdout}\n${r.stderr}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("WARNING:"));
  return lines[0] ?? (r.timedOut ? "The codex command did not answer in time." : "No output.");
}

export function createCodexCli({ launcher = findCodex(), env = process.env, timeoutMs = 25_000 }: { launcher?: CodexLauncher | null; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): CodexCli {
  const missing = { exists: null, detail: "The codex command was not found." } as const;
  return {
    async version() {
      if (!launcher) return null;
      const r = await run(launcher, ["--version"], env, 8_000);
      if (r.missing || r.code !== 0) return null;
      return r.stdout.trim().split(/\r?\n/)[0] || null;
    },

    async mcpGet(name) {
      if (!launcher) return missing;
      const r = await run(launcher, ["mcp", "get", name, "--json"], env, timeoutMs);
      if (r.missing) return missing;
      if (r.timedOut) return { exists: null, detail: "Checking the MCP server timed out." };
      if (/No MCP server named/i.test(`${r.stdout}${r.stderr}`)) return { exists: false };
      if (r.code !== 0) return { exists: null, detail: summarize(r) };
      try {
        const json = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
        const t = json.transport;
        if (!t || t.type !== "stdio" || typeof t.command !== "string") return { exists: null, detail: "Buddy's MCP entry in Codex isn't a command-line (stdio) server." };
        const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
        const envObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(t.env && typeof t.env === "object" ? t.env : {})) if (typeof v === "string") envObj[k] = v;
        return { exists: true, enabled: json.enabled !== false, command: t.command, args: strings(t.args), env: envObj };
      } catch {
        return { exists: null, detail: "Codex answered in a format Buddy didn't expect." };
      }
    },

    async mcpAdd(name, envVars, command) {
      if (!launcher) return { ok: false, message: "The codex command was not found." };
      const envArgs = Object.entries(envVars).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
      const r = await run(launcher, ["mcp", "add", name, ...envArgs, "--", ...command], env, timeoutMs);
      return { ok: r.code === 0, message: summarize(r) };
    },

    async mcpRemove(name) {
      if (!launcher) return { ok: false, message: "The codex command was not found." };
      const r = await run(launcher, ["mcp", "remove", name], env, timeoutMs);
      return { ok: r.code === 0, message: summarize(r) };
    },
  };
}

/** Where Codex keeps its configuration: `CODEX_HOME`, else `~/.codex`. */
export function codexHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return env.CODEX_HOME && env.CODEX_HOME.trim() ? env.CODEX_HOME : join(home, ".codex");
}

