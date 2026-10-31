import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { runGit } from "../git/run-git";
import { parseSettings, type ParseResult } from "./claude/settings-edit";

/** Helpers shared by the agent connect wizards (Claude Code, Codex). Nothing here knows which agent it serves. */

export const BACKUPS_KEPT = 30;

export const fwd = (p: string) => p.replaceAll("\\", "/");

export async function readSettingsFile(file: string): Promise<{ exists: boolean; text: string; parsed: ParseResult }> {
  try {
    const text = await readFile(file, "utf8");
    return { exists: true, text, parsed: parseSettings(text) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, text: "", parsed: parseSettings("") };
    return { exists: true, text: "", parsed: { ok: false, error: `could not be read (${(err as NodeJS.ErrnoException).code ?? "error"})` } };
  }
}

/** Copies `file` into `<dataDir>/backups/<agentDir>/`. Returns the copy's path, or null if there was nothing to copy. */
export async function backupFile(dataDir: string, agentDir: string, file: string): Promise<string | null> {
  try {
    await stat(file);
  } catch {
    return null;
  }
  const dir = join(dataDir, "backups", agentDir);
  await mkdir(dir, { recursive: true });
  const copy = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${basename(file).replace(/^\./, "")}`);
  await copyFile(file, copy);
  await pruneBackups(dir);
  return copy;
}

async function pruneBackups(dir: string): Promise<void> {
  try {
    const names = (await readdir(dir)).sort();
    for (const old of names.slice(0, Math.max(0, names.length - BACKUPS_KEPT))) await rm(join(dir, old), { force: true });
  } catch {
    /* housekeeping only */
  }
}

/** Writes next to the target and renames, so a crash can never leave a half-written settings file. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.buddy-${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  try {
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** `true` ignored, `false` not ignored, `null` not applicable (not a git repository, or git unavailable). */
export async function isGitIgnored(root: string, file: string): Promise<boolean | null> {
  const rel = fwd(file).slice(fwd(root).length + 1);
  const r = await runGit(root, ["check-ignore", "-q", "--", rel], 5_000);
  if (r.ok) return true;
  if (r.reason === "failed" && r.stderr.trim() === "") return false; // exit 1: not ignored
  return null;
}

export type HookCheckResult = { ok: true; project: string } | { ok: false; reason: "no_token" | "not_running" | "token_rejected" | "not_a_project" | "buddy_error" | "script_error" };

export const HOOK_CHECK_MESSAGES: Record<Extract<HookCheckResult, { ok: false }>["reason"], string> = {
  no_token: "Buddy has no access token yet. Start Buddy once, then try again.",
  not_running: "The hook could not reach Buddy. Is it running on the expected port?",
  token_rejected: "Buddy rejected the hook's token.",
  not_a_project: "Buddy does not recognise this folder as a project.",
  buddy_error: "Buddy answered with an error.",
  script_error: "The hook script could not be run. Is Node.js on the PATH?",
};

/** Runs the real hook script in "check" mode, from the project folder, exactly as an agent would start it. */
export function runHookCheck({ nodeBin, hookScript, dataDir, port, cwd }: { nodeBin: string; hookScript: string; dataDir: string; port: number; cwd: string }): Promise<HookCheckResult> {
  const args = [hookScript, "--check", "--data-dir", resolve(dataDir), "--port", String(port)];
  return new Promise((done) => {
    execFile(nodeBin, args, { cwd, timeout: 8_000, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
      if (error) return done({ ok: false, reason: "script_error" });
      try {
        const parsed = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? "");
        done(parsed.ok ? { ok: true, project: String(parsed.project ?? "") } : { ok: false, reason: parsed.reason ?? "buddy_error" });
      } catch {
        done({ ok: false, reason: "script_error" });
      }
    });
  });
}

/** One wizard action at a time, so a double click can't interleave two edits of the same file. */
export class Serial {
  private queue: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
