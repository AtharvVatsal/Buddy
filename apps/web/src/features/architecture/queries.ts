import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const architectureKeys = {
  state: (projectId: string) => ["projects", projectId, "architecture"] as const,
};

/** Polls while a diagram is being made; a local model can take minutes, so every two seconds is plenty. */
export function useArchitecture(projectId: string) {
  return useQuery({
    queryKey: architectureKeys.state(projectId),
    queryFn: () => api.architecture(projectId),
    refetchInterval: (query) => (query.state.data?.generating ? 2_000 : false),
    retry: false,
  });
}

export function useGenerateArchitecture(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (instructions: string | null) => api.generateArchitecture(projectId, instructions),
    onSuccess: (state) => qc.setQueryData(architectureKeys.state(projectId), state),
  });
}
