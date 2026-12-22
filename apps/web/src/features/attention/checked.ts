import type { GitSummary } from "@buddy/shared";

export interface WhatWasChecked {
  /** The sources the attention list looked at, in words. */
  checked: string;
  /** Uncommitted changes when they were not checked: not applicable (no Git) or unavailable (couldn't be read). */
  git: { kind: "not_applicable" | "unavailable"; text: string } | null;
}

const UNREAD = "Uncommitted changes couldn't be checked: Buddy couldn't read Git for this folder.";

/**
 * What the attention list may honestly say it checked. Uncommitted changes need Git: the server finds nothing to
 * flag in a folder without it, which is not the same as having checked. `"failed"` is a Git summary that couldn't be
 * loaded; `undefined` one still loading, which claims nothing either way.
 */
export function whatWasChecked(git: GitSummary | "failed" | undefined): WhatWasChecked {
  const withGit = git !== undefined && git !== "failed" && git.state === "ok";
  const checked = `Buddy checked recorded test runs, sensitive files, ${withGit ? "uncommitted changes, " : ""}notes awaiting review and notes about missing files.`;
  if (git === undefined || withGit) return { checked, git: null };
  if (git === "failed") return { checked, git: { kind: "unavailable", text: UNREAD } };
  if (git.state === "not_a_repo") return { checked, git: { kind: "not_applicable", text: "Uncommitted changes don't apply: this folder isn't a Git repository." } };
  if (git.state === "path_missing") return { checked, git: { kind: "unavailable", text: "Uncommitted changes couldn't be checked: the folder can't be found." } };
  return { checked, git: { kind: "unavailable", text: UNREAD } };
}
