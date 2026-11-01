import type { FastifyPluginAsync } from "fastify";
import {
  DeliverySummaryQuerySchema,
  ProjectIdParamsSchema,
  SessionDetailQuerySchema,
  SessionListQuerySchema,
  SessionParamsSchema,
  type DeliverySummary,
  type PurgeResult,
  type SessionDetail,
  type SessionList,
} from "@buddy/shared";
import type { DeliveryService } from "../context/deliveries";
import type { ProjectService } from "../projects/service";
import type { SessionService } from "./service";

/** Browser-facing, read-only (plus delete) views of recorded agent sessions. Ingest lives under /api/agent. */
export const sessionRoutes =
  ({ projects, sessions, deliveries }: { projects: ProjectService; sessions: SessionService; deliveries: DeliveryService }): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id);
      return id;
    };

    app.get("/projects/:id/sessions", async (req): Promise<SessionList> => {
      const id = projectOf(req.params);
      const { limit } = SessionListQuerySchema.parse(req.query);
      return { sessions: sessions.list(id, limit) };
    });

    app.get("/projects/:id/sessions/:sessionId", async (req): Promise<SessionDetail> => {
      const { sessionId } = SessionParamsSchema.parse(req.params);
      const id = projectOf(req.params);
      const { limit } = SessionDetailQuerySchema.parse(req.query);
      const detail = sessions.detail(id, sessionId, limit);
      const who = sessions.identity(id, sessionId);
      return { ...detail, deliveries: who ? deliveries.forSession(id, who.agent, who.externalId) : [] };
    });

    /** How much reviewed knowledge reached agents recently, for the Overview. */
    app.get("/projects/:id/deliveries/summary", async (req): Promise<DeliverySummary> => {
      const id = projectOf(req.params);
      return deliveries.summary(id, DeliverySummaryQuerySchema.parse(req.query).days ?? 7);
    });

    /** Deletes every recorded session of the project, and the record of what they were given. The UI asks first. */
    app.delete("/projects/:id/sessions", async (req): Promise<PurgeResult> => {
      const id = projectOf(req.params);
      deliveries.removeAll(id);
      return { deletedSessions: sessions.removeAll(id) };
    });

    app.delete("/projects/:id/sessions/:sessionId", async (req, reply) => {
      const { sessionId } = SessionParamsSchema.parse(req.params);
      const id = projectOf(req.params);
      const who = sessions.remove(id, sessionId);
      deliveries.removeForSession(id, who.agent, who.externalId);
      return reply.code(204).send();
    });
  };
