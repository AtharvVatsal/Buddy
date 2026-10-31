import type { FastifyPluginAsync } from "fastify";
import { CreateProjectInputSchema, ProjectIdParamsSchema } from "@buddy/shared";
import type { GitService } from "../git/service";
import type { ProjectService } from "./service";

export interface ProjectRoutesDeps {
  projects: ProjectService;
  git: GitService;
}

export const projectRoutes =
  ({ projects, git }: ProjectRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/projects", async () => projects.list());

    app.post("/projects", async (req, reply) => {
      const input = CreateProjectInputSchema.parse(req.body);
      const project = await projects.create(input);
      return reply.code(201).send(project);
    });

    app.get("/projects/:id", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return projects.get(id);
    });

    app.delete("/projects/:id", async (req, reply) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.remove(id);
      return reply.code(204).send();
    });

    app.get("/projects/:id/git", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return git.summarize(projects.getRootPath(id));
    });
  };
