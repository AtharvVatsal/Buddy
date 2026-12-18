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

/** "feat(web)!: subject" → its parts, when the project writes Conventional Commits; anything else is left whole. */
const CONVENTIONAL = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/i;
export function splitSubject(subject: string): { kind: string | null; scope: string | null; text: string } {
  const m = CONVENTIONAL.exec(subject);
  return m ? { kind: m[1]!.toLowerCase(), scope: m[2] ?? null, text: m[4]! } : { kind: null, scope: null, text: subject };
}

/** The local calendar day a commit belongs to, named the way people say it. */
function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

/**
 * Newest first, gathered under the day they were made, on one rail. A Conventional Commit's kind and scope are set
 * apart in mono so the subject itself reads first; the hash stays for reference on the right.
 */
export function CommitRail({ commits }: { commits: GitCommit[] }) {
  const days: { label: string; commits: GitCommit[] }[] = [];
  for (const c of commits) {
    const label = dayLabel(c.date);
    const last = days[days.length - 1];
    if (last && last.label === label) last.commits.push(c);
    else days.push({ label, commits: [c] });
  }
  let index = 0;
  return (
    <ol className="space-y-5">
      {days.map((day) => (
        <li key={day.label}>
          <p className="mb-1 flex items-center gap-3 text-micro font-medium text-faint">
            {day.label}
            <span aria-hidden className="h-px flex-1 bg-line" />
          </p>
          <ol className="relative">
            <span aria-hidden className="absolute bottom-3 left-[4px] top-3 w-px bg-line-strong" />
            {day.commits.map((c) => {
              const first = index++ === 0;
              const { kind, scope, text } = splitSubject(c.subject || "(no message)");
              return (
                <li key={c.hash} className="group relative grid grid-cols-[9px_minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-control py-2">
                  <span
                    aria-hidden
                    className={cn("relative z-10 size-[9px] translate-y-[1px] rounded-full border-2", first ? "border-accent bg-accent" : "border-edge bg-canvas group-hover:border-muted")}
                  />
                  <div className="min-w-0">
                    <p className="break-words text-ui leading-snug">
                      {kind ? (
                        <span className="mr-2 font-mono text-micro text-faint">
                          {kind}
                          {scope ? <span className="text-faint/80">({scope})</span> : null}
                          {/* the colon the rail drops visually, so a screen reader still hears "feat: the subject" */}
                          <span className="sr-only">: </span>
                        </span>
                      ) : null}
                      <span className={first ? "font-medium text-fg" : "text-fg/90"}>{text}</span>
                    </p>
                    <p className="mt-0.5 text-meta text-faint">
                      {c.author} ·{" "}
                      <time dateTime={c.date} title={new Date(c.date).toLocaleString()}>
                        {timeAgo(c.date)}
                      </time>
                    </p>
                  </div>
                  <code className="font-mono text-micro text-faint transition-colors group-hover:text-muted" title={c.hash}>
                    {c.shortHash}
                  </code>
                </li>
              );
            })}
          </ol>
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
