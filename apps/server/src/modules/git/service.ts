import { stat } from "node:fs/promises";
import type { GitSummary } from "@buddy/shared";
import { runGit } from "./run-git";
import { LOG_FORMAT, parseLog, parseStatusV2 } from "./parse";

const RECENT_COMMITS = 10;

export class GitService {
  /** Read-only summary of the repository at `root`. Never throws for git problems. */
  async summarize(root: string): Promise<GitSummary> {
    try {
      if (!(await stat(root)).isDirectory()) return { state: "path_missing" };
    } catch {
      return { state: "path_missing" };
    }

    const status = await runGit(root, ["status", "--porcelain=v2", "--branch", "-z"]);
    if (!status.ok) {
      if (status.reason === "not_a_repo") return { state: "not_a_repo" };
      return { state: "git_unavailable" };
    }
    const parsed = parseStatusV2(status.stdout);

    let recentCommits: ReturnType<typeof parseLog> = [];
    if (parsed.headOid !== null) {
      const log = await runGit(root, ["log", `-n${RECENT_COMMITS}`, `--format=${LOG_FORMAT}`]);
      if (log.ok) recentCommits = parseLog(log.stdout);
    }

    return {
      state: "ok",
      branch: parsed.branch,
      detached: parsed.detached,
      head: recentCommits[0] ?? null,
      changes: parsed.changes,
      recentCommits,
    };
  }
}
