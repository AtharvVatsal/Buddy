import type { FastifyPluginAsync } from "fastify";
import { CreateProjectInputSchema, ProjectIdParamsSchema, UpdateProjectInputSchema, type ReadmeDraft } from "@buddy/shared";
import { readmeDraft } from "./readme";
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
  /** Stops a removed project's history collection (what it stored goes with the project). */
  history?: { cancel: (projectId: string) => void };
  /** Called after a project is added or removed (the file watcher follows the list). */
  onProjectsChanged?: () => void;
}

export const projectRoutes =
  ({ projects, git, index, codeIntel, codeQueries, history, onProjectsChanged }: ProjectRoutesDeps): FastifyPluginAsync =>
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
      onProjectsChanged?.();
      return reply.code(201).send(project);
    });

    app.get("/projects/:id", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return projects.get(id);
    });

    app.patch("/projects/:id", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return projects.update(id, UpdateProjectInputSchema.parse(req.body));
    });

    /** A suggested description from the README. Read-only; the developer decides whether to save it. */
    app.get("/projects/:id/readme-draft", async (req): Promise<ReadmeDraft> => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return readmeDraft(projects.getRootPath(id));
    });

    app.delete("/projects/:id", async (req, reply) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      index.cancel(id);
      codeIntel.cancel(id);
      history?.cancel(id);
      projects.remove(id);
      codeQueries.forget(id);
      onProjectsChanged?.();
      return reply.code(204).send();
    });

    app.get("/projects/:id/git", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      return git.summarize(projects.getRootPath(id));
    });
  };
