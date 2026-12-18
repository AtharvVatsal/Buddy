import { AlertTriangle, FileSearch, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { AutoReindexStatus, IndexRun, IndexSummary } from "@buddy/shared";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { State } from "@/components/ui/state";
import { formatNumber, plural, timeAgo } from "@/lib/format";

export function IndexProgress({ run }: { run: IndexRun }) {
  const determinate = run.phase === "scanning" && run.filesTotal !== null && run.filesTotal > 0;
  const total = run.filesTotal ?? 0;
  const pct = determinate ? Math.min(100, Math.round((run.filesProcessed / total) * 100)) : 0;
  const label = determinate ? `Reading ${formatNumber(run.filesProcessed)} of ${formatNumber(total)} files` : "Finding the project's files";

  return (
    <div>
      <div className="flex items-center gap-2 text-ui text-muted">
        <Loader2 className="size-3.5 animate-spin text-accent" aria-hidden />
        <span>{label}</span>
      </div>
      <div
        role="progressbar"
        aria-label="Indexing progress"
        aria-valuemin={0}
        aria-valuemax={determinate ? total : undefined}
        aria-valuenow={determinate ? run.filesProcessed : undefined}
        className="mt-2.5 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-raised"
      >
        <div
          className={determinate ? "h-full rounded-full bg-accent transition-[width] duration-300" : "h-full w-1/3 animate-shimmer rounded-full bg-accent"}
          style={determinate ? { width: `${pct}%` } : undefined}
        />
      </div>
    </div>
  );
}

export function IndexFailure({ run, onRetry, retrying }: { run: IndexRun; onRetry: () => void; retrying: boolean }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-r-panel border-l-2 border-danger bg-danger-soft px-4 py-3">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-ui font-medium text-danger">Indexing didn't finish</p>
        <p className="mt-0.5 text-meta text-danger/90">{run.error ?? "Something went wrong."}</p>
      </div>
      <Button size="sm" onClick={onRetry} disabled={retrying}>
        Try again
      </Button>
    </div>
  );
}

export function NeverIndexed({ onStart, starting }: { onStart: () => void; starting: boolean }) {
  return (
    <State
      icon={FileSearch}
      title="Not indexed yet"
      action={
        <Button variant="primary" size="sm" onClick={onStart} disabled={starting}>
          Index this project
        </Button>
      }
    >
      Buddy will list the project's files, detect languages and count lines. It reads files only to count lines and never stores their contents.
    </State>
  );
}

export function ReindexButton({ onStart, disabled }: { onStart: () => void; disabled: boolean }) {
  return (
    <Button variant="ghost" size="sm" onClick={onStart} disabled={disabled}>
      <RefreshCw className="size-3.5" />
      Re-index
    </Button>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div>
      <dd className="text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums">{value}</dd>
      <dt className="mt-1.5 text-meta text-muted">{label}</dt>
    </div>
  );
}

/** Honest notes about what the index does and doesn't contain. */
export function IndexFootnote({ run, summary, autoReindex = null }: { run: IndexRun | null; summary: IndexSummary; autoReindex?: AutoReindexStatus | null }) {
  const notes: string[] = [];
  if (summary.indexedAt) notes.push(`Indexed ${timeAgo(summary.indexedAt)}${run?.trigger === "watch" ? ", after files changed" : ""}.`);
  if (autoReindex?.state === "watching") notes.push("Updates by itself when files change.");
  if (autoReindex?.state === "unavailable" && autoReindex.detail) notes.push(autoReindex.detail);
  if (run && run.excludedSecrets > 0) {
    const one = run.excludedSecrets === 1;
    notes.push(`${plural(run.excludedSecrets, "file")} that ${one ? "looks" : "look"} like ${one ? "a secret" : "secrets"} (keys, .env files) ${one ? "was" : "were"} skipped and never read.`);
  }
  if (run?.truncated) notes.push("This project has more files than Buddy indexes, so the index is partial.");
  if (notes.length === 0 && autoReindex?.state !== "off") return null;
  return (
    <p className="text-meta leading-relaxed text-faint">
      {notes.join(" ")}
      {autoReindex?.state === "off" ? (
        <>
          {notes.length ? " " : ""}Automatic re-indexing is off; turn it on in{" "}
          <Link to="/settings" className="underline underline-offset-2 hover:text-fg">
            Settings
          </Link>
          .
        </>
      ) : null}
    </p>
  );
}
