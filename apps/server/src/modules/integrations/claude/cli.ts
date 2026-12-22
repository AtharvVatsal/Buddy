import { execFile } from "node:child_process";

export type McpInfo =
  | { exists: false }
  | { exists: true; scope: "project" | "user" | "other"; state: "connected" | "failed" | "unknown"; detail: string | null }
  /** The question could not be answered (CLI missing, timed out…). */
  | { exists: null; detail: string };

export interface CliResult {
  ok: boolean;
  message: string;
}

/** The slice of the `claude` command line Buddy uses. An interface so tests can substitute a fake. */
export interface ClaudeCli {
  version(): Promise<string | null>;
  mcpGet(cwd: string, name: string): Promise<McpInfo>;
  mcpAdd(cwd: string, scope: "local" | "user", name: string, env: Record<string, string>, command: string[]): Promise<CliResult>;
  mcpRemove(cwd: string, scope: "local" | "user", name: string): Promise<CliResult>;
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  missing: boolean;
  timedOut: boolean;
}

function run(bin: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<Run> {
  return new Promise((resolve) => {
    // No shell: arguments are passed as an array, so paths and names cannot be reinterpreted.
    execFile(bin, args, { cwd, env, timeout: timeoutMs, windowsHide: true, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const e = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({
        code: e ? (typeof e.code === "number" ? e.code : null) : 0,
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        missing: e?.code === "ENOENT",
        timedOut: e?.killed === true,
      });
    });
  });
}

/** One line of CLI output for a person, without the "File modified: <path>" noise. */
function summarize(r: Run): string {
  const text = `${r.stdout}\n${r.stderr}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("File modified:"));
  return text[0] ?? (r.timedOut ? "The claude command did not answer in time." : "No output.");
}

export function createClaudeCli({ bin = "claude", env = process.env, timeoutMs = 25_000 }: { bin?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): ClaudeCli {
  return {
    async version() {
      const r = await run(bin, ["--version"], undefined, env, 8_000);
      if (r.missing || r.code !== 0) return null;
      return r.stdout.trim().split(/\r?\n/)[0] || null;
    },

    async mcpGet(cwd, name) {
      // Claude Code runs its SessionEnd hook after this, though there was no session. The hook inherits the marker from
      // this one process, and Buddy's then records nothing.
      const r = await run(bin, ["mcp", "get", name], cwd, { ...env, BUDDY_PROBE: "1" }, timeoutMs);
      if (r.missing) return { exists: null, detail: "The claude command was not found." };
      if (r.timedOut) return { exists: null, detail: "Checking the MCP server timed out." };
      if (r.code === 1 && /No MCP server named/i.test(`${r.stdout}${r.stderr}`)) return { exists: false };
      if (r.code !== 0) return { exists: null, detail: summarize(r) };

      const out = r.stdout;
      const scopeLine = /Scope:\s*(.+)/i.exec(out)?.[1] ?? "";
      const scope = /local config/i.test(scopeLine) ? "project" : /user config/i.test(scopeLine) ? "user" : "other";
      const status = /Status:\s*(.+)/i.exec(out)?.[1] ?? "";
      const state = /failed|error/i.test(status) ? "failed" : /connected/i.test(status) ? "connected" : "unknown";
      const issue = /Issue:\s*(.+)/i.exec(out)?.[1]?.trim() ?? null;
      return { exists: true, scope, state, detail: issue ?? (state === "unknown" ? status.trim() || null : null) };
    },

    async mcpAdd(cwd, scope, name, envVars, command) {
      const envArgs = Object.entries(envVars).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
      const r = await run(bin, ["mcp", "add", name, "-s", scope, ...envArgs, "--", ...command], cwd, env, timeoutMs);
      return { ok: r.code === 0, message: summarize(r) };
    },

    async mcpRemove(cwd, scope, name) {
      const r = await run(bin, ["mcp", "remove", name, "-s", scope], cwd, env, timeoutMs);
      return { ok: r.code === 0, message: summarize(r) };
    },
  };
}
