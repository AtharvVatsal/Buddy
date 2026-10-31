import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "../git/run-git";
import { isWalkSkippedDir } from "./exclusions";

export interface Listing {
  /** Candidate files, relative to the project root, forward slashes. Not yet filtered for secrets. */
  paths: string[];
  source: "git" | "walk";
  truncated: boolean;
  /** Symlinks and special files that were skipped while walking. */
  skippedWhileWalking: number;
}

const LS_FILES_TIMEOUT_MS = 60_000;
const LS_FILES_MAX_BUFFER = 256 * 1024 * 1024;

export class ListingTimeoutError extends Error {
  constructor() {
    super("Listing the repository's files took too long");
    this.name = "ListingTimeoutError";
  }
}

/**
 * Lists the files of a project.
 *
 * In a git repository this asks git (`ls-files --cached --others --exclude-standard`), which applies
 * every .gitignore rule, nested ignores and the user's global excludes exactly as git does. Anything
 * else (not a repo, git missing) falls back to walking the folder with a built-in skip list.
 */
export async function listFiles(root: string, maxFiles: number, signal: AbortSignal): Promise<Listing> {
  const viaGit = await runGit(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], LS_FILES_TIMEOUT_MS, LS_FILES_MAX_BUFFER);
  if (viaGit.ok) {
    const unique = new Set(viaGit.stdout.split("\0").filter(Boolean));
    const all = [...unique];
    const truncated = all.length > maxFiles;
    return { paths: truncated ? all.slice(0, maxFiles) : all, source: "git", truncated, skippedWhileWalking: 0 };
  }
  if (viaGit.reason === "timeout") throw new ListingTimeoutError();
  return walk(root, maxFiles, signal);
}

async function walk(root: string, maxFiles: number, signal: AbortSignal): Promise<Listing> {
  const paths: string[] = [];
  let skipped = 0;
  let truncated = false;
  const pending: string[] = [""];

  while (pending.length > 0 && !truncated) {
    if (signal.aborted) break;
    const rel = pending.pop()!;
    let entries;
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true });
    } catch {
      continue; // unreadable or vanished folder: skip it
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skipped++; // never follow links: they could point outside the project
      } else if (entry.isDirectory()) {
        if (!isWalkSkippedDir(entry.name)) pending.push(childRel);
      } else if (entry.isFile()) {
        if (paths.length >= maxFiles) {
          truncated = true;
          break;
        }
        paths.push(childRel);
      } else {
        skipped++;
      }
    }
  }
  return { paths, source: "walk", truncated, skippedWhileWalking: skipped };
}
