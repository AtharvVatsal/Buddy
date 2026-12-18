import { z } from "zod";
import {
  ApiErrorSchema,
  AskResultSchema,
  BranchLineSchema,
  CommitRefSchema,
  HistoryActivitySchema,
  HistoryFactsSchema,
  CommitDetailSchema,
  ConversationSchema,
  ConversationSummarySchema,
  DataControlsSchema,
  DocTextSchema,
  InsightSchema,
  IntelligenceStateSchema,
  MilestoneCandidateSchema,
  ModelCheckSchema,
  ModelSettingsSchema,
  ProjectSummarySchema,
  type AttentionKind,
  type DismissAttentionInput,
  type ReviewStatus,
  type UpdateDataControls,
  type UpdateIntelligenceState,
  type UpdateModelSettings,
  ApplyDocSuggestionsResultSchema,
  DocSuggestionPreviewSchema,
  AttentionListSchema,
  AnalysisStatusSchema,
  ArchitectureComparisonSchema,
  ArchitectureStateSchema,
  TraceStateSchema,
  ComponentProfileSchema,
  FolderListingSchema,
  BackupFileSchema,
  BriefingPreviewSchema,
  ChangeAnalysisSchema,
  CodeSummarySchema,
  FileDetailSchema,
  IntegrationStatusSchema,
  ModuleMapSchema,
  SymbolSearchResultSchema,
  ConnectPlanSchema,
  ConnectResultSchema,
  ContextPackSchema,
  DeliverySummarySchema,
  GitSummarySchema,
  HealthSchema,
  IndexRunSchema,
  IndexStatusSchema,
  IndexSummarySchema,
  MemorySchema,
  MemorySummarySchema,
  ProjectSchema,
  PurgeResultSchema,
  ReadmeDraftSchema,
  SettingsSchema,
  StorageSummarySchema,
  SessionDetailSchema,
  SessionListSchema,
  SimilarMemoriesSchema,
  VerificationSchema,
  type ContextRequest,
  type CreateMemoryInput,
  type CreateProjectInput,
  type ErrorCode,
  type IntegrationAgent,
  type UpdateProjectInput,
  type UpdateSettingsInput,
  type IntegrationScope,
  type MemoryListQuery,
  type UpdateMemoryInput,
} from "@buddy/shared";

/** Thrown for any failed API call. `code` is `network` when the service is unreachable. */
export class ApiClientError extends Error {
  constructor(
    readonly code: ErrorCode | "network" | "bad_response",
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function request<S extends z.ZodType>(path: string, schema: S, init?: RequestInit): Promise<z.output<S>> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
    });
  } catch {
    throw new ApiClientError("network", "Can't reach the Buddy service.");
  }

  if (!res.ok) {
    const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => null));
    if (parsed.success) throw new ApiClientError(parsed.data.error.code, parsed.data.error.message, res.status);
    throw new ApiClientError("bad_response", `Unexpected response from Buddy (${res.status}).`, res.status);
  }

  const body = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiClientError("bad_response", "Buddy returned data this version of the app doesn't understand.");
  return parsed.data;
}

