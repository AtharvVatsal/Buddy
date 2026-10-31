import type { FastifyPluginAsync } from "fastify";
import { ProjectIdParamsSchema, SessionDetailQuerySchema, SessionListQuerySchema, SessionParamsSchema, type PurgeResult, type SessionDetail, type SessionList } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { SessionService } from "./service";

/** Browser-facing, read-only (plus delete) views of recorded agent sessions. Ingest lives under /api/agent. */
export const sessionRoutes =
  ({ projects, sessions }: { projects: ProjectService; sessions: SessionService }): FastifyPluginAsync =>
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
      return sessions.detail(id, sessionId, limit);
    });

    /** Deletes every recorded session of the project. The UI asks for confirmation first. */
    app.delete("/projects/:id/sessions", async (req): Promise<PurgeResult> => ({ deletedSessions: sessions.removeAll(projectOf(req.params)) }));

    app.delete("/projects/:id/sessions/:sessionId", async (req, reply) => {
      const { sessionId } = SessionParamsSchema.parse(req.params);
      sessions.remove(projectOf(req.params), sessionId);
      return reply.code(204).send();
    });
  };
