import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Project, UpdateProjectInput } from "@buddy/shared";
import { api } from "@/lib/api";
import { useSelection } from "@/store/selection";

export const keys = {
  health: ["health"] as const,
  projects: ["projects"] as const,
  git: (projectId: string) => ["projects", projectId, "git"] as const,
  briefing: (projectId: string) => ["projects", projectId, "briefing"] as const,
};

export function useHealth() {
  return useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 10_000, retry: false });
}

export function useProjects() {
  return useQuery({ queryKey: keys.projects, queryFn: api.listProjects });
}

/** The project the user has open: their last selection, else the newest one. */
export function useCurrentProject() {
  const query = useProjects();
  const selectedId = useSelection((s) => s.selectedProjectId);
  const projects = query.data ?? [];
  const project = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;
  return { ...query, projects, project };
}

export function useProjectGit(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.git(projectId ?? ""),
    queryFn: () => api.projectGit(projectId!),
    enabled: Boolean(projectId),
    refetchInterval: 15_000,
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  const select = useSelection((s) => s.selectProject);
  return useMutation({
    mutationFn: api.createProject,
    onSuccess: async (project) => {
      await qc.invalidateQueries({ queryKey: keys.projects });
      select(project.id);
    },
  });
}

export function useUpdateProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProjectInput) => api.updateProject(projectId, input),
    onSuccess: (updated) => {
      qc.setQueryData<Project[]>(keys.projects, (list) => list?.map((p) => (p.id === updated.id ? updated : p)));
      void qc.invalidateQueries({ queryKey: keys.briefing(projectId) });
    },
  });
}

/** Fetched only when asked for: reading the README is the developer's choice. */
export function useReadmeDraft(projectId: string) {
  return useMutation({ mutationFn: () => api.readmeDraft(projectId) });
}

export function useBriefingPreview(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.briefing(projectId), queryFn: () => api.briefingPreview(projectId), enabled, retry: false });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  const select = useSelection((s) => s.selectProject);
  return useMutation({
    mutationFn: api.deleteProject,
    onSuccess: async () => {
      select(null);
      await qc.invalidateQueries({ queryKey: keys.projects });
    },
  });
}
