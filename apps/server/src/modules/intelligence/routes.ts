import type { FastifyPluginAsync } from "fastify";
import type { BuddyDb } from "@buddy/database";
import {
  AskQuestionSchema,
  CommitParamsSchema,
  CommitRefsQuerySchema,
  DocAtQuerySchema,
  ConversationParamsSchema,
  InsightParamsSchema,
  ReviewInsightSchema,
  HistoryModuleQuerySchema,
  HistoryPathQuerySchema,
  MemoryCommitsParamsSchema,
  UpdateDataControlsSchema,
  ProjectIdParamsSchema,
  UpdateIntelligenceStateSchema,
  type AskResult,
  type Conversation,
  type ConversationSummary,
  type Insight,
  type ProjectSummary,
  type BranchLine,
  type CommitDetail,
  type CommitRef,
  type HistoryActivity,
  type HistoryFacts,
  type DataControls,
  type DocText,
  type FileHistory,
  type IntelligenceState,
  type KnowledgeDoc,
  type MemoryCommits,
  type MilestoneCandidate,
  type ModuleHistory,
  type ModuleSummary,
} from "@buddy/shared";
import { AppError } from "../../lib/errors";
import type { ProjectService } from "../projects/service";
import type { AskService } from "./ask";
import type { ConversationService } from "./conversations";
import type { DataControlsService } from "./data-controls";
import { readDocAt } from "./docs";
import { historyFacts } from "./facts";
import type { KnowledgeQueries } from "./queries";
import type { IntelligenceService } from "./service";

export interface IntelligenceRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  intelligence: IntelligenceService;
  queries: KnowledgeQueries;
  dataControls: DataControlsService;
  ask: AskService;
  conversations: ConversationService;
  db: BuddyDb;
  /** Starts (or queues) a collection run. */
  collect: (projectId: string) => void;
  /** Called after a project's switches change: start or stop collecting, and follow its refs or not. */
  onChanged: (projectId: string) => void;
}

