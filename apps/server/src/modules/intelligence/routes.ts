import type { FastifyPluginAsync } from "fastify";
import { ProjectIdParamsSchema, UpdateIntelligenceStateSchema, type IntelligenceState } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import type { ProjectService } from "../projects/service";
import type { IntelligenceService } from "./service";

export interface IntelligenceRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  intelligence: IntelligenceService;
  /** Starts (or queues) a collection run. */
  collect: (projectId: string) => void;
  /** Called after a project's switches change: start or stop collecting, and follow its refs or not. */
  onChanged: (projectId: string) => void;
}

export const intelligenceRoutes =
  ({ projects, intelligence, collect, onChanged }: IntelligenceRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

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
