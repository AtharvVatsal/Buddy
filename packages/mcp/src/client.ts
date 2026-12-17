import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  AGENT_ID_HEADER,
  AGENT_ID_PATTERN,
  AGENT_SESSION_HEADER,
  AgentMemoryListSchema,
  AgentOverviewSchema,
  ArchitectureStateSchema,
  ApiErrorSchema,
  ChangeAnalysisSchema,
  ContextPackSchema,
  FileDetailSchema,
  RememberResultSchema,
  ResolvedProjectSchema,
  SymbolSearchResultSchema,
  type AgentMemoryList,
  type AgentOverview,
  type ArchitectureState,
  type ChangeAnalysis,
  type ContextPack,
  type ContextRequest,
  type FileDetail,
  type RememberInput,
  type RememberResult,
  type ResolvedProject,
  type SymbolSearchResult,
} from "@buddy/shared";

export const DEFAULT_PORT = 47321;
const TOKEN_FILE_NAME = "agent-token";

/**
 * Where Buddy keeps its data. MUST match `defaultDataDir` in `apps/server/src/config.ts`
 * (a server test compares the two so they cannot drift).
 */
export function defaultDataDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Buddy");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Buddy");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "buddy");
}

/** Why a call failed, in terms the agent (and the developer reading its output) can act on. */
export type Failure =
  | { kind: "unreachable"; message: string }
  | { kind: "unauthorized"; message: string }
  | { kind: "not_registered"; message: string }
  | { kind: "rejected"; message: string }
  | { kind: "error"; message: string };

export type Result<T> = { ok: true; data: T } | ({ ok: false } & Failure);

export interface ClientOptions {
  /** e.g. http://127.0.0.1:47321 */
  baseUrl: string;
  /** Reads the current token each time, so a regenerated token is picked up without restarting. */
  getToken: () => string | null;
  /**
   * Who writes are attributed to. When set it is final (the developer or the connect wizard pinned it, e.g. to
   * "codex"); when omitted, the MCP client's own announced name is used once it introduces itself (`setAgentId`).
   */
  agentId?: string;
  sessionId: string;
  timeoutMs?: number;
}

const fail = <T>(f: Failure): Result<T> => ({ ok: false, ...f });

export function tokenFromFile(dataDir: string): string | null {
  try {
    const token = readFileSync(join(dataDir, TOKEN_FILE_NAME), "utf8").trim();
    return /^[0-9a-f]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** Thin, fail-safe HTTP client for Buddy's `/api/agent/*`. It never throws: every outcome is a `Result`. */
export class BuddyClient {
  private agentId: string;
  private readonly agentPinned: boolean;

  constructor(private readonly options: ClientOptions) {
    this.agentId = options.agentId ?? "agent";
    this.agentPinned = options.agentId !== undefined;
  }

  /** Called once the MCP client has identified itself, e.g. "claude-code". Sanitised to Buddy's id format. */
  setAgentId(name: string | undefined): void {
    if (this.agentPinned) return;
    const id = (name ?? "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 40);
    if (AGENT_ID_PATTERN.test(id)) this.agentId = id;
  }

  resolve(path: string): Promise<Result<ResolvedProject>> {
    return this.request(`/resolve?path=${encodeURIComponent(path)}`, ResolvedProjectSchema, { notFound: "not_registered" });
  }

  overview(projectId: string): Promise<Result<AgentOverview>> {
    return this.request(`/projects/${enc(projectId)}/overview`, AgentOverviewSchema);
  }

  /** The overview, or with `path` the inside of a folder. */
  architecture(projectId: string, path?: string): Promise<Result<ArchitectureState>> {
    const query = path === undefined ? "" : `?${new URLSearchParams({ path }).toString()}`;
    return this.request(`/projects/${enc(projectId)}/architecture${query}`, ArchitectureStateSchema);
  }

  search(projectId: string, query: { q: string; category?: string | undefined; limit?: number | undefined }): Promise<Result<AgentMemoryList>> {
    const params = new URLSearchParams({ q: query.q });
    if (query.category) params.set("category", query.category);
    if (query.limit) params.set("limit", String(query.limit));
    return this.request(`/projects/${enc(projectId)}/memories/search?${params}`, AgentMemoryListSchema);
  }

  decisions(projectId: string, topic?: string): Promise<Result<AgentMemoryList>> {
    const params = new URLSearchParams();
    if (topic) params.set("topic", topic);
    return this.request(`/projects/${enc(projectId)}/decisions?${params}`, AgentMemoryListSchema);
  }

  context(projectId: string, request: ContextRequest): Promise<Result<ContextPack>> {
    return this.request(`/projects/${enc(projectId)}/context`, ContextPackSchema, { method: "POST", body: request });
  }

  relatedFiles(projectId: string, path: string): Promise<Result<FileDetail>> {
    return this.request(`/projects/${enc(projectId)}/code/related?${new URLSearchParams({ path })}`, FileDetailSchema);
  }

  findSymbols(projectId: string, q: string, limit?: number): Promise<Result<SymbolSearchResult>> {
    const params = new URLSearchParams({ q });
    if (limit) params.set("limit", String(limit));
    return this.request(`/projects/${enc(projectId)}/code/symbols?${params}`, SymbolSearchResultSchema);
  }

  changeImpact(projectId: string, paths?: string[]): Promise<Result<ChangeAnalysis>> {
    return this.request(`/projects/${enc(projectId)}/code/impact`, ChangeAnalysisSchema, { method: "POST", body: paths?.length ? { paths } : {} });
  }

  remember(projectId: string, input: RememberInput): Promise<Result<RememberResult>> {
    return this.request(`/projects/${enc(projectId)}/memories`, RememberResultSchema, { method: "POST", body: input });
  }

  private async request<S extends z.ZodType>(
    path: string,
    schema: S,
    opts: { method?: "GET" | "POST"; body?: unknown; notFound?: "not_registered" } = {},
  ): Promise<Result<z.output<S>>> {
    const token = this.options.getToken();
    if (!token) {
      return fail({
        kind: "unreachable",
        message: "Buddy has not been started on this computer yet (no access token found), so project memory is not available.",
      });
    }

    let res: Response;
    try {
      res = await fetch(`${this.options.baseUrl}/api/agent${path}`, {
        method: opts.method ?? "GET",
        headers: {
          authorization: `Bearer ${token}`,
          [AGENT_ID_HEADER]: this.agentId,
          [AGENT_SESSION_HEADER]: this.options.sessionId,
          ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5_000),
      });
    } catch {
      return fail({ kind: "unreachable", message: "Buddy is not running, so project memory is not available right now." });
    }

    if (res.status === 401 || res.status === 403) {
      return fail({ kind: "unauthorized", message: "Buddy did not accept this tool's access token. Restart Buddy, or re-add the Buddy MCP server." });
    }
    if (!res.ok) {
      const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => null));
      const message = parsed.success ? parsed.data.error.message : `Buddy answered with an error (HTTP ${res.status}).`;
      if (res.status === 404 && opts.notFound === "not_registered") return fail({ kind: "not_registered", message });
      return fail({ kind: res.status >= 500 ? "error" : "rejected", message });
    }

    const parsed = schema.safeParse(await res.json().catch(() => undefined));
    if (!parsed.success) return fail({ kind: "error", message: "Buddy returned a response this tool does not understand (the versions may not match)." });
    return { ok: true, data: parsed.data };
  }
}

const enc = encodeURIComponent;
