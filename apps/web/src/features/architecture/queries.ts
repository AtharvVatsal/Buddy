import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const architectureKeys = {
  /** Everything about the project's architecture, to refresh after a diagram is deleted. */
  all: (projectId: string) => ["projects", projectId, "architecture"] as const,
  /** The overview (scope null) or the inside of a folder: its newest diagram, or the kept one asked for. */
  state: (projectId: string, scope: string | null, view: string | null = null) => ["projects", projectId, "architecture", scope ?? "", view ?? ""] as const,
  traces: (projectId: string, viewId: string) => ["projects", projectId, "architecture", "traces", viewId] as const,
  compare: (projectId: string, from: string, to: string) => ["projects", projectId, "architecture", "compare", from, to] as const,
  profile: (projectId: string, path: string) => ["projects", projectId, "architecture-profile", path] as const,
};

/** What Buddy computes about one component's code: read on demand, when the component is selected. */
export function useComponentProfile(projectId: string, path: string) {
  return useQuery({ queryKey: architectureKeys.profile(projectId, path), queryFn: () => api.componentProfile(projectId, path), retry: false });
}

/** Polls while a view is being made; a local model can take minutes, so every two seconds is plenty. */
export function useArchitecture(projectId: string, scope: string | null, view: string | null = null) {
  return useQuery({
    queryKey: architectureKeys.state(projectId, scope, view),
    queryFn: () => api.architecture(projectId, scope, view),
    refetchInterval: (query) => (query.state.data?.generating ? 2_000 : false),
    retry: false,
  });
}

/** Makes a view of the overview or a folder: a small folder comes back drawn, anything else starts the model. */
export function useGenerateArchitecture(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { path: string | null; instructions: string | null }) => api.generateArchitecture(projectId, input),
    onSuccess: (state) => qc.setQueryData(architectureKeys.state(projectId, state.scope), state),
  });
}

/** Deletes a kept diagram; every architecture query of the project is read again (the level shows the one before). */
export function useDeleteArchitectureView(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (viewId: string) => api.deleteArchitectureView(projectId, viewId),
    onSuccess: () => qc.invalidateQueries({ queryKey: architectureKeys.all(projectId) }),
  });
}

/** The flows traced on one diagram; polls while one is being traced, as making a diagram does. */
export function useTraces(projectId: string, viewId: string) {
  return useQuery({
    queryKey: architectureKeys.traces(projectId, viewId),
    queryFn: () => api.traces(projectId, viewId),
    refetchInterval: (query) => (query.state.data?.generating ? 2_000 : false),
    retry: false,
  });
}

export function useTraceFlow(projectId: string, viewId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (question: string) => api.traceFlow(projectId, viewId, question),
    onSuccess: (state) => qc.setQueryData(architectureKeys.traces(projectId, viewId), state),
  });
}

export function useDeleteTrace(projectId: string, viewId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (traceId: string) => api.deleteTrace(projectId, traceId),
    onSuccess: () => qc.invalidateQueries({ queryKey: architectureKeys.traces(projectId, viewId) }),
  });
}

/** What changed from an older kept diagram to the one shown; kept diagrams don't change, so it is read once. */
export function useComparison(projectId: string, from: string | null, to: string) {
  return useQuery({
    queryKey: architectureKeys.compare(projectId, from ?? "", to),
    queryFn: () => api.compareArchitecture(projectId, from!, to),
    enabled: from !== null,
    staleTime: Infinity,
    retry: false,
  });
}
