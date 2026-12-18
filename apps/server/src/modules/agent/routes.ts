import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  AGENT_ID_HEADER,
  AGENT_SESSION_HEADER,
  AGENT_SESSION_PATTERN,
  BriefingQuerySchema,
  type DeliveryChannel,
  AgentDecisionsQuerySchema,
  AgentIdSchema,
  AgentSearchQuerySchema,
  ArchitectureLevelQuerySchema,
  ContextRequestSchema,
  FilePathQuerySchema,
  ImpactQuerySchema,
  IngestRequestSchema,
  SymbolSearchQuerySchema,
  type IngestResult,
  ProjectIdParamsSchema,
  RememberInputSchema,
  ResolveQuerySchema,
  type AgentBriefing,
  type AgentMemory,
  type AgentMemoryList,
  type AgentOverview,
  type ArchitectureState,
  type ChangeAnalysis,
  type FileDetail,
  type SymbolSearchResult,
  type Memory,
  type MemoryCategory,
  type RememberResult,
  type ResolvedProject,
} from "@buddy/shared";
import { AppError } from "../../lib/errors";
import type { ChangeService } from "../codeintel/changes";
import type { CodeQueries } from "../codeintel/graph";
import type { ArchitectureService } from "../architecture/service";
import type { BriefingService } from "../context/briefing";
import type { DeliveryService } from "../context/deliveries";
import { AGENT_VISIBLE, type ContextService } from "../context/builder";
import type { GitService } from "../git/service";
import type { IndexService } from "../indexing/service";
import type { MemoryService } from "../memory/service";
import type { ProjectService } from "../projects/service";
import type { SessionService } from "../sessions/service";

export interface AgentRoutesDeps {
  projects: ProjectService;
  memory: MemoryService;
  context: ContextService;
  index: IndexService;
  git: GitService;
  sessions: SessionService;
  queries: CodeQueries;
  changes: ChangeService;
  briefing: Pick<BriefingService, "forFolder">;
  deliveries: Pick<DeliveryService, "record">;
  architecture: Pick<ArchitectureService, "state">;
}

const AGENT_CONTENT_CAP = 1500;

function toAgentMemory(m: Memory): AgentMemory {
  const truncated = m.content.length > AGENT_CONTENT_CAP;
  return {
    id: m.id,
    category: m.category,
    title: m.title,
    content: truncated ? `${m.content.slice(0, AGENT_CONTENT_CAP).trimEnd()}…` : m.content,
    contentTruncated: truncated,
    reason: m.reason,
    status: m.status,
    pinned: m.pinned,
    recordedBy: m.sourceAgent,
    updatedAt: m.updatedAt,
    relatedFiles: m.relatedFiles,
    missingFiles: m.missingFiles,
  };
}

/**
 * `/api/agent/*` — the surface used by local agent tooling (the MCP server). Narrower than the browser API on
 * purpose: agents can read *reviewed* project knowledge and *suggest* memories; they cannot edit, delete,
 * pin, verify or see anything unreviewed. Authorisation is enforced by the app-wide hook in `app.ts`.
 */
