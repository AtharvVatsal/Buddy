import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IntegrationScope } from "@buddy/shared";
import { api } from "@/lib/api";

export const claudeKeys = {
  status: (projectId: string) => ["projects", projectId, "integrations", "claude"] as const,
  preview: (projectId: string, scope: IntegrationScope) => ["projects", projectId, "integrations", "claude", "preview", scope] as const,
};

/** Hooks are read from files and the MCP server is health-checked by Claude Code, so this can take a few seconds. */
export function useClaudeStatus(projectId: string, { poll = true }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: claudeKeys.status(projectId),
    queryFn: () => api.claudeStatus(projectId),
    refetchInterval: poll ? 20_000 : false,
    staleTime: poll ? 0 : 60_000,
    retry: false,
  });
}

/** What connecting would change. Read-only; safe to run on every change of choice. */
export function useClaudePreview(projectId: string, scope: IntegrationScope, enabled: boolean) {
  return useQuery({
    queryKey: claudeKeys.preview(projectId, scope),
    queryFn: () => api.claudePreview(projectId, scope),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

function useWizardMutation(projectId: string, fn: (scope: IntegrationScope) => ReturnType<typeof api.claudeConnect>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => qc.setQueryData(claudeKeys.status(projectId), result.status),
  });
}

export const useClaudeConnect = (projectId: string) => useWizardMutation(projectId, (scope) => api.claudeConnect(projectId, scope));
export const useClaudeDisconnect = (projectId: string) => useWizardMutation(projectId, (scope) => api.claudeDisconnect(projectId, scope));

export function useClaudeVerify(projectId: string) {
  return useMutation({ mutationFn: () => api.claudeVerify(projectId) });
}
