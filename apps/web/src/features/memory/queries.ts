import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContextRequest, CreateMemoryInput, MemoryCategory, MemoryStatus, UpdateMemoryInput } from "@buddy/shared";
import { api } from "@/lib/api";

export interface MemoryFilters {
  q?: string;
  status?: MemoryStatus;
  category?: MemoryCategory;
  /** false = agent suggestions still waiting for review. */
  verified?: boolean;
  pinned?: boolean;
  /** "never": only notes Buddy has never handed to an agent. */
  given?: "never";
  limit?: number;
}

/** Every memory query shares this prefix, so one invalidation refreshes lists, counts and search. */
const prefix = (projectId: string) => ["projects", projectId, "memories"] as const;

export const memoryKeys = {
  all: prefix,
  list: (projectId: string, filters: MemoryFilters) => [...prefix(projectId), "list", filters] as const,
  one: (projectId: string, id: string) => [...prefix(projectId), "one", id] as const,
  summary: (projectId: string) => [...prefix(projectId), "summary"] as const,
  similar: (projectId: string, title: string, excludeId: string | undefined) => [...prefix(projectId), "similar", title, excludeId ?? null] as const,
};

/** Pinned notes the session briefing can carry: reviewed and active. The summary's `pinned` counts every status. */
export const BRIEFING_PINNED: MemoryFilters = { status: "active", verified: true, pinned: true };
/** The most the list API returns in one call. */
export const MEMORY_LIST_LIMIT = 500;

/**
 * How many pinned notes the briefing can carry, counted from the list (no summary field holds it). Shares its cache
 * with the Pinned view. `undefined` until read; a count at the list limit means "at least".
 */
export function useBriefingPinnedCount(projectId: string): number | undefined {
  return useMemories(projectId, { ...BRIEFING_PINNED, limit: MEMORY_LIST_LIMIT }).data?.length;
}

export function useMemories(projectId: string, filters: MemoryFilters) {
  return useQuery({
    queryKey: memoryKeys.list(projectId, filters),
    queryFn: () => {
      const { verified, pinned, ...rest } = filters;
      const flag = (v: boolean) => (v ? "true" : "false");
      return api.listMemories(projectId, { ...rest, ...(verified === undefined ? {} : { verified: flag(verified) }), ...(pinned === undefined ? {} : { pinned: flag(pinned) }) });
    },
    // Keep the previous results on screen while a new search loads, so typing doesn't flash the list.
    placeholderData: (previous) => previous,
  });
}

/** One memory by id. Used by the detail pane so it stays put when a filter would hide the memory from the list. */
export function useMemory(projectId: string, id: string | null) {
  return useQuery({
    queryKey: memoryKeys.one(projectId, id ?? ""),
    queryFn: () => api.getMemory(projectId, id!),
    enabled: id !== null,
    retry: false,
  });
}

export function useMemorySummary(projectId: string) {
  return useQuery({ queryKey: memoryKeys.summary(projectId), queryFn: () => api.memorySummary(projectId) });
}

/** Advisory: is the memory being written already known? Only runs for titles of 3+ characters. */
export function useSimilarMemories(projectId: string, title: string, excludeId?: string) {
  const trimmed = title.trim();
  return useQuery({
    queryKey: memoryKeys.similar(projectId, trimmed, excludeId),
    queryFn: () => api.similarMemories(projectId, { title: trimmed, ...(excludeId ? { excludeId } : {}) }),
    enabled: trimmed.length >= 3,
    staleTime: 10_000,
  });
}

export function useCreateMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMemoryInput) => api.createMemory(projectId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: memoryKeys.all(projectId) }),
  });
}

export function useUpdateMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateMemoryInput }) => api.updateMemory(projectId, id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: memoryKeys.all(projectId) }),
  });
}

export function useDeleteMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteMemory(projectId, id),
    onSuccess: (_data, id) => {
      // Drop the deleted memory's own query first: refetching it would 404 and flash an error in the detail pane.
      qc.removeQueries({ queryKey: memoryKeys.one(projectId, id) });
      void qc.invalidateQueries({ queryKey: memoryKeys.all(projectId) });
    },
  });
}

/** Builds the context pack an agent would receive for a task. Read-only: nothing is recorded. */
export function usePreviewContext(projectId: string) {
  return useMutation({ mutationFn: (input: ContextRequest) => api.previewContext(projectId, input) });
}

/** Note suggestions from the project's own docs. Read on demand (the dialog), never cached across openings. */
export function useDocSuggestions(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: [...prefix(projectId), "doc-suggestions"], queryFn: () => api.docSuggestions(projectId), enabled, gcTime: 0, staleTime: 0 });
}

export function useApplyDocSuggestions(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (keys: string[]) => api.applyDocSuggestions(projectId, keys),
    onSuccess: () => qc.invalidateQueries({ queryKey: prefix(projectId) }),
  });
}
