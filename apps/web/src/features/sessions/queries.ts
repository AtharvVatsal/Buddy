import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

const ACTIVE_POLL_MS = 1500;
const LIST_POLL_ACTIVE_MS = 2000;
const LIST_POLL_IDLE_MS = 15_000;

export const sessionKeys = {
  all: (projectId: string) => ["projects", projectId, "sessions"] as const,
  list: (projectId: string, limit: number) => [...sessionKeys.all(projectId), "list", limit] as const,
  one: (projectId: string, sessionId: string) => [...sessionKeys.all(projectId), "one", sessionId] as const,
};

/**
 * Recorded sessions, newest first. Polls quickly while any session is active (so the timeline feels live)
 * and slowly otherwise, because a new session can start at any time.
 */
export function useSessions(projectId: string, limit = 30) {
  return useQuery({
    queryKey: sessionKeys.list(projectId, limit),
    queryFn: () => api.sessions(projectId, limit),
    refetchInterval: (q) => (q.state.data?.sessions.some((s) => s.state === "active") ? LIST_POLL_ACTIVE_MS : LIST_POLL_IDLE_MS),
    placeholderData: (previous) => previous,
  });
}

/** What reached agents in the last week. Part of the sessions key, so deleting sessions refreshes it too. */
export function useDeliverySummary(projectId: string) {
  return useQuery({ queryKey: [...sessionKeys.all(projectId), "given"], queryFn: () => api.deliverySummary(projectId), refetchInterval: LIST_POLL_IDLE_MS });
}

export function useSession(projectId: string, sessionId: string | null) {
  return useQuery({
    queryKey: sessionKeys.one(projectId, sessionId ?? ""),
    queryFn: () => api.session(projectId, sessionId!),
    enabled: sessionId !== null,
    retry: false,
    refetchInterval: (q) => (q.state.data?.session.state === "active" ? ACTIVE_POLL_MS : false),
    placeholderData: (previous) => previous,
  });
}

export function useDeleteSession(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => api.deleteSession(projectId, sessionId),
    onSuccess: (_d, sessionId) => {
      qc.removeQueries({ queryKey: sessionKeys.one(projectId, sessionId) });
      void qc.invalidateQueries({ queryKey: sessionKeys.all(projectId) });
    },
  });
}