export const api = {
  health: () => request("/health", HealthSchema),
  listProjects: () => request("/projects", z.array(ProjectSchema)),
  createProject: (input: CreateProjectInput) =>
    request("/projects", ProjectSchema, { method: "POST", body: JSON.stringify(input) }),
  deleteProject: (id: string) => request(`/projects/${encodeURIComponent(id)}`, z.undefined(), { method: "DELETE" }),
  projectGit: (id: string) => request(`/projects/${encodeURIComponent(id)}/git`, GitSummarySchema),
  updateProject: (id: string, input: UpdateProjectInput) =>
    request(`/projects/${encodeURIComponent(id)}`, ProjectSchema, { method: "PATCH", body: JSON.stringify(input) }),
  readmeDraft: (id: string) => request(`/projects/${encodeURIComponent(id)}/readme-draft`, ReadmeDraftSchema),
  briefingPreview: (id: string) => request(`/projects/${encodeURIComponent(id)}/briefing`, BriefingPreviewSchema),
  startIndex: (id: string) => request(`/projects/${encodeURIComponent(id)}/index`, IndexRunSchema, { method: "POST" }),
  indexStatus: (id: string) => request(`/projects/${encodeURIComponent(id)}/index`, IndexStatusSchema),
  indexSummary: (id: string) => request(`/projects/${encodeURIComponent(id)}/index/summary`, IndexSummarySchema),

  listMemories: (projectId: string, query: MemoryListQuery = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
    const qs = params.toString();
    return request(`${memoriesPath(projectId)}${qs ? `?${qs}` : ""}`, z.array(MemorySchema));
  },
  getMemory: (projectId: string, memoryId: string) => request(`${memoriesPath(projectId)}/${encodeURIComponent(memoryId)}`, MemorySchema),
  memorySummary: (projectId: string) => request(`${memoriesPath(projectId)}/summary`, MemorySummarySchema),
  createMemory: (projectId: string, input: CreateMemoryInput) =>
    request(memoriesPath(projectId), MemorySchema, { method: "POST", body: JSON.stringify(input) }),
  updateMemory: (projectId: string, memoryId: string, patch: UpdateMemoryInput) =>
    request(`${memoriesPath(projectId)}/${encodeURIComponent(memoryId)}`, MemorySchema, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteMemory: (projectId: string, memoryId: string) =>
    request(`${memoriesPath(projectId)}/${encodeURIComponent(memoryId)}`, z.undefined(), { method: "DELETE" }),
  previewContext: (projectId: string, input: ContextRequest) =>
    request(`/projects/${encodeURIComponent(projectId)}/context`, ContextPackSchema, { method: "POST", body: JSON.stringify(input) }),
  sessions: (projectId: string, limit = 30) => request(`/projects/${encodeURIComponent(projectId)}/sessions?limit=${limit}`, SessionListSchema),
  docSuggestions: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/doc-suggestions`, DocSuggestionPreviewSchema),
  applyDocSuggestions: (projectId: string, keys: string[]) =>
    request(`/projects/${encodeURIComponent(projectId)}/doc-suggestions`, ApplyDocSuggestionsResultSchema, { method: "POST", body: JSON.stringify({ keys }) }),
  attention: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/attention`, AttentionListSchema),
  dismissAttention: (projectId: string, input: DismissAttentionInput) =>
    request(`/projects/${encodeURIComponent(projectId)}/attention/dismissals`, z.undefined(), { method: "POST", body: JSON.stringify(input) }),
  restoreAttention: (projectId: string, kind: AttentionKind) =>
    request(`/projects/${encodeURIComponent(projectId)}/attention/dismissals/${encodeURIComponent(kind)}`, z.undefined(), { method: "DELETE" }),
  deliverySummary: (projectId: string, days = 7) => request(`/projects/${encodeURIComponent(projectId)}/deliveries/summary?days=${days}`, DeliverySummarySchema),
  session: (projectId: string, sessionId: string, limit = 2000) =>
    request(`/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}?limit=${limit}`, SessionDetailSchema),
  deleteSession: (projectId: string, sessionId: string) =>
    request(`/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}`, z.undefined(), { method: "DELETE" }),

  integrationStatus: (agent: IntegrationAgent, projectId: string) => request(integrationPath(agent, projectId), IntegrationStatusSchema),
  integrationPreview: (agent: IntegrationAgent, projectId: string, scope: IntegrationScope) =>
    request(`${integrationPath(agent, projectId)}/preview`, ConnectPlanSchema, { method: "POST", body: JSON.stringify({ scope }) }),
  integrationConnect: (agent: IntegrationAgent, projectId: string, scope: IntegrationScope) =>
    request(`${integrationPath(agent, projectId)}/connect`, ConnectResultSchema, { method: "POST", body: JSON.stringify({ scope, confirm: true }) }),
  integrationDisconnect: (agent: IntegrationAgent, projectId: string, scope: IntegrationScope) =>
    request(`${integrationPath(agent, projectId)}/disconnect`, ConnectResultSchema, { method: "POST", body: JSON.stringify({ scope, confirm: true }) }),
  integrationVerify: (agent: IntegrationAgent, projectId: string) => request(`${integrationPath(agent, projectId)}/verify`, VerificationSchema, { method: "POST" }),

  // the project's collected history, and what a model the developer chose says about it
  history: (projectId: string) => request(historyPath(projectId), IntelligenceStateSchema),
  updateHistory: (projectId: string, input: UpdateIntelligenceState) => request(historyPath(projectId), IntelligenceStateSchema, { method: "PUT", body: JSON.stringify(input) }),
  collectHistory: (projectId: string) => request(`${historyPath(projectId)}/collect`, IntelligenceStateSchema, { method: "POST" }),
  milestones: (projectId: string) => request(`${historyPath(projectId)}/milestones`, z.array(MilestoneCandidateSchema)),
  branchLines: (projectId: string) => request(`${historyPath(projectId)}/branches`, z.array(BranchLineSchema)),
  activity: (projectId: string) => request(`${historyPath(projectId)}/activity`, HistoryActivitySchema),
  facts: (projectId: string) => request(`${historyPath(projectId)}/facts`, HistoryFactsSchema),
  commitRefs: (projectId: string, shas: readonly string[]) =>
    request(`${historyPath(projectId)}/commit-refs?${new URLSearchParams(shas.map((sha) => ["sha", sha]))}`, z.array(CommitRefSchema)),
  commit: (projectId: string, sha: string) => request(`${historyPath(projectId)}/commits/${encodeURIComponent(sha)}`, CommitDetailSchema),
  docAt: (projectId: string, path: string, blob: string) => request(`${historyPath(projectId)}/doc?${new URLSearchParams({ path, blob })}`, DocTextSchema),
  dataControls: (projectId: string) => request(`${historyPath(projectId)}/data-controls`, DataControlsSchema),
  updateDataControls: (projectId: string, input: UpdateDataControls) =>
    request(`${historyPath(projectId)}/data-controls`, DataControlsSchema, { method: "PUT", body: JSON.stringify(input) }),
  projectSummary: (projectId: string) => request(`${historyPath(projectId)}/summary`, ProjectSummarySchema),
  explainProject: (projectId: string) => request(`${historyPath(projectId)}/summary`, InsightSchema, { method: "POST" }),
  conversations: (projectId: string) => request(`${historyPath(projectId)}/conversations`, z.array(ConversationSummarySchema)),
  conversation: (projectId: string, conversationId: string) => request(`${historyPath(projectId)}/conversations/${encodeURIComponent(conversationId)}`, ConversationSchema),
  deleteConversation: (projectId: string, conversationId: string) =>
    request(`${historyPath(projectId)}/conversations/${encodeURIComponent(conversationId)}`, z.undefined(), { method: "DELETE" }),
  deleteAllConversations: (projectId: string) => request(`${historyPath(projectId)}/conversations`, z.undefined(), { method: "DELETE" }),
  ask: (projectId: string, question: string, conversationId: string | null) =>
    request(`${historyPath(projectId)}/ask`, AskResultSchema, { method: "POST", body: JSON.stringify({ question, ...(conversationId ? { conversationId } : {}) }) }),
  reviewInsight: (projectId: string, insightId: string, status: ReviewStatus) =>
    request(`${historyPath(projectId)}/insights/${encodeURIComponent(insightId)}/review`, InsightSchema, { method: "PUT", body: JSON.stringify({ status }) }),
  modelSettings: () => request("/model-provider", ModelSettingsSchema),
  updateModelSettings: (input: UpdateModelSettings) => request("/model-provider", ModelSettingsSchema, { method: "PUT", body: JSON.stringify(input) }),
  checkModel: () => request("/model-provider/check", ModelCheckSchema, { method: "POST" }),

  settings: () => request("/settings", SettingsSchema),
  updateSettings: (input: UpdateSettingsInput) => request("/settings", SettingsSchema, { method: "PUT", body: JSON.stringify(input) }),
  storage: () => request("/storage", StorageSummarySchema),
  createBackup: () => request("/storage/backups", BackupFileSchema, { method: "POST" }),
  deleteAllSessions: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/sessions`, PurgeResultSchema, { method: "DELETE" }),
  codeSummary: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase`, CodeSummarySchema),
  analyzeCode: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase/analyze`, AnalysisStatusSchema, { method: "POST" }),
  /** The overview, or with `path` the inside of a folder; with `view` an older kept diagram of it instead of the newest. */
  architecture: (projectId: string, path: string | null = null, view: string | null = null) => {
    const q = new URLSearchParams({ ...(path !== null ? { path } : {}), ...(view !== null ? { view } : {}) }).toString();
    return request(`/projects/${encodeURIComponent(projectId)}/architecture${q ? `?${q}` : ""}`, ArchitectureStateSchema);
  },
  deleteArchitectureView: (projectId: string, viewId: string) =>
    request(`/projects/${encodeURIComponent(projectId)}/architecture/views/${encodeURIComponent(viewId)}`, z.undefined(), { method: "DELETE" }),
  traces: (projectId: string, viewId: string) => request(`/projects/${encodeURIComponent(projectId)}/architecture/views/${encodeURIComponent(viewId)}/traces`, TraceStateSchema),
  traceFlow: (projectId: string, viewId: string, question: string) =>
    request(`/projects/${encodeURIComponent(projectId)}/architecture/views/${encodeURIComponent(viewId)}/traces`, TraceStateSchema, { method: "POST", body: JSON.stringify({ question }) }),
  deleteTrace: (projectId: string, traceId: string) =>
    request(`/projects/${encodeURIComponent(projectId)}/architecture/traces/${encodeURIComponent(traceId)}`, z.undefined(), { method: "DELETE" }),
  compareArchitecture: (projectId: string, from: string, to: string) =>
    request(`/projects/${encodeURIComponent(projectId)}/architecture/compare?${new URLSearchParams({ from, to })}`, ArchitectureComparisonSchema),
  generateArchitecture: (projectId: string, input: { path: string | null; instructions: string | null }) =>
    request(`/projects/${encodeURIComponent(projectId)}/architecture`, ArchitectureStateSchema, {
      method: "POST",
      body: JSON.stringify({ ...(input.path !== null ? { path: input.path } : {}), ...(input.instructions ? { instructions: input.instructions } : {}) }),
    }),
  codeModules: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase/modules`, ModuleMapSchema),
  componentProfile: (projectId: string, path: string) => request(`/projects/${encodeURIComponent(projectId)}/architecture/profile?${new URLSearchParams({ path })}`, ComponentProfileSchema),
  codeFolder: (projectId: string, path: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase/folder?${new URLSearchParams({ path })}`, FolderListingSchema),
  codeFile: (projectId: string, path: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase/file?${new URLSearchParams({ path })}`, FileDetailSchema),
  codeSymbols: (projectId: string, q: string) => request(`/projects/${encodeURIComponent(projectId)}/codebase/symbols?${new URLSearchParams({ q })}`, SymbolSearchResultSchema),
  changes: (projectId: string) => request(`/projects/${encodeURIComponent(projectId)}/changes`, ChangeAnalysisSchema),

  similarMemories: (projectId: string, input: { title: string; excludeId?: string }) =>
    request(`${memoriesPath(projectId)}/similar`, SimilarMemoriesSchema, { method: "POST", body: JSON.stringify(input) }),
};

const integrationPath = (agent: IntegrationAgent, projectId: string) => `/projects/${encodeURIComponent(projectId)}/integrations/${agent}`;
const memoriesPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/memories`;
const historyPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/intelligence`;
