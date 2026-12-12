import type { FastifyPluginAsync } from "fastify";
import { ApplyDocSuggestionsSchema, ProjectIdParamsSchema, type ApplyDocSuggestionsResult, type DocSuggestionPreview } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { DocSuggestionService } from "./doc-suggestions";

export interface DocSuggestionRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  suggestions: DocSuggestionService;
}

/** Note suggestions from the project's own docs. A separate path from `/memories/:memoryId`, so it can't collide. */
export const docSuggestionRoutes =
  ({ projects, suggestions }: DocSuggestionRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    app.get("/projects/:id/doc-suggestions", async (req): Promise<DocSuggestionPreview> => suggestions.preview(projectOf(req.params)));

    app.post("/projects/:id/doc-suggestions", async (req, reply): Promise<ApplyDocSuggestionsResult> => {
      const id = projectOf(req.params);
      const { keys } = ApplyDocSuggestionsSchema.parse(req.body ?? {});
      return reply.code(201).send(await suggestions.apply(id, keys));
    });
  };
