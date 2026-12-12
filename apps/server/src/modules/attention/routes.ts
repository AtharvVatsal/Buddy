import type { FastifyPluginAsync } from "fastify";
import { ProjectIdParamsSchema, type AttentionList } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { AttentionService } from "./service";

export interface AttentionRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  attention: AttentionService;
}

/** The Overview's "Needs your attention" list. */
export const attentionRoutes =
  ({ projects, attention }: AttentionRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/projects/:id/attention", async (req): Promise<AttentionList> => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id); // 404 for unknown projects
      return attention.list(id);
    });
  };
