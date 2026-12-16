import { execFile } from "node:child_process";

export type GitResult =
  | { ok: true; stdout: string }
  | { ok: false; reason: "git_missing" | "not_a_repo" | "failed" | "timeout"; stderr: string; /** Git's exit code, when it ran and exited. */ code?: number; /** The output passed `maxBuffer`. */ tooLarge?: true };

const MAX_BUFFER = 8 * 1024 * 1024;

/**
 * Runs a git command. No shell is involved (`execFile`), so arguments cannot be
 * interpreted as shell syntax. Callers must only pass read-only subcommands.
 */
export function runGit(cwd: string, args: readonly string[], timeoutMs = 10_000, maxBuffer = MAX_BUFFER): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["--no-optional-locks", ...args],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer,
        windowsHide: true,
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve({ ok: true, stdout });
        const err = error as NodeJS.ErrnoException & { killed?: boolean };
        if (err.code === "ENOENT") return resolve({ ok: false, reason: "git_missing", stderr: "" });
        if (err.killed) return resolve({ ok: false, reason: "timeout", stderr });
        if (/not a git repository/i.test(stderr)) return resolve({ ok: false, reason: "not_a_repo", stderr });
        if ((err.code as string | number | undefined) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve({ ok: false, reason: "failed", stderr, tooLarge: true });
        resolve({ ok: false, reason: "failed", stderr, ...(typeof err.code === "number" ? { code: err.code } : {}) });
      },
    );
  });
}
