import type { FastifyPluginAsync } from "fastify";
import { ProjectIdParamsSchema, type AutoReindexStatus, type IndexStatus } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { IndexService } from "./service";

export interface IndexRoutesDeps {
  projects: ProjectService;
  index: IndexService;
  autoReindex: (projectId: string) => AutoReindexStatus;
}

export const indexRoutes =
  ({ projects, index, autoReindex }: IndexRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    /** Starts an index run (or returns the one already running). Poll GET to follow progress. */
    app.post("/projects/:id/index", async (req, reply) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return reply.code(202).send(index.start(id, "manual"));
    });

    app.get("/projects/:id/index", async (req): Promise<IndexStatus> => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id); // 404 for unknown projects
      return { run: index.latest(id), autoReindex: autoReindex(id) };
    });

    app.get("/projects/:id/index/summary", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id);
      return index.summary(id);
    });
  };
