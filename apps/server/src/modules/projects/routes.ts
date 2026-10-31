import type { FastifyPluginAsync } from "fastify";
import { CreateProjectInputSchema, ProjectIdParamsSchema } from "@buddy/shared";
import type { GitService } from "../git/service";
import type { CodeQueries } from "../codeintel/graph";
import type { CodeIntelService } from "../codeintel/service";
import type { IndexService } from "../indexing/service";
import type { ProjectService } from "./service";

export interface ProjectRoutesDeps {
  projects: ProjectService;
  git: GitService;
  index: IndexService;
  codeIntel: Pick<CodeIntelService, "cancel">;
  /** Drops cached analysis views of a removed project. */
  codeQueries: Pick<CodeQueries, "forget">;
}

export const projectRoutes =
  ({ projects, git, index, codeIntel, codeQueries }: ProjectRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/projects", async () => projects.list());

    app.post("/projects", async (req, reply) => {
      const input = CreateProjectInputSchema.parse(req.body);
      const project = await projects.create(input);
      // Build the first index in the background; registration must succeed even if indexing can't start.
      try {
        index.start(project.id, "auto");
      } catch (err) {
        req.log.error({ err }, "could not start the initial index");
      }
      return reply.code(201).send(project);
    });

    app.get("/projects/:id", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return projects.get(id);
    });

    app.delete("/projects/:id", async (req, reply) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      index.cancel(id);
      codeIntel.cancel(id);
      projects.remove(id);
      codeQueries.forget(id);
      return reply.code(204).send();
    });

    app.get("/projects/:id/git", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return git.summarize(projects.getRootPath(id));
    });
  };
