import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IntegrationAgent, IntegrationScope } from "@buddy/shared";
import { api } from "@/lib/api";

export const integrationKeys = {
  status: (projectId: string, agent: IntegrationAgent) => ["projects", projectId, "integrations", agent] as const,
  preview: (projectId: string, agent: IntegrationAgent, scope: IntegrationScope) => ["projects", projectId, "integrations", agent, "preview", scope] as const,
};

/** Hooks are read from files and the agent's command line is asked about the MCP server, so this can take a few seconds. */
export function useAgentStatus(projectId: string, agent: IntegrationAgent, { poll = true }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: integrationKeys.status(projectId, agent),
    queryFn: () => api.integrationStatus(agent, projectId),
    refetchInterval: poll ? 20_000 : false,
    staleTime: poll ? 0 : 60_000,
    retry: false,
  });
}

export const useClaudeStatus = (projectId: string, options?: { poll?: boolean }) => useAgentStatus(projectId, "claude", options);

/** What connecting would change. Read-only; safe to run on every change of choice. */
export function useAgentPreview(projectId: string, agent: IntegrationAgent, scope: IntegrationScope, enabled: boolean) {
  return useQuery({
    queryKey: integrationKeys.preview(projectId, agent, scope),
    queryFn: () => api.integrationPreview(agent, projectId, scope),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

function useWizardMutation(projectId: string, agent: IntegrationAgent, fn: (scope: IntegrationScope) => ReturnType<typeof api.integrationConnect>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => qc.setQueryData(integrationKeys.status(projectId, agent), result.status),
  });
}

export const useAgentConnect = (projectId: string, agent: IntegrationAgent) => useWizardMutation(projectId, agent, (scope) => api.integrationConnect(agent, projectId, scope));
export const useAgentDisconnect = (projectId: string, agent: IntegrationAgent) => useWizardMutation(projectId, agent, (scope) => api.integrationDisconnect(agent, projectId, scope));

export function useAgentVerify(projectId: string, agent: IntegrationAgent) {
  return useMutation({ mutationFn: () => api.integrationVerify(agent, projectId) });
}
