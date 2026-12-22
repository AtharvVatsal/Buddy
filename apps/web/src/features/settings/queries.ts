import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UpdateSettingsInput } from "@buddy/shared";
import { api } from "@/lib/api";
import { saveAndConfirm } from "@/lib/outcome";

export const settingsKeys = { settings: ["settings"] as const, storage: ["storage"] as const };

export function useSettings() {
  return useQuery({ queryKey: settingsKeys.settings, queryFn: api.settings, retry: false });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => saveAndConfirm(input, () => api.updateSettings(input), api.settings),
    onSuccess: (data) => {
      qc.setQueryData(settingsKeys.settings, data);
      // retention may have deleted sessions, so anything built from them is stale
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: settingsKeys.storage });
    },
  });
}

export function useStorage() {
  return useQuery({ queryKey: settingsKeys.storage, queryFn: api.storage, retry: false });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.createBackup, onSuccess: () => void qc.invalidateQueries({ queryKey: settingsKeys.storage }) });
}

export function useDeleteAllSessions(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteAllSessions(projectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects", projectId, "sessions"] });
      void qc.invalidateQueries({ queryKey: settingsKeys.storage });
    },
  });
}
