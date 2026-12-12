import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IndexStatus } from "@buddy/shared";
import { api } from "@/lib/api";

export const indexKeys = {
  status: (projectId: string) => ["projects", projectId, "index"] as const,
  summary: (projectId: string, version: string) => ["projects", projectId, "index", "summary", version] as const,
};

const POLL_WHILE_RUNNING_MS = 600;
/** While Buddy re-indexes by itself, a new run can start at any time; look now and then. */
const POLL_WHILE_WATCHING_MS = 10_000;

/** Latest index run. Polls quickly while a run is in progress, and slowly while files are being watched. */
export function useIndexStatus(projectId: string) {
  return useQuery({
    queryKey: indexKeys.status(projectId),
    queryFn: () => api.indexStatus(projectId),
    refetchInterval: (query) => (query.state.data?.run?.status === "running" ? POLL_WHILE_RUNNING_MS : query.state.data?.autoReindex.state === "watching" ? POLL_WHILE_WATCHING_MS : false),
  });
}

/**
 * What the index currently holds. The key includes the latest finished run, so the summary
 * is refetched exactly when a run completes (and not on every progress tick).
 */
export function useIndexSummary(projectId: string, finishedAt: string | null | undefined) {
  return useQuery({
    queryKey: indexKeys.summary(projectId, finishedAt ?? "none"),
    queryFn: () => api.indexSummary(projectId),
    placeholderData: (previous) => previous,
  });
}

export function useStartIndex(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.startIndex(projectId),
    onSuccess: (run) => {
      // Seeds the status query so the progress UI (and polling) starts immediately.
      qc.setQueryData(indexKeys.status(projectId), (prev: IndexStatus | undefined): IndexStatus => ({ run, autoReindex: prev?.autoReindex ?? { state: "off", detail: null } }));
    },
  });
}
