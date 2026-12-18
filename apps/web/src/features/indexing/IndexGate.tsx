import { ServerCrash } from "lucide-react";
import type { ReactNode } from "react";
import type { IndexRun, IndexSummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { IndexFailure, IndexProgress, NeverIndexed } from "./IndexParts";
import type { useIndex } from "./useIndex";

interface GateContent {
  run: IndexRun;
  summary: IndexSummary;
}

/**
 * Shared state handling for every view of the index: loading, service error, never indexed,
 * running, failed. `children` renders only when there is indexed data to show.
 */
export function IndexGate({ index, children }: { index: ReturnType<typeof useIndex>; children: (content: GateContent) => ReactNode }) {
  const { status, run, summary, start, isRunning, hasData } = index;
  const startIndex = () => start.mutate();

  if (status.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading index" className="space-y-3">
        <LoadingNote>Loading the index…</LoadingNote>
        <Skeleton className="h-8 w-full max-w-80" />
        <Skeleton className="h-2 w-full" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <State
        tone="danger"
        icon={ServerCrash}
        title="Couldn't load the index"
        action={
          <Button size="sm" onClick={() => void status.refetch()}>
            Try again
          </Button>
        }
      >
        The Buddy service didn't return index details.
      </State>
    );
  }
  if (run === null) return <NeverIndexed onStart={startIndex} starting={start.isPending} />;

  return (
    <div className="space-y-6">
      {isRunning ? <IndexProgress run={run} /> : null}
      {run.status === "failed" ? <IndexFailure run={run} onRetry={startIndex} retrying={start.isPending} /> : null}
      {hasData && summary ? (
        children({ run, summary })
      ) : run.status === "completed" ? (
        <p className="text-sm text-muted">No files found. The folder may be empty or everything in it is ignored.</p>
      ) : null}
    </div>
  );
}
