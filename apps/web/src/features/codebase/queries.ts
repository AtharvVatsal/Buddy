import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const codeKeys = {
  summary: (projectId: string) => ["projects", projectId, "code", "summary"] as const,
  modules: (projectId: string) => ["projects", projectId, "code", "modules"] as const,
  file: (projectId: string, path: string) => ["projects", projectId, "code", "file", path] as const,
  folder: (projectId: string, path: string) => ["projects", projectId, "code", "folder", path] as const,
  symbols: (projectId: string, q: string) => ["projects", projectId, "code", "symbols", q] as const,
  changes: (projectId: string) => ["projects", projectId, "changes"] as const,
};

/** Polls only while an analysis is running; otherwise it is a cheap read that refreshes when the window regains focus. */
export function useCodeSummary(projectId: string) {
  return useQuery({
    queryKey: codeKeys.summary(projectId),
    queryFn: () => api.codeSummary(projectId),
    refetchInterval: (query) => (query.state.data?.analysis?.status === "running" ? 800 : false),
    retry: false,
  });
}

/** The module map changes only when an analysis finishes, so it is keyed on that. */
export function useModuleMap(projectId: string, analysedAt: string | null) {
  return useQuery({
    queryKey: [...codeKeys.modules(projectId), analysedAt],
    queryFn: () => api.codeModules(projectId),
    enabled: analysedAt !== null,
    retry: false,
  });
}

export function useAnalyze(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.analyzeCode(projectId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: codeKeys.summary(projectId) }),
  });
}

export function useFolder(projectId: string, path: string) {
  return useQuery({ queryKey: codeKeys.folder(projectId, path), queryFn: () => api.codeFolder(projectId, path), retry: false });
}

export function useFileDetail(projectId: string, path: string | null) {
  return useQuery({
    queryKey: codeKeys.file(projectId, path ?? ""),
    queryFn: () => api.codeFile(projectId, path!),
    enabled: path !== null,
    retry: false,
  });
}

export function useSymbolSearch(projectId: string, q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: codeKeys.symbols(projectId, term),
    queryFn: () => api.codeSymbols(projectId, term),
    enabled: term.length >= 2,
    retry: false,
    staleTime: 10_000,
  });
}

/** Working-tree changes. Refreshed every few seconds while the page is open: it is one `git status` and a few reads. */
export function useChanges(projectId: string) {
  return useQuery({
    queryKey: codeKeys.changes(projectId),
    queryFn: () => api.changes(projectId),
    refetchInterval: 8_000,
    retry: false,
  });
}
