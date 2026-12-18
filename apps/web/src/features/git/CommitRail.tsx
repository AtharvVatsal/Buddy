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
      <span className="inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-raised px-2.5 py-1 font-mono text-meta">
        <GitBranch aria-hidden className="size-3.5 text-muted" />
        {git.branch ?? "Detached HEAD"}
      </span>
      <span className={cn("inline-flex items-center gap-2 text-ui", changes ? "text-signal" : "text-ok")}>
        <span aria-hidden className={cn("size-1.5 rounded-full", changes ? "bg-signal" : "bg-ok")} />
        {changes ?? "Working tree clean"}
      </span>
    </div>
  );
}

/** Newest first, on a rail: the subject reads first, then who and when, with the hash for reference. */
export function CommitRail({ commits }: { commits: GitCommit[] }) {
  return (
    <ol className="relative">
      <span aria-hidden className="absolute bottom-4 left-[5px] top-4 w-px bg-line-strong" />
      {commits.map((c, i) => (
        <li key={c.hash} className="group relative flex gap-4 rounded-control py-2.5">
          <span
            aria-hidden
            className={cn(
              "relative z-10 mt-[6px] size-[11px] shrink-0 rounded-full border-2",
              i === 0 ? "border-accent bg-accent" : "border-edge bg-surface group-hover:border-muted",
            )}
          />
          <div className="min-w-0 flex-1">
            <p className={cn("line-clamp-2 break-words text-ui leading-snug", i === 0 ? "font-medium text-fg" : "text-fg/90")}>{c.subject || "(no message)"}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 text-meta text-faint">
              <code className="font-mono text-micro text-muted" title={c.hash}>
                {c.shortHash}
              </code>
              <span>{c.author}</span>
              <time dateTime={c.date} title={new Date(c.date).toLocaleString()}>
                {timeAgo(c.date)}
              </time>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function NoCommitsYet() {
  return (
    <div className="flex items-center gap-3 text-ui text-muted">
      <GitCommitHorizontal aria-hidden className="size-4 text-faint" />
      This repository has no commits yet.
    </div>
  );
}
