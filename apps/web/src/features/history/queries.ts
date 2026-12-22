import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MilestoneCandidate, ReviewStatus, UpdateDataControls, UpdateIntelligenceState, UpdateModelSettings } from "@buddy/shared";
import { api } from "@/lib/api";
import { saveAndConfirm } from "@/lib/outcome";
import { COMMITS_PER_STEP, walkLine } from "./periods";

export const historyKeys = {
  all: (projectId: string) => ["projects", projectId, "history"] as const,
  state: (projectId: string) => ["projects", projectId, "history", "state"] as const,
  milestones: (projectId: string) => ["projects", projectId, "history", "milestones"] as const,
  branchLines: (projectId: string) => ["projects", projectId, "history", "branch-lines"] as const,
  activity: (projectId: string) => ["projects", projectId, "history", "activity"] as const,
  facts: (projectId: string) => ["projects", projectId, "history", "facts"] as const,
  commitRefs: (projectId: string, shas: readonly string[]) => ["projects", projectId, "history", "commit-refs", ...shas] as const,
  commit: (projectId: string, sha: string) => ["projects", projectId, "history", "commit", sha] as const,
  periodCommits: (projectId: string, periodId: string) => ["projects", projectId, "history", "period-commits", periodId] as const,
  doc: (projectId: string, path: string, blob: string) => ["projects", projectId, "history", "doc", path, blob] as const,
  dataControls: (projectId: string) => ["projects", projectId, "history", "data-controls"] as const,
  summary: (projectId: string) => ["projects", projectId, "history", "summary"] as const,
  conversations: (projectId: string) => ["projects", projectId, "history", "conversations"] as const,
  conversation: (projectId: string, id: string) => ["projects", projectId, "history", "conversations", id] as const,
  model: ["model-provider"] as const,
};

/** Polls while a collection run is going, so the page moves on by itself when it completes. */
export function useHistoryState(projectId: string) {
  return useQuery({
    queryKey: historyKeys.state(projectId),
    queryFn: () => api.history(projectId),
    refetchInterval: (query) => (query.state.data?.collection.lastRun?.status === "running" ? 1_000 : false),
    retry: false,
  });
}

export function useUpdateHistory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateIntelligenceState) => saveAndConfirm(input, () => api.updateHistory(projectId, input), () => api.history(projectId)),
    onSuccess: (data) => qc.setQueryData(historyKeys.state(projectId), data),
  });
}

export function useCollectHistory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.collectHistory(projectId),
    onSuccess: (data) => qc.setQueryData(historyKeys.state(projectId), data),
  });
}

/** Keyed on the latest completed run, so a new run's milestones replace the old ones. */
export function useMilestones(projectId: string, asOf: string | null) {
  return useQuery({ queryKey: [...historyKeys.milestones(projectId), asOf], queryFn: () => api.milestones(projectId), enabled: asOf !== null, retry: false });
}

export function useBranchLines(projectId: string, asOf: string | null) {
  return useQuery({ queryKey: [...historyKeys.branchLines(projectId), asOf], queryFn: () => api.branchLines(projectId), enabled: asOf !== null, retry: false });
}

export function useActivity(projectId: string, asOf: string | null) {
  return useQuery({ queryKey: [...historyKeys.activity(projectId), asOf], queryFn: () => api.activity(projectId), enabled: asOf !== null, retry: false });
}

/** The counts Buddy works out from the whole history, which answers cite; as collected now. */
export function useFacts(projectId: string) {
  return useQuery({ queryKey: historyKeys.facts(projectId), queryFn: () => api.facts(projectId), retry: false });
}

/** Subjects and dates of the commits an answer cites (up to 100, the route's limit), to name them readably. */
export function useCommitRefs(projectId: string, shas: readonly string[]) {
  const ids = [...new Set(shas)].sort().slice(0, 100);
  return useQuery({ queryKey: historyKeys.commitRefs(projectId, ids), queryFn: () => api.commitRefs(projectId, ids), enabled: ids.length > 0, retry: false, staleTime: Infinity });
}

