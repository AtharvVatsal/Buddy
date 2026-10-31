import type { GitChanges, GitCommit } from "@buddy/shared";

export interface ParsedStatus {
  branch: string | null;
  detached: boolean;
  /** Full hash of HEAD, or null for a repository with no commits. */
  headOid: string | null;
  changes: GitChanges;
}

/**
 * Parses `git status --porcelain=v2 --branch -z`.
 * Records are NUL-separated. A rename/copy entry ("2 …") is followed by one extra
 * NUL-separated token holding the original path, which must be skipped.
 */
export function parseStatusV2(output: string): ParsedStatus {
  const result: ParsedStatus = {
    branch: null,
    detached: false,
    headOid: null,
    changes: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
  };

  const tokens = output.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (token === "") continue;

    if (token.startsWith("# branch.oid ")) {
      const oid = token.slice("# branch.oid ".length);
      result.headOid = oid === "(initial)" ? null : oid;
    } else if (token.startsWith("# branch.head ")) {
      const head = token.slice("# branch.head ".length);
      if (head === "(detached)") result.detached = true;
      else result.branch = head;
    } else if (token.startsWith("1 ") || token.startsWith("2 ")) {
      const xy = token.slice(2, 4);
      if (xy[0] !== ".") result.changes.staged++;
      if (xy[1] !== ".") result.changes.unstaged++;
      if (token.startsWith("2 ")) i++; // skip the original-path token
    } else if (token.startsWith("u ")) {
      result.changes.conflicted++;
    } else if (token.startsWith("? ")) {
      result.changes.untracked++;
    }
  }
  return result;
}

export const LOG_FORMAT = "%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e";

/** Parses output of `git log --format=LOG_FORMAT`. Tolerates malformed records. */
export function parseLog(output: string): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const record of output.split("\x1e")) {
    const trimmed = record.replace(/^\n+/, "");
    if (!trimmed) continue;
    const [hash, shortHash, author, date, ...subject] = trimmed.split("\x1f");
    if (!hash || !shortHash || !date) continue;
    commits.push({ hash, shortHash, author: author ?? "", date, subject: subject.join("\x1f") });
  }
  return commits;
}
