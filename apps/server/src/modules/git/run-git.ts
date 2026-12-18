import { execFile, type ExecFileException } from "node:child_process";

export type GitResult =
  | { ok: true; stdout: string }
  | { ok: false; reason: "git_missing" | "not_a_repo" | "failed" | "timeout" | "refused"; stderr: string; /** Git's exit code, when it ran and exited. */ code?: number; /** The output passed `maxBuffer`. */ tooLarge?: true };

const MAX_BUFFER = 8 * 1024 * 1024;
// Output is always read as UTF-8, so ask Git for UTF-8 whatever the repository's i18n.logOutputEncoding says: an older
// repository set to Latin-1 would otherwise have its commit messages stored as replacement characters. A `-c` option
// applies to this one command only; nothing is written to the repository.
//
// core.fsmonitor names a program Git runs on `status` and friends; a repository's own config could set it, so reading
// a project would run that program. Buddy turns it off for its own commands (it only makes large repositories faster).
const ENCODING = ["-c", "i18n.logOutputEncoding=UTF-8", "-c", "core.fsmonitor=false"] as const;

/** The subcommands Buddy may run against a project: all of them only read. */
const READ_ONLY = new Set(["cat-file", "check-ignore", "check-mailmap", "diff", "for-each-ref", "log", "ls-files", "ls-tree", "merge-base", "rev-list", "rev-parse", "show", "status", "symbolic-ref", "version"]);

/**
 * Why these arguments are refused, or null when they only read: the subcommand (after any `-c key=value` options)
 * must be on the read-only list, no `--output` (it writes a file), and `symbolic-ref` with a second name would move a
 * ref. Checked before Git starts, so a mistake in Buddy can't change a user's repository.
 */
export function refusal(args: readonly string[]): string | null {
  let i = 0;
  while (args[i] === "-c" && i + 1 < args.length) i += 2;
  const sub = args[i];
  if (sub === undefined || !READ_ONLY.has(sub)) return `"${sub ?? ""}" is not a read-only git command`;
  const rest = args.slice(i + 1);
  if (rest.some((a) => a === "--output" || a.startsWith("--output="))) return "--output writes a file";
  if (sub === "symbolic-ref" && rest.filter((a) => !a.startsWith("-")).length > 1) return "symbolic-ref with two names changes a ref";
  return null;
}
/** Commands that can show patches. A repository's diff drivers (textconv, diff.external) name programs to run on them. */
const PATCHES = new Set(["diff", "log", "show"]);

/** The arguments with patch conversion programs turned off where a patch can be produced. */
function withoutPrograms(args: readonly string[]): string[] {
  let i = 0;
  while (args[i] === "-c" && i + 1 < args.length) i += 2;
  return PATCHES.has(args[i]!) ? [...args.slice(0, i + 1), "--no-textconv", "--no-ext-diff", ...args.slice(i + 1)] : [...args];
}

const refused = (why: string): GitFailure => ({ ok: false, reason: "refused", stderr: `Buddy only reads repositories: ${why}` });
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
  const why = refusal(args);
  if (why) return Promise.resolve(refused(why));
  return new Promise((resolve) => {
    execFile(
      "git",
      ["--no-optional-locks", ...ENCODING, ...withoutPrograms(args)],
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
  const why = refusal(args);
  if (why) return Promise.resolve(refused(why));
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", ...ENCODING, ...withoutPrograms(args)],
      { cwd, timeout: timeoutMs, maxBuffer, windowsHide: true, encoding: "buffer", env: GIT_ENV() },
      (error, stdout, stderr) => resolve(error ? failure(error, stderr.toString("utf8")) : { ok: true, stdout }),
    );
    child.stdin?.on("error", () => undefined); // git exiting early (not a repo) closes stdin: the callback reports it
    child.stdin?.end(input);
  });
}
