import { existsSync } from "node:fs";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import type { DatabaseHandle } from "@buddy/database";
import type { ApiError } from "@buddy/shared";
import type { Config } from "./config";
import { AppError } from "./lib/errors";
import { assertLocalRequest } from "./lib/local-guard";
import { healthRoutes } from "./modules/health/routes";
import { GitService } from "./modules/git/service";
import { indexRoutes } from "./modules/indexing/routes";
import { agentRoutes } from "./modules/agent/routes";
import { authorizeAgentRequest, isAgentPath } from "./modules/agent/token";
import { ContextService } from "./modules/context/builder";
import { BriefingService } from "./modules/context/briefing";
import { DeliveryService } from "./modules/context/deliveries";
import { contextPreviewRoutes } from "./modules/context/routes";
import { ChangeService } from "./modules/codeintel/changes";
import { AttentionService } from "./modules/attention/service";
import { attentionRoutes } from "./modules/attention/routes";
import { DismissalStore } from "./modules/attention/dismissals";
import { IntelligenceService } from "./modules/intelligence/service";
import { intelligenceRoutes } from "./modules/intelligence/routes";
import { HistoryIngestService } from "./modules/intelligence/ingest";
import { RefWatcher } from "./modules/intelligence/ref-watcher";
import { KnowledgeQueries } from "./modules/intelligence/queries";
import { modelProviderRoutes } from "./modules/intelligence/model-routes";
import { ModelSettingsService } from "./modules/intelligence/model-settings";
import { DataControlsService } from "./modules/intelligence/data-controls";
import { AskService } from "./modules/intelligence/ask";
import { ConversationService } from "./modules/intelligence/conversations";
import { recordStaleness } from "./modules/intelligence/staleness";
import { EvidenceCollector } from "./modules/intelligence/context-evidence";
import { architectureRoutes } from "./modules/architecture/routes";
import { ArchitectureService } from "./modules/architecture/service";
import { TraceService } from "./modules/architecture/traces";
import { CodeQueries } from "./modules/codeintel/graph";
import { codeIntelRoutes } from "./modules/codeintel/routes";
import { CodeIntelService } from "./modules/codeintel/service";
import { IndexService } from "./modules/indexing/service";
import { IndexWatcher, type WatchFn } from "./modules/indexing/watcher";
import { settingsRoutes } from "./modules/settings/routes";
import { SettingsService } from "./modules/settings/service";
import { StorageService } from "./modules/storage/service";
import type { RuntimePaths } from "./runtime";
import { createClaudeCli, type ClaudeCli } from "./modules/integrations/claude/cli";
import { ClaudeIntegration } from "./modules/integrations/claude/service";
import { codexHome, createCodexCli, type CodexCli } from "./modules/integrations/codex/cli";
import { CodexIntegration } from "./modules/integrations/codex/service";
import { integrationRoutes } from "./modules/integrations/routes";
import { memoryRoutes } from "./modules/memory/routes";
import { MemoryService } from "./modules/memory/service";
import { DocSuggestionService } from "./modules/memory/doc-suggestions";
import { docSuggestionRoutes } from "./modules/memory/doc-suggestion-routes";
import { sessionRoutes } from "./modules/sessions/routes";
import { SessionService } from "./modules/sessions/service";
import { ProjectService } from "./modules/projects/service";
import { projectRoutes } from "./modules/projects/routes";
import pkg from "../package.json" with { type: "json" };

export interface AppDeps {
  config: Config;
  database: DatabaseHandle;
  /** Shared secret for `/api/agent/*`. Tests pass a fixed value; `main` loads or creates the real one. */
  agentToken: string;
  /** The `claude` command line. Tests substitute a fake so they never touch real Claude Code configuration. */
  claudeCli?: ClaudeCli;
  /** The `codex` command line; likewise replaced in tests. */
  codexCli?: CodexCli;
  /** Where Codex keeps its configuration; defaults to `CODEX_HOME` or ~/.codex. Tests point it at a temp folder. */
  codexConfigDir?: string;
  /** The hook and MCP files Buddy keeps in its data folder; agents are configured to start these. */
  runtime?: RuntimePaths | null;
  /** How project folders are watched for changes; tests pass a fake so nothing re-indexes behind their back. */
  watchFiles?: WatchFn;
  /** Fastify logger option; tests pass `false`, the evaluation script a stream it reads. */
  logger?: boolean | { level: string; stream: NodeJS.WritableStream };
  /** Whether a model endpoint is on this machine; tests replace the address check to try the cloud rules. */
  modelLocality?: (endpoint: string) => Promise<{ local: boolean }>;
}

function errorBody(code: ApiError["error"]["code"], message: string): ApiError {
  return { error: { code, message } };
}

