import type { FastifyPluginAsync } from "fastify";
import { ProjectIdParamsSchema, UpdateIntelligenceStateSchema, type IntelligenceState } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { IntelligenceService } from "./service";

export interface IntelligenceRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  intelligence: IntelligenceService;
}

export const intelligenceRoutes =
  ({ projects, intelligence }: IntelligenceRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    app.get("/projects/:id/intelligence", async (req): Promise<IntelligenceState> => intelligence.state(projectOf(req.params)));

    app.put("/projects/:id/intelligence", async (req): Promise<IntelligenceState> => {
      const id = projectOf(req.params);
      return intelligence.update(id, UpdateIntelligenceStateSchema.parse(req.body ?? {}));
    });
  };
