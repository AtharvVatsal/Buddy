import type { FastifyPluginAsync } from "fastify";
import {
  CreateMemoryInputSchema,
  MemoryListQuerySchema,
  MemoryParamsSchema,
  ProjectIdParamsSchema,
  SimilarMemoriesInputSchema,
  UpdateMemoryInputSchema,
  type SimilarMemories,
} from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { MemoryService } from "./service";

export interface MemoryRoutesDeps {
  projects: ProjectService;
  memory: MemoryService;
}

export const memoryRoutes =
  ({ projects, memory }: MemoryRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    /** Every route first proves the project exists (404) so memory ids can never be probed across projects. */
    const projectIdOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id);
      return id;
    };

    app.get("/projects/:id/memories", async (req) => {
      const projectId = projectIdOf(req.params);
      return memory.list(projectId, MemoryListQuerySchema.parse(req.query));
    });

    // Registered before `:memoryId` so these fixed paths are never read as ids.
    app.get("/projects/:id/memories/summary", async (req) => memory.summary(projectIdOf(req.params)));

    app.post("/projects/:id/memories/similar", async (req): Promise<SimilarMemories> => {
      const projectId = projectIdOf(req.params);
      const input = SimilarMemoriesInputSchema.parse(req.body);
      return { matches: memory.similar(projectId, input) };
    });

    app.post("/projects/:id/memories", async (req, reply) => {
      const projectId = projectIdOf(req.params);
      return reply.code(201).send(memory.create(projectId, CreateMemoryInputSchema.parse(req.body)));
    });

    app.get("/projects/:id/memories/:memoryId", async (req) => {
      const { memoryId } = MemoryParamsSchema.parse(req.params);
      return memory.get(projectIdOf(req.params), memoryId);
    });

    app.patch("/projects/:id/memories/:memoryId", async (req) => {
      const { memoryId } = MemoryParamsSchema.parse(req.params);
      const projectId = projectIdOf(req.params);
      return memory.update(projectId, memoryId, UpdateMemoryInputSchema.parse(req.body));
    });

    app.delete("/projects/:id/memories/:memoryId", async (req, reply) => {
      const { memoryId } = MemoryParamsSchema.parse(req.params);
      memory.remove(projectIdOf(req.params), memoryId);
      return reply.code(204).send();
    });
  };