export async function createApp({ config, database, agentToken, claudeCli, codexCli, codexConfigDir, runtime, watchFiles, logger = true, modelLocality }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger, bodyLimit: 256 * 1024 });
  const trustedPorts = [config.port, ...config.trustedPorts];

  // Applies to every route, including static files.
  app.addHook("onRequest", async (req) => assertLocalRequest(req, trustedPorts));

  // Everything under /api/agent needs the token, including URLs that match no route.
  app.addHook("onRequest", async (req) => {
    if (isAgentPath(req.url)) authorizeAgentRequest(req, agentToken);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send(errorBody(err.code, err.message));
    }
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return reply.code(400).send(errorBody("validation_error", `${where}${issue?.message ?? "Invalid request"}`));
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      // Fastify's own client errors (bad JSON, wrong content type, body too large…)
      return reply.code(status).send(errorBody("validation_error", "Malformed request"));
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send(errorBody("internal_error", "Something went wrong inside Buddy"));
  });

  const projects = new ProjectService(database.db);
  const git = new GitService();
  const memory = new MemoryService(database.db);
  const context = new ContextService(database.db, memory);
  const settings = new SettingsService(database.db);
  const storage = new StorageService(database, config.dataDir, config.dbFile);
  const sessions = new SessionService(database.db, projects, Date.now, undefined, () => settings.recordSessions);
  const deliveries = new DeliveryService(database.db, () => settings.recordSessions, Date.now, undefined, (err) => app.log.error({ err }, "could not record what was given to an agent"));
  const claude = new ClaudeIntegration({
    projects,
    sessions,
    cli: claudeCli ?? createClaudeCli(),
    dataDir: config.dataDir,
    port: config.port,
    claudeConfigDir: process.env.CLAUDE_CONFIG_DIR || undefined,
    runtime,
  });
  const codex = new CodexIntegration({
    projects,
    sessions,
    cli: codexCli ?? createCodexCli(),
    dataDir: config.dataDir,
    port: config.port,
    codexHome: codexConfigDir ?? codexHome(),
    runtime,
  });
  // Recorded sessions older than the chosen retention period are deleted now and every few hours.
  const sweepSessions = () => {
    const days = settings.get().privacy.sessionRetentionDays;
    if (days === null) return;
    try {
      sessions.purgeOlderThan(days);
      deliveries.purgeOlderThan(days);
    } catch (err) {
      app.log.error({ err }, "session retention sweep failed");
    }
  };
  sweepSessions();
  const sweepTimer = setInterval(sweepSessions, 6 * 3600_000);
  sweepTimer.unref();

  const codeIntel = new CodeIntelService(database.db, (id) => projects.getRootPath(id), {
    onError: (err, projectId) => app.log.error({ err, projectId }, "code analysis failed"),
  });
  codeIntel.recoverInterrupted();
  const codeQueries = new CodeQueries(database.db);
  const changes = new ChangeService(database.db, (id) => projects.getRootPath(id), codeQueries);
  const docSuggestions = new DocSuggestionService(memory, (id) => projects.getRootPath(id));
  const attention = new AttentionService({ memory, sessions, changes, dismissals: new DismissalStore(database.db), onError: (source, err) => app.log.error({ err, source }, "could not read a source for the attention list") });
  const index = new IndexService(database.db, (id) => projects.getRootPath(id), {
    onError: (err, projectId) => app.log.error({ err, projectId }, "indexing failed"),
    // a fresh index is the moment to (re)read the code
    onCompleted: (projectId) => void codeIntel.start(projectId),
  });
  index.recoverInterrupted();
  const watcher = new IndexWatcher({
    index,
    projects: () => projects.roots(),
    enabled: () => settings.autoReindex,
    // Buddy's own database lives in the repo in development (.buddy-data); its writes must not trigger runs
    ignoreAbsolute: [config.dataDir],
    ...(watchFiles ? { watch: watchFiles } : {}),
    onError: (projectId, err) => app.log.warn({ err, projectId }, "file watching stopped for a project"),
  });
  watcher.sync();

  // The project knowledge base: collect each opted-in project's Git history now, and again whenever its refs move.
  const intelligence = new IntelligenceService(database.db);
  const knowledge = new KnowledgeQueries(database.db);
  const models = new ModelSettingsService(database.db, config.dataDir, undefined, [config.port, ...config.trustedPorts]);
  const dataControls = new DataControlsService(database.db);
  const conversations = new ConversationService(database.db);
  const ask = new AskService({
    db: database.db,
    models,
    dataControls,
    collector: new EvidenceCollector(database.db, memory, knowledge),
    conversations,
    rootOf: (id) => projects.getRootPath(id),
    nameOf: async (id) => (await projects.get(id)).name,
    hasCollected: (id) => intelligence.hasCollected(id),
    ...(modelLocality ? { locality: modelLocality } : {}),
    log: (entry) => app.log.info(entry, "model request"),
  });
  const architecture = new ArchitectureService({
    db: database.db,
    models,
    dataControls,
    rootOf: (id) => projects.getRootPath(id),
    nameOf: async (id) => (await projects.get(id)).name,
    analysis: (id) => codeIntel.status(id),
    ...(modelLocality ? { locality: modelLocality } : {}),
    log: (entry) => app.log.info(entry, "model request"),
    onError: (projectId, err) => app.log.error({ err, projectId }, "making an architecture diagram failed"),
  });
  // shares the diagrams' model slot: one architecture request per project at a time
  const traces = new TraceService({
    db: database.db,
    models,
    dataControls,
    architecture,
    ...(modelLocality ? { locality: modelLocality } : {}),
    log: (entry) => app.log.info(entry, "model request"),
    onError: (projectId, err) => app.log.error({ err, projectId }, "tracing an architecture flow failed"),
  });
  const history = new HistoryIngestService(database.db, (id) => projects.getRootPath(id), {
    onError: (projectId, err) => app.log.error({ err, projectId }, "collecting the Git history failed"),
    // answers citing what just changed are marked, so lists and later readers see it without recomputing
    onCompleted: (projectId) => recordStaleness(database.db, projectId),
    onStage: (projectId, s) => app.log.info({ event: "history_stage", projectId, ...s }, "history collection stage"),
  });
  history.recoverInterrupted();
  const collecting = new Set(intelligence.collectingProjects());
  const refWatcher = new RefWatcher({
    projects: () => projects.roots().filter((p) => collecting.has(p.id)),
    start: (id) => history.start(id),
    isRunning: (id) => history.isRunning(id),
    ...(watchFiles ? { watch: watchFiles } : {}),
    onError: (projectId, err) => app.log.warn({ err, projectId }, "watching a project's Git refs stopped"),
  });
  const followCollection = (projectId: string) => {
    if (intelligence.isCollecting(projectId)) {
      collecting.add(projectId);
      history.start(projectId);
    } else {
      collecting.delete(projectId);
      history.cancel(projectId);
    }
    refWatcher.sync();
  };
  for (const id of collecting) {
    try {
      history.start(id);
    } catch (err) {
      app.log.error({ err, projectId: id }, "could not start collecting the Git history");
    }
  }
  refWatcher.sync();

  const briefing = new BriefingService({ projects, index, codeIntel, queries: codeQueries, memory, settings });

  // Stop background work before the caller closes the database.
  app.addHook("onClose", async () => {
    clearInterval(sweepTimer);
    watcher.close();
    refWatcher.close();
    await history.shutdown();
    await architecture.shutdown();
    await index.shutdown();
    await codeIntel.shutdown();
  });

  await app.register(
    async (api) => {
      await api.register(healthRoutes(database, pkg.version));
      await api.register(
        projectRoutes({
          projects,
          git,
          index,
          codeIntel,
          codeQueries,
          history,
          onProjectsChanged: () => {
            watcher.sync();
            refWatcher.sync();
          },
        }),
      );
      await api.register(codeIntelRoutes({ projects, codeIntel, queries: codeQueries, changes }));
      await api.register(architectureRoutes({ projects, architecture, traces }));
      await api.register(attentionRoutes({ projects, attention }));
      await api.register(modelProviderRoutes({ models }));
      await api.register(intelligenceRoutes({ projects, intelligence, queries: knowledge, dataControls, ask, conversations, db: database.db, collect: (id) => history.start(id), onChanged: followCollection }));
      await api.register(indexRoutes({ projects, index, autoReindex: (id) => watcher.status(id) }));
      await api.register(memoryRoutes({ projects, memory }));
      await api.register(docSuggestionRoutes({ projects, suggestions: docSuggestions }));
      await api.register(contextPreviewRoutes({ projects, context, briefing }));
      await api.register(sessionRoutes({ projects, sessions, deliveries }));
      await api.register(settingsRoutes({ settings, storage, sessions, deliveries, onSettingsChanged: () => watcher.sync() }));
      await api.register(integrationRoutes({ projects, agents: { claude, codex } }));
      await api.register(agentRoutes({ projects, memory, context, index, git, sessions, queries: codeQueries, changes, briefing, deliveries, architecture }), { prefix: "/agent" });
      api.setNotFoundHandler((_req, reply) => reply.code(404).send(errorBody("not_found", "Unknown API route")));
    },
    { prefix: "/api" },
  );

  if (config.webDistDir && existsSync(join(config.webDistDir, "index.html"))) {
    // Files are looked up on every request (not listed once at startup), so a rebuilt UI is served without a restart.
    await app.register(fastifyStatic, { root: config.webDistDir });
    // Single-page-app fallback for client-side routes such as /sessions. A path that looks like a *file* (has an
    // extension) that doesn't exist is a real 404: answering it with index.html would hand the browser HTML where
    // it asked for JavaScript or CSS, which fails confusingly.
    app.setNotFoundHandler((req, reply) => {
      const path = req.url.split("?")[0] ?? "";
      const looksLikeFile = /\.[A-Za-z0-9]{1,8}$/.test(path);
      if (req.method === "GET" && !path.startsWith("/api/") && !looksLikeFile) return reply.sendFile("index.html");
      return reply.code(404).send(errorBody("not_found", "Not found"));
    });
  }

  return app;
}