export const agentRoutes =
  ({ projects, memory, context, index, git, sessions, queries, changes, briefing, deliveries, architecture }: AgentRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    /** Records which notes went to which agent session. Only ids and the channel: never what was asked. */
    const deliver = (req: FastifyRequest, projectId: string, channel: DeliveryChannel, memoryIds: string[]) => {
      const agent = AgentIdSchema.safeParse(headerValue(req, AGENT_ID_HEADER));
      const session = headerValue(req, AGENT_SESSION_HEADER);
      deliveries.record({ projectId, agent: agent.success ? agent.data : "agent", sessionId: session && AGENT_SESSION_PATTERN.test(session) ? session : null, channel, memoryIds });
    };

    /**
     * Activity events from hook scripts. The schema is the allowlist: unknown fields are dropped, and there is
     * no field that could carry a prompt, command text, output or file content. Events from folders that are
     * not Buddy projects are counted as ignored and not stored.
     */
    app.post("/events", async (req): Promise<IngestResult> => sessions.ingest(IngestRequestSchema.parse(req.body).events));

    /** "Would an event from this folder be recorded?" Used by the connect wizard's verification. Stores nothing. */
    app.get("/ping", async (req) => {
      const { path } = ResolveQuerySchema.parse(req.query);
      const project = await projects.findContaining(path);
      return { ok: true, project: project ? { name: project.name } : null };
    });

    /**
     * The session-start briefing for the project containing `path`, as the hook prints it for the agent. `text` is
     * null for a folder that isn't a Buddy project, when briefings are switched off, or when there is nothing to say.
     */
    app.get("/briefing", async (req): Promise<AgentBriefing> => {
      const { path, agent, session } = BriefingQuerySchema.parse(req.query);
      const given = await briefing.forFolder(path);
      if (!given) return { text: null };
      deliveries.record({ projectId: given.projectId, agent: agent ?? "agent", sessionId: session ?? null, channel: "briefing", memoryIds: given.noteIds });
      return { text: given.text };
    });

    app.get("/resolve", async (req): Promise<ResolvedProject> => {
      const { path } = ResolveQuerySchema.parse(req.query);
      const project = await projects.findContaining(path);
      if (!project) throw AppError.notFound("No registered Buddy project contains this folder");
      return { project };
    });

    /**
     * The stored architecture overview, or with `path` the inside of a folder, checked against the code as it is now.
     * Never makes one: that is the developer's call.
     */
    app.get("/projects/:id/architecture", async (req): Promise<ArchitectureState> => {
      const id = projectOf(req.params);
      return architecture.state(id, ArchitectureLevelQuerySchema.parse(req.query ?? {}).path ?? null);
    });

    app.get("/projects/:id/overview", async (req): Promise<AgentOverview> => {
      const id = projectOf(req.params);
      const project = await projects.get(id);
      const summary = index.summary(id);
      const gitSummary = await git.summarize(project.rootPath);

      const visible = memory.list(id, { ...AGENT_VISIBLE, limit: 500 });
      const byCategory = Object.fromEntries(
        ["architecture", "decision", "convention", "debugging_lesson", "known_issue", "restriction"].map((c) => [c, 0]),
      ) as Record<MemoryCategory, number>;
      for (const m of visible) if (m.status === "active") byCategory[m.category]++;

      return {
        project: { name: project.name, rootPath: project.rootPath },
        git:
          gitSummary.state === "ok"
            ? {
                branch: gitSummary.branch,
                uncommittedFiles: gitSummary.changes.staged + gitSummary.changes.unstaged + gitSummary.changes.untracked + gitSummary.changes.conflicted,
              }
            : null,
        index: {
          indexedAt: summary.indexedAt,
          fileCount: summary.fileCount,
          totalLines: summary.totalLines,
          testFileCount: summary.testFileCount,
          languages: summary.languages.slice(0, 6),
          notableFiles: summary.notableFiles.slice(0, 10),
        },
        memory: {
          active: visible.filter((m) => m.status === "active").length,
          outdated: visible.filter((m) => m.status === "outdated").length,
          byCategory,
          unreviewedHidden: memory.unreviewedCount(id),
        },
      };
    });

    app.get("/projects/:id/memories/search", async (req): Promise<AgentMemoryList> => {
      const id = projectOf(req.params);
      const { q, category, limit } = AgentSearchQuerySchema.parse(req.query);
      const { memories, relaxed } = memory.searchWithFallback(id, q, { ...AGENT_VISIBLE, ...(category ? { category } : {}) }, limit ?? 8);
      deliver(req, id, "search", memories.map((m) => m.id));
      return { memories: memories.map(toAgentMemory), unreviewedHidden: memory.unreviewedCount(id), relaxed, notShown: 0 };
    });

    app.get("/projects/:id/decisions", async (req): Promise<AgentMemoryList> => {
      const id = projectOf(req.params);
      const { topic, limit } = AgentDecisionsQuerySchema.parse(req.query);
      const filters = { ...AGENT_VISIBLE, categories: ["decision", "restriction"] as MemoryCategory[] };
      const wanted = limit ?? 15;
      const { memories, relaxed } = topic ? memory.searchWithFallback(id, topic, filters, wanted) : { memories: memory.list(id, { ...filters, limit: wanted }), relaxed: false };
      // Restrictions first: they are the things an agent must not do.
      const ordered = [...memories].sort((a, b) => Number(b.category === "restriction") - Number(a.category === "restriction"));
      // A topic must never make it look as if nothing exists: say how many decisions it left out.
      const notShown = topic ? Math.max(0, memory.list(id, { ...filters, limit: 500 }).length - memories.length) : 0;
      deliver(req, id, "decisions", ordered.map((m) => m.id));
      return { memories: ordered.map(toAgentMemory), unreviewedHidden: memory.unreviewedCount(id), relaxed, notShown };
    });

    /** What a file contains, what uses it and which tests belong to it. Trimmed: an agent needs the shape, not the whole table. */
    app.get("/projects/:id/code/related", async (req): Promise<FileDetail> => {
      const id = projectOf(req.params);
      const d = queries.fileDetail(id, FilePathQuerySchema.parse(req.query).path);
      return { ...d, symbols: d.symbols.slice(0, 60), imports: d.imports.slice(0, 60), usedBy: d.usedBy.slice(0, 40), relatedTests: d.relatedTests.slice(0, 20) };
    });

    app.get("/projects/:id/code/symbols", async (req): Promise<SymbolSearchResult> => {
      const id = projectOf(req.params);
      const { q, limit } = SymbolSearchQuerySchema.parse(req.query);
      return queries.findSymbols(id, q, Math.min(limit ?? 15, 30));
    });

    /** Impact of the named files, or of the working tree's uncommitted changes. Only reviewed notes are included. */
    app.post("/projects/:id/code/impact", async (req): Promise<ChangeAnalysis> => {
      const id = projectOf(req.params);
      const { paths } = ImpactQuerySchema.parse(req.body ?? {});
      const result = await changes.analyze(id, { forAgent: true, ...(paths?.length ? { explicitPaths: paths } : {}) });
      // an impact question isn't a request for notes: record it only when notes came with the answer
      const given = [...new Set([...result.memories.map((m) => m.id), ...result.decisionChecks.map((d) => d.id)])];
      if (given.length > 0) deliver(req, id, "impact", given);
      return { ...result, changed: result.changed.slice(0, 60), affected: result.affected.slice(0, 80), relatedTests: result.relatedTests.slice(0, 40) };
    });

    app.post("/projects/:id/context", async (req) => {
      const id = projectOf(req.params);
      const pack = context.build(id, ContextRequestSchema.parse(req.body));
      deliver(req, id, "context", pack.items.map((i) => i.memoryId));
      return pack;
    });

    app.post("/projects/:id/memories", async (req, reply): Promise<RememberResult> => {
      const id = projectOf(req.params);
      const input = RememberInputSchema.parse(req.body);
      const agent = AgentIdSchema.parse(headerValue(req, AGENT_ID_HEADER) ?? "agent");
      const rawSession = headerValue(req, AGENT_SESSION_HEADER);
      const session = rawSession && AGENT_SESSION_PATTERN.test(rawSession) ? rawSession : null;

      // An agent re-saving something already known must not create noise; the developer's copy wins.
      const [duplicate] = memory.similar(id, { title: input.title }).filter((m) => m.exact);
      if (duplicate) {
        reply.code(200);
        const m = duplicate.memory;
        return { created: false, memory: { id: m.id, title: m.title, category: m.category, status: m.status }, awaitingReview: !m.verified };
      }

      // Always unreviewed: it is invisible to agents until the developer approves it in Buddy.
      const created = memory.create(id, input, { agent, session, verified: false });
      reply.code(201);
      return { created: true, memory: { id: created.id, title: created.title, category: created.category, status: created.status }, awaitingReview: true };
    });
  };

function headerValue(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}
