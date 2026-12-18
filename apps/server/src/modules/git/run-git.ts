import { execFile, type ExecFileException } from "node:child_process";

export type GitResult =
  | { ok: true; stdout: string }
  | { ok: false; reason: "git_missing" | "not_a_repo" | "failed" | "timeout"; stderr: string; /** Git's exit code, when it ran and exited. */ code?: number; /** The output passed `maxBuffer`. */ tooLarge?: true };

const MAX_BUFFER = 8 * 1024 * 1024;
// Output is always read as UTF-8, so ask Git for UTF-8 whatever the repository's i18n.logOutputEncoding says: an older
// repository set to Latin-1 would otherwise have its commit messages stored as replacement characters. A `-c` option
// applies to this one command only; nothing is written to the repository.
const ENCODING = ["-c", "i18n.logOutputEncoding=UTF-8"] as const;
const GIT_ENV = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" });

type GitFailure = Extract<GitResult, { ok: false }>;

function failure(error: ExecFileException, stderr: string): GitFailure {
  const err = error as NodeJS.ErrnoException & { killed?: boolean };
  if (err.code === "ENOENT") return { ok: false, reason: "git_missing", stderr: "" };
  if (err.killed) return { ok: false, reason: "timeout", stderr };
  if (/not a git repository/i.test(stderr)) return { ok: false, reason: "not_a_repo", stderr };
  if ((err.code as string | number | undefined) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { ok: false, reason: "failed", stderr, tooLarge: true };
  return { ok: false, reason: "failed", stderr, ...(typeof err.code === "number" ? { code: err.code } : {}) };
}

/**
 * Runs a git command. No shell is involved (`execFile`), so arguments cannot be
 * interpreted as shell syntax. Callers must only pass read-only subcommands.
 */
export function runGit(cwd: string, args: readonly string[], timeoutMs = 10_000, maxBuffer = MAX_BUFFER): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["--no-optional-locks", ...ENCODING, ...args],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer,
        windowsHide: true,
        encoding: "utf8",
        env: GIT_ENV(),
      },
      (error, stdout, stderr) => resolve(error ? failure(error, stderr) : { ok: true, stdout }),
    );
  });
}

/**
 * Like `runGit`, but with input on stdin and the output as bytes, for commands whose output mixes sizes in bytes with
 * content (`cat-file --batch`). The same rule applies: read-only subcommands only.
 */
export function runGitRaw(cwd: string, args: readonly string[], input: string, timeoutMs = 10_000, maxBuffer = MAX_BUFFER): Promise<{ ok: true; stdout: Buffer } | GitFailure> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", ...ENCODING, ...args],
      { cwd, timeout: timeoutMs, maxBuffer, windowsHide: true, encoding: "buffer", env: GIT_ENV() },
      (error, stdout, stderr) => resolve(error ? failure(error, stderr.toString("utf8")) : { ok: true, stdout }),
    );
    child.stdin?.on("error", () => undefined); // git exiting early (not a repo) closes stdin: the callback reports it
    child.stdin?.end(input);
  });
}
