import type { FastifyPluginAsync } from "fastify";
import { ContextRequestSchema, ProjectIdParamsSchema, type BriefingPreview } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { BriefingService } from "./briefing";
import type { ContextService } from "./builder";

/**
 * Browser-side previews of what agents are given: a context pack for a task (the same builder agents use) and the
 * session-start briefing. Read-only; they record nothing.
 */
export const contextPreviewRoutes =
  ({ projects, context, briefing }: { projects: ProjectService; context: ContextService; briefing: Pick<BriefingService, "forProject" | "enabled"> }): FastifyPluginAsync =>
  async (app) => {
    app.post("/projects/:id/context", async (req) => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id);
      return context.build(id, ContextRequestSchema.parse(req.body));
    });

    /** Shown even when briefings are switched off, so the developer can see what turning them on would send. */
    app.get("/projects/:id/briefing", async (req): Promise<BriefingPreview> => {
      const { id } = ProjectIdParamsSchema.parse(req.params);
      projects.getRootPath(id);
      return { enabled: briefing.enabled, text: await briefing.forProject(id) };
    });
  };
