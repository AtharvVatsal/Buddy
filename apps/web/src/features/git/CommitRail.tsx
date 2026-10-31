import { GitBranch, GitCommitHorizontal } from "lucide-react";
import type { GitCommit, GitSummary } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";

type OkSummary = Extract<GitSummary, { state: "ok" }>;

/** Human sentence for the working tree, e.g. "2 staged, 1 modified, 3 untracked". */
export function describeChanges(changes: OkSummary["changes"]): string | null {
  const parts = [
    changes.conflicted ? plural(changes.conflicted, "conflict") : null,
    changes.staged ? `${changes.staged} staged` : null,
    changes.unstaged ? `${changes.unstaged} modified` : null,
    changes.untracked ? `${changes.untracked} untracked` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

export function RepositoryHeader({ git }: { git: OkSummary }) {
  const changes = describeChanges(git.changes);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-raised px-2.5 py-1 font-mono text-[13px]">
        <GitBranch className="size-3.5 text-accent" />
        {git.branch ?? "Detached HEAD"}
      </span>
      <span className={cn("inline-flex items-center gap-2 text-sm", changes ? "text-warn" : "text-teal")}>
        <span className={cn("size-1.5 rounded-full", changes ? "bg-warn" : "bg-teal")} />
        {changes ?? "Working tree clean"}
      </span>
    </div>
  );
}

export function CommitRail({ commits }: { commits: GitCommit[] }) {
  return (
    <ol className="relative">
      {/* the rail */}
      <span aria-hidden className="absolute bottom-3 left-[7px] top-3 w-px bg-line-strong" />
      {commits.map((c, i) => (
        <li key={c.hash} className="relative flex gap-4 py-2.5 pl-0">
          <span
            aria-hidden
            className={cn(
              "relative z-10 mt-[5px] size-[15px] shrink-0 rounded-full border-2 bg-canvas",
              i === 0 ? "border-accent shadow-[0_0_0_4px_var(--color-accent-soft)]" : "border-line-strong",
            )}
          />
          <div className="min-w-0 flex-1">
            <p className={cn("break-words text-sm leading-snug", i === 0 ? "font-medium text-fg" : "text-fg/90")}>{c.subject || "(no message)"}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-faint">
              <span>{c.author}</span>
              <span aria-hidden>·</span>
              <time dateTime={c.date} title={new Date(c.date).toLocaleString()}>
                {timeAgo(c.date)}
              </time>
            </p>
          </div>
          <code className="mt-0.5 shrink-0 self-start font-mono text-xs text-faint" title={c.hash}>
            {c.shortHash}
          </code>
        </li>
      ))}
    </ol>
  );
}

export function NoCommitsYet() {
  return (
    <div className="flex items-center gap-3 text-sm text-muted">
      <GitCommitHorizontal className="size-4 text-faint" />
      This repository has no commits yet.
    </div>
  );
}
