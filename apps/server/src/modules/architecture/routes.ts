import type { FastifyPluginAsync } from "fastify";
import {
  ArchitectureQuerySchema,
  CompareQuerySchema,
  ComponentProfileQuerySchema,
  GenerateArchitectureSchema,
  ProjectIdParamsSchema,
  TraceIdParamsSchema,
  TraceQuestionSchema,
  ViewIdParamsSchema,
  type TraceState, type ArchitectureComparison, type ArchitectureState, type ComponentProfile } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { ArchitectureService } from "./service";
import type { TraceService } from "./traces";

export interface ArchitectureRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  architecture: ArchitectureService;
  traces: TraceService;
}

/**
 * The project's architecture: the overview, or with `path` the inside of a folder. Read a view (checked against the
 * code as it is now), or make a new one.
 */
export const architectureRoutes =
  ({ projects, architecture, traces }: ArchitectureRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    app.get("/projects/:id/architecture", async (req): Promise<ArchitectureState> => {
      const id = projectOf(req.params);
      const { path, view } = ArchitectureQuerySchema.parse(req.query ?? {});
      return architecture.state(id, path ?? null, view ?? null);
    });

    /** The flows traced on one kept diagram, and whether one is being traced. */
    app.get("/projects/:id/architecture/views/:viewId/traces", async (req): Promise<TraceState> => {
      const id = projectOf(req.params);
      return traces.state(id, ViewIdParamsSchema.parse(req.params).viewId);
    });

    /** Starts tracing a flow on the newest diagram of a level (202); GET above follows it. */
    app.post("/projects/:id/architecture/views/:viewId/traces", async (req, reply) => {
      const id = projectOf(req.params);
      const { question } = TraceQuestionSchema.parse(req.body ?? {});
      return reply.code(202).send(await traces.start(id, ViewIdParamsSchema.parse(req.params).viewId, question));
    });

    app.delete("/projects/:id/architecture/traces/:traceId", async (req, reply) => {
      const id = projectOf(req.params);
      traces.remove(id, TraceIdParamsSchema.parse(req.params).traceId);
      return reply.code(204).send();
    });

    /** What changed between two kept diagrams of the same level. */
    app.get("/projects/:id/architecture/compare", async (req): Promise<ArchitectureComparison> => {
      const id = projectOf(req.params);
      const { from, to } = CompareQuerySchema.parse(req.query ?? {});
      return architecture.compare(id, from, to);
    });

    /** Deletes one kept diagram (and what was made from it); the level shows the one before. */
    app.delete("/projects/:id/architecture/views/:viewId", async (req, reply) => {
      const id = projectOf(req.params);
      architecture.removeView(id, ViewIdParamsSchema.parse(req.params).viewId);
      return reply.code(204).send();
    });

    /** What Buddy knows about one component's folder or file, computed from the index, the analysis, History and Memory. */
    app.get("/projects/:id/architecture/profile", async (req): Promise<ComponentProfile> => {
      const id = projectOf(req.params);
      return architecture.profile(id, ComponentProfileQuerySchema.parse(req.query ?? {}).path);
    });

    /**
     * Makes a view: a small folder is drawn by Buddy at once (200); anything else starts the configured model (202),
     * and GET above follows it.
     */
    app.post("/projects/:id/architecture", async (req, reply) => {
      const id = projectOf(req.params);
      const { path, instructions } = GenerateArchitectureSchema.parse(req.body ?? {});
      const { state, background } = await architecture.start(id, { scope: path ?? null, instructions: instructions || null });
      return reply.code(background ? 202 : 200).send(state);
    });
  };
