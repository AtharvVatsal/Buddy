import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const architectureKeys = {
  /** The overview (scope null) or the inside of a folder. */
  state: (projectId: string, scope: string | null) => ["projects", projectId, "architecture", scope ?? ""] as const,
  profile: (projectId: string, path: string) => ["projects", projectId, "architecture-profile", path] as const,
};

/** What Buddy computes about one component's code: read on demand, when the component is selected. */
export function useComponentProfile(projectId: string, path: string) {
  return useQuery({ queryKey: architectureKeys.profile(projectId, path), queryFn: () => api.componentProfile(projectId, path), retry: false });
}

/** Polls while a view is being made; a local model can take minutes, so every two seconds is plenty. */
export function useArchitecture(projectId: string, scope: string | null) {
  return useQuery({
    queryKey: architectureKeys.state(projectId, scope),
    queryFn: () => api.architecture(projectId, scope),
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
