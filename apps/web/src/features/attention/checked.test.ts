import { describe, expect, it } from "vitest";
import type { GitSummary } from "@buddy/shared";
import { whatWasChecked } from "./checked";

const ok: GitSummary = { state: "ok", branch: "main", detached: false, head: null, changes: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 }, recentCommits: [] };

describe("what the attention list says it checked", () => {
  it("names uncommitted changes only when Git could be read", () => {
    expect(whatWasChecked(ok)).toEqual({ checked: "Buddy checked recorded test runs, sensitive files, uncommitted changes, notes awaiting review and notes about missing files.", git: null });
  });

  it("says uncommitted changes don't apply to a folder that isn't a Git repository", () => {
    expect(whatWasChecked({ state: "not_a_repo" })).toEqual({
      checked: "Buddy checked recorded test runs, sensitive files, notes awaiting review and notes about missing files.",
      git: { kind: "not_applicable", text: "Uncommitted changes don't apply: this folder isn't a Git repository." },
    });
  });

  it("says uncommitted changes couldn't be checked when Git or the folder couldn't be read", () => {
    expect(whatWasChecked({ state: "git_unavailable" }).git).toEqual({ kind: "unavailable", text: "Uncommitted changes couldn't be checked: Buddy couldn't read Git for this folder." });
    expect(whatWasChecked({ state: "path_missing" }).git).toEqual({ kind: "unavailable", text: "Uncommitted changes couldn't be checked: the folder can't be found." });
    expect(whatWasChecked("failed").git).toEqual({ kind: "unavailable", text: "Uncommitted changes couldn't be checked: Buddy couldn't read Git for this folder." });
  });

  it("claims nothing about uncommitted changes while Git is still being read", () => {
    expect(whatWasChecked(undefined)).toEqual({ checked: "Buddy checked recorded test runs, sensitive files, notes awaiting review and notes about missing files.", git: null });
  });
});
