import type { FastifyPluginAsync } from "fastify";
import { GenerateArchitectureSchema, ProjectIdParamsSchema, type ArchitectureState } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { ArchitectureService } from "./service";

export interface ArchitectureRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  architecture: ArchitectureService;
}

/** The project's architecture diagram: read it (checked against the code as it is now), or make a new one. */
export const architectureRoutes =
  ({ projects, architecture }: ArchitectureRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    app.get("/projects/:id/architecture", async (req): Promise<ArchitectureState> => architecture.state(projectOf(req.params)));

    /** Starts making a diagram with the configured model; poll GET above to follow it. */
    app.post("/projects/:id/architecture", async (req, reply) => {
      const id = projectOf(req.params);
      const { instructions } = GenerateArchitectureSchema.parse(req.body ?? {});
      return reply.code(202).send(await architecture.start(id, instructions || null));
    });
  };
