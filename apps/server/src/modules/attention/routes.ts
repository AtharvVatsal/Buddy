import type { FastifyPluginAsync } from "fastify";
import { AttentionKindParamsSchema, DismissAttentionInputSchema, ProjectIdParamsSchema, type AttentionList } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { AttentionService } from "./service";

export interface AttentionRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  attention: AttentionService;
}

/** The Overview's "Needs your attention" list, and dismissing or restoring its items. */
export const attentionRoutes =
  ({ projects, attention }: AttentionRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/projects/:id/attention", async (req): Promise<AttentionList> => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id); // 404 for unknown projects
      return attention.list(id);
    });
    app.post("/projects/:id/attention/dismissals", async (req, reply) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id);
      await attention.dismiss(id, DismissAttentionInputSchema.parse(req.body));
      return reply.code(204).send();
    });
    app.delete("/projects/:id/attention/dismissals/:kind", async (req, reply) => {
      const { id, kind } = AttentionKindParamsSchema.parse(req.params);
      projects.getRootPath(id);
      attention.restore(id, kind);
      return reply.code(204).send();
    });
  };