export const intelligenceRoutes =
  ({ projects, intelligence, queries, dataControls, ask, conversations, db, collect, onChanged }: IntelligenceRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    /** A project with history to answer from: 404 when unknown, 409 before the first completed run. */
    const collectedProject = (params: unknown): string => {
      const id = projectOf(params);
      if (!intelligence.hasCollected(id)) throw AppError.conflict("Knowledge collection hasn't completed a run for this project yet.");
      return id;
    };

    app.get("/projects/:id/intelligence/docs", async (req): Promise<KnowledgeDoc[]> => queries.docs(collectedProject(req.params)));
    app.get("/projects/:id/intelligence/modules", async (req): Promise<ModuleSummary[]> => queries.modules(collectedProject(req.params)));
    app.get("/projects/:id/intelligence/module", async (req): Promise<ModuleHistory> => {
      const id = collectedProject(req.params);
      return queries.moduleHistory(id, HistoryModuleQuerySchema.parse(req.query).module);
    });
    app.get("/projects/:id/intelligence/file", async (req): Promise<FileHistory> => {
      const id = collectedProject(req.params);
      return queries.fileHistory(id, HistoryPathQuerySchema.parse(req.query).path);
    });
    app.get("/projects/:id/intelligence/memories/:memoryId/commits", async (req): Promise<MemoryCommits> => {
      const { memoryId } = MemoryCommitsParamsSchema.parse(req.params);
      return queries.memoryCommits(collectedProject(req.params), memoryId);
    });

    app.get("/projects/:id/intelligence/milestones", async (req): Promise<MilestoneCandidate[]> => queries.milestones(collectedProject(req.params)));
    app.get("/projects/:id/intelligence/branches", async (req): Promise<BranchLine[]> => queries.branchLines(collectedProject(req.params)));
    app.get("/projects/:id/intelligence/activity", async (req): Promise<HistoryActivity> => {
      const id = collectedProject(req.params);
      return queries.activity(id, intelligence.collectedAt(id)!);
    });
    app.get("/projects/:id/intelligence/facts", async (req): Promise<HistoryFacts> => historyFacts(db, collectedProject(req.params)));
    app.get("/projects/:id/intelligence/commit-refs", async (req): Promise<CommitRef[]> => {
      const id = collectedProject(req.params);
      return queries.commitList(id, CommitRefsQuerySchema.parse(req.query).sha);
    });
    app.get("/projects/:id/intelligence/commits/:sha", async (req): Promise<CommitDetail> => {
      const id = collectedProject(req.params);
      return queries.commit(id, CommitParamsSchema.parse(req.params).sha);
    });

    // sends evidence to the configured model: only when the developer asks, and only what the data controls allow
    app.post("/projects/:id/intelligence/ask", async (req): Promise<AskResult> => {
      const id = projectOf(req.params);
      const { question, conversationId } = AskQuestionSchema.parse(req.body ?? {});
      return ask.ask(id, question, conversationId);
    });

    // reads Git (read-only) for a doc version Buddy recorded; nothing is sent anywhere
    app.get("/projects/:id/intelligence/doc", async (req): Promise<DocText> => {
      const id = projectOf(req.params);
      const { path, blob } = DocAtQuerySchema.parse(req.query);
      return readDocAt(db, id, projects.getRootPath(id), path, blob);
    });

    app.get("/projects/:id/intelligence/summary", async (req): Promise<ProjectSummary> => ({ summary: ask.summary(projectOf(req.params)) }));
    app.post("/projects/:id/intelligence/summary", async (req): Promise<Insight> => ask.explain(projectOf(req.params)));

    app.get("/projects/:id/intelligence/conversations", async (req): Promise<ConversationSummary[]> => conversations.list(projectOf(req.params)));
    app.get("/projects/:id/intelligence/conversations/:conversationId", async (req): Promise<Conversation> => {
      const { id, conversationId } = ConversationParamsSchema.parse(req.params);
      return conversations.get(projectOf({ id }), conversationId);
    });
    app.delete("/projects/:id/intelligence/conversations/:conversationId", async (req, reply) => {
      const { id, conversationId } = ConversationParamsSchema.parse(req.params);
      conversations.remove(projectOf({ id }), conversationId);
      return reply.code(204).send();
    });
    app.delete("/projects/:id/intelligence/conversations", async (req, reply) => {
      conversations.removeAll(projectOf(req.params));
      return reply.code(204).send();
    });
    app.put("/projects/:id/intelligence/insights/:insightId/review", async (req): Promise<Insight> => {
      const { id, insightId } = InsightParamsSchema.parse(req.params);
      return conversations.review(projectOf({ id }), insightId, ReviewInsightSchema.parse(req.body ?? {}).status);
    });

    app.get("/projects/:id/intelligence/data-controls", async (req): Promise<DataControls> => dataControls.get(projectOf(req.params)));
    app.put("/projects/:id/intelligence/data-controls", async (req): Promise<DataControls> => {
      const id = projectOf(req.params);
      return dataControls.update(id, UpdateDataControlsSchema.parse(req.body ?? {}));
    });

    app.get("/projects/:id/intelligence", async (req): Promise<IntelligenceState> => intelligence.state(projectOf(req.params)));

    app.put("/projects/:id/intelligence", async (req): Promise<IntelligenceState> => {
      const id = projectOf(req.params);
      const change = UpdateIntelligenceStateSchema.parse(req.body ?? {});
      intelligence.update(id, change);
      onChanged(id);
      return intelligence.state(id);
    });

    app.post("/projects/:id/intelligence/collect", async (req, reply) => {
      const id = projectOf(req.params);
      const s = intelligence.state(id);
      if (!s.enabled) throw AppError.conflict("Turn knowledge collection on for this project first.");
      if (s.collectionPaused) throw AppError.conflict("Knowledge collection is paused for this project. Resume it first.");
      collect(id);
      return reply.code(202).send(intelligence.state(id));
    });
  };
