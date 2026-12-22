import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { IntegrationAgent, IntegrationScope, IntegrationStatus } from "@buddy/shared";
import { api, ApiClientError } from "@/lib/api";

export const integrationKeys = {
  status: (projectId: string, agent: IntegrationAgent) => ["projects", projectId, "integrations", agent] as const,
  preview: (projectId: string, agent: IntegrationAgent, scope: IntegrationScope) => ["projects", projectId, "integrations", agent, "preview", scope] as const,
  write: (agent: IntegrationAgent) => ["integration-write", agent] as const,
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

/**
 * `writing`: a connect or disconnect is under way. `unknown`: one was, and its answer never came, so what it did isn't
 * known. While either holds, no other write may start for that agent.
 */
export type WriteState = "writing" | "unknown" | null;

/** A failed write that may still have changed something: anything but a refusal, which comes before the first change. */
export const outcomeUnknown = (err: Error) => !(err instanceof ApiClientError && err.status !== undefined && err.status >= 400 && err.status < 500);

// Kept for the tab as well as in memory: a reload while Buddy writes loses the answer just the same.
const stored = (agent: IntegrationAgent) => `buddy.integrations.write.${agent}`;
function setWrite(qc: QueryClient, agent: IntegrationAgent, state: WriteState) {
  qc.setQueryData<WriteState>(integrationKeys.write(agent), state);
  try {
    if (state) sessionStorage.setItem(stored(agent), state);
    else sessionStorage.removeItem(stored(agent));
  } catch {
    /* no session storage: the state still holds until the page is reloaded */
  }
}
function storedWrite(agent: IntegrationAgent): WriteState {
  try {
    return sessionStorage.getItem(stored(agent)) ? "unknown" : null;
  } catch {
    return null;
  }
}

/** Whether a write to this agent is under way or unresolved, wherever it was started from. */
export function useWriteState(agent: IntegrationAgent): WriteState {
  return useQuery<WriteState>({ queryKey: integrationKeys.write(agent), queryFn: () => null, enabled: false, initialData: () => storedWrite(agent), staleTime: Infinity, gcTime: Infinity }).data ?? null;
}

/** Takes a status read after a write as the truth, for this project and, since settings may be user-wide, the others. */
async function settle(qc: QueryClient, projectId: string, agent: IntegrationAgent, status: IntegrationStatus) {
  // a status poll that began before the write would otherwise land after it, with the old state
  await qc.cancelQueries({ queryKey: integrationKeys.status(projectId, agent), exact: true });
  qc.setQueryData(integrationKeys.status(projectId, agent), status);
  qc.removeQueries({ predicate: (q) => q.queryKey[0] === "projects" && q.queryKey[1] !== projectId && q.queryKey[2] === "integrations" });
  setWrite(qc, agent, null);
}

function useWizardMutation(projectId: string, agent: IntegrationAgent, fn: (scope: IntegrationScope) => ReturnType<typeof api.integrationConnect>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onMutate: () => {
      if (qc.getQueryData<WriteState>(integrationKeys.write(agent))) throw new ApiClientError("conflict", "Buddy doesn't know yet what the last change did.", 409);
      setWrite(qc, agent, "writing");
      return { began: true };
    },
    onSuccess: (result) => settle(qc, projectId, agent, result.status),
    onError: (err, _scope, context) => {
      if (context?.began) setWrite(qc, agent, outcomeUnknown(err) ? "unknown" : null);
    },
  });
}

/**
 * Finds out what a write did when its answer was lost. The connection check waits in the server's queue behind any
 * write still running, so the status read after it can't be of a half-made change; a status read alone could.
 */
export function useReconcile(projectId: string, agent: IntegrationAgent) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const verification = await api.integrationVerify(agent, projectId);
      const status = await api.integrationStatus(agent, projectId);
      return { verification, status };
    },
    onSuccess: ({ status }) => settle(qc, projectId, agent, status),
  });
}

export const useAgentConnect = (projectId: string, agent: IntegrationAgent) => useWizardMutation(projectId, agent, (scope) => api.integrationConnect(agent, projectId, scope));
export const useAgentDisconnect = (projectId: string, agent: IntegrationAgent) => useWizardMutation(projectId, agent, (scope) => api.integrationDisconnect(agent, projectId, scope));

export function useAgentVerify(projectId: string, agent: IntegrationAgent) {
  return useMutation({ mutationFn: () => api.integrationVerify(agent, projectId) });
}
