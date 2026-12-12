import { useIndexStatus, useIndexSummary, useStartIndex } from "./queries";

/** Everything the UI needs to know about one project's index. */
export function useIndex(projectId: string) {
  const status = useIndexStatus(projectId);
  const run = status.data?.run ?? null;
  // The summary re-keys on the last finished run, so it refreshes when a run completes.
  const lastFinished = run && run.status !== "running" ? run.finishedAt : undefined;
  const summaryQuery = useIndexSummary(projectId, lastFinished);
  const start = useStartIndex(projectId);

  return {
    status,
    run,
    autoReindex: status.data?.autoReindex ?? null,
    summary: summaryQuery.data ?? null,
    summaryQuery,
    start,
    isRunning: run?.status === "running",
    /** True when there is something worth showing even if the latest run failed or is running. */
    hasData: (summaryQuery.data?.fileCount ?? 0) > 0,
  };
}
