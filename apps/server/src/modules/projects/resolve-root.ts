import { realpath, stat } from "node:fs/promises";
import { isAbsolute, parse } from "node:path";
import { AppError } from "../../lib/errors";

/** Strips quotes users commonly paste around paths ("C:\my repo"). */
function clean(input: string): string {
  const trimmed = input.trim();
  const quoted = /^(["'])(.*)\1$/.exec(trimmed);
  return quoted ? (quoted[2] ?? "").trim() : trimmed;
}

/**
 * Validates a user-supplied project folder and returns its canonical path.
 * Canonicalising (realpath) means symlinks/junctions and case differences cannot
 * be used to register the same folder twice or to escape the intended root later.
 */
export async function resolveProjectRoot(input: string): Promise<string> {
  const candidate = clean(input);
  if (!candidate) throw AppError.invalidPath("Enter the absolute path of a project folder");
  if (candidate.includes("\0")) throw AppError.invalidPath("Path contains invalid characters");
  if (!isAbsolute(candidate)) throw AppError.invalidPath("Path must be absolute, e.g. D:\Projects\my-app");

  let real: string;
  try {
    real = await realpath(candidate);
    if (!(await stat(real)).isDirectory()) throw AppError.invalidPath("Path is a file, not a folder");
  } catch (err) {
    if (err instanceof AppError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw AppError.invalidPath("That folder does not exist");
    if (code === "EACCES" || code === "EPERM") throw AppError.invalidPath("Buddy does not have permission to read that folder");
    throw AppError.invalidPath("That folder could not be read");
  }

  if (parse(real).root === real) {
    throw AppError.invalidPath("Choose a project folder, not a drive or filesystem root");
  }
  return real;
}