export function useCommit(projectId: string, sha: string) {
  return useQuery({ queryKey: historyKeys.commit(projectId, sha), queryFn: () => api.commit(projectId, sha), retry: false });
}

/**
 * A period's main-line commits, newest first, a step of COMMITS_PER_STEP at a time. No route lists them, so each is
 * read with the commit route (one request per commit), which also fills the cache a commit dialog reads.
 */
export function usePeriodCommits(projectId: string, period: MilestoneCandidate) {
  const qc = useQueryClient();
  const get = (sha: string) => qc.fetchQuery({ queryKey: historyKeys.commit(projectId, sha), queryFn: () => api.commit(projectId, sha), retry: false });
  return useInfiniteQuery({
    queryKey: historyKeys.periodCommits(projectId, period.id),
    queryFn: ({ pageParam }) => walkLine(get, pageParam, period.from.sha, COMMITS_PER_STEP),
    initialPageParam: period.to.sha,
    getNextPageParam: (last) => last.next ?? undefined,
    retry: false,
    staleTime: Infinity,
  });
}

export function useDocAt(projectId: string, path: string, blob: string) {
  return useQuery({ queryKey: historyKeys.doc(projectId, path, blob), queryFn: () => api.docAt(projectId, path, blob), retry: false });
}

export function useDataControls(projectId: string) {
  return useQuery({ queryKey: historyKeys.dataControls(projectId), queryFn: () => api.dataControls(projectId), retry: false });
}

export function useUpdateDataControls(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateDataControls) => saveAndConfirm(input, () => api.updateDataControls(projectId, input), () => api.dataControls(projectId)),
    onSuccess: (data) => qc.setQueryData(historyKeys.dataControls(projectId), data),
  });
}

export function useProjectSummary(projectId: string) {
  return useQuery({ queryKey: historyKeys.summary(projectId), queryFn: () => api.projectSummary(projectId), retry: false });
}

export function useExplainProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.explainProject(projectId),
    onSuccess: (summary) => qc.setQueryData(historyKeys.summary(projectId), { summary }),
  });
}

export function useConversations(projectId: string) {
  return useQuery({ queryKey: historyKeys.conversations(projectId), queryFn: () => api.conversations(projectId), retry: false });
}

export function useConversation(projectId: string, conversationId: string | null) {
  return useQuery({
    queryKey: historyKeys.conversation(projectId, conversationId ?? ""),
    queryFn: () => api.conversation(projectId, conversationId!),
    enabled: conversationId !== null,
    retry: false,
  });
}

export function useAsk(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ question, conversationId }: { question: string; conversationId: string | null }) => api.ask(projectId, question, conversationId),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: historyKeys.conversations(projectId), exact: true });
      void qc.invalidateQueries({ queryKey: historyKeys.conversation(projectId, result.conversationId) });
    },
  });
}

export function useDeleteConversation(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => api.deleteConversation(projectId, conversationId),
    onSuccess: (_, conversationId) => {
      qc.removeQueries({ queryKey: historyKeys.conversation(projectId, conversationId) });
      void qc.invalidateQueries({ queryKey: historyKeys.conversations(projectId), exact: true });
    },
  });
}

export function useDeleteAllConversations(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteAllConversations(projectId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: historyKeys.conversations(projectId) }),
  });
}

/** Updates the answer or explanation wherever it is shown. */
export function useReviewInsight(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ insightId, status }: { insightId: string; status: ReviewStatus }) => api.reviewInsight(projectId, insightId, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: historyKeys.summary(projectId) });
      void qc.invalidateQueries({ queryKey: historyKeys.conversations(projectId) });
    },
  });
}

export function useModelSettings() {
  return useQuery({ queryKey: historyKeys.model, queryFn: api.modelSettings, retry: false });
}

export function useUpdateModelSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateModelSettings) => saveAndConfirm(input, () => api.updateModelSettings(input), api.modelSettings),
    onSuccess: (data) => qc.setQueryData(historyKeys.model, data),
  });
}

export function useCheckModel() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.checkModel, onSuccess: () => void qc.invalidateQueries({ queryKey: historyKeys.model }) });
}
