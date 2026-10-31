import type { FastifyPluginAsync } from "fastify";
import { ConfirmedScopeBodySchema, ProjectIdParamsSchema, ScopeBodySchema, type ClaudeStatus, type ConnectPlan, type ConnectResult, type Verification } from "@buddy/shared";
import type { ProjectService } from "../../projects/service";
import type { ClaudeIntegration } from "./service";

/**
 * Browser-facing wizard endpoints. They change files outside Buddy, so they are never reachable by agents
 * (they live outside /api/agent), mutating calls need an explicit `confirm`, and no path or command is ever
 * taken from the request: the targets are computed from the registered project and Buddy's own install.
 */
export const claudeIntegrationRoutes =
  ({ projects, claude }: { projects: Pick<ProjectService, "getRootPath">; claude: ClaudeIntegration }): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id);
      return id;
    };

    app.get("/projects/:id/integrations/claude", async (req): Promise<ClaudeStatus> => claude.status(projectOf(req.params)));

    app.post("/projects/:id/integrations/claude/preview", async (req): Promise<ConnectPlan> => {
      const id = projectOf(req.params);
      return claude.plan(id, ScopeBodySchema.parse(req.body).scope);
    });

    app.post("/projects/:id/integrations/claude/connect", async (req): Promise<ConnectResult> => {
      const id = projectOf(req.params);
      return claude.connect(id, ConfirmedScopeBodySchema.parse(req.body).scope);
    });

    app.post("/projects/:id/integrations/claude/disconnect", async (req): Promise<ConnectResult> => {
      const id = projectOf(req.params);
      return claude.disconnect(id, ConfirmedScopeBodySchema.parse(req.body).scope);
    });

    app.post("/projects/:id/integrations/claude/verify", async (req): Promise<Verification> => claude.verify(projectOf(req.params)));
  };
