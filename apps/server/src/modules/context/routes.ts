import type { FastifyPluginAsync } from "fastify";
import { ContextRequestSchema, ProjectIdParamsSchema } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { ContextService } from "./builder";

/**
 * Browser-side preview of a context pack: the same builder agents use, so the developer can see exactly what
 * Buddy would hand an agent for a task. Read-only; it records nothing.
 */
export const contextPreviewRoutes =
  ({ projects, context }: { projects: ProjectService; context: ContextService }): FastifyPluginAsync =>
  async (app) => {
    app.post("/projects/:id/context", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id);
      return context.build(id, ContextRequestSchema.parse(req.body));
    });
  };
