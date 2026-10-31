import type { FastifyPluginAsync } from "fastify";
import { ConfirmedScopeBodySchema, ProjectIdParamsSchema, ScopeBodySchema, type ConnectPlan, type ConnectResult, type IntegrationAgent, type IntegrationScope, type IntegrationStatus, type Verification } from "@buddy/shared";
import type { ProjectService } from "../projects/service";

/** What every agent's connect wizard offers. */
export interface AgentWizard {
  status(projectId: string): Promise<IntegrationStatus>;
  plan(projectId: string, scope: IntegrationScope): Promise<ConnectPlan>;
  connect(projectId: string, scope: IntegrationScope): Promise<ConnectResult>;
  disconnect(projectId: string, scope: IntegrationScope): Promise<ConnectResult>;
  verify(projectId: string): Promise<Verification>;
}

/**
 * Browser-facing wizard endpoints. They change files outside Buddy, so they are never reachable by agents
 * (they live outside /api/agent), mutating calls need an explicit `confirm`, and no path or command is ever
 * taken from the request: the targets are computed from the registered project and Buddy's own install.
 */
export const integrationRoutes =
  ({ projects, agents }: { projects: Pick<ProjectService, "getRootPath">; agents: Record<IntegrationAgent, AgentWizard> }): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id);
      return id;
    };

    for (const [name, wizard] of Object.entries(agents)) {
      const base = `/projects/:id/integrations/${name}`;
      app.get(base, async (req): Promise<IntegrationStatus> => wizard.status(projectOf(req.params)));
      app.post(`${base}/preview`, async (req): Promise<ConnectPlan> => wizard.plan(projectOf(req.params), ScopeBodySchema.parse(req.body).scope));
      app.post(`${base}/connect`, async (req): Promise<ConnectResult> => wizard.connect(projectOf(req.params), ConfirmedScopeBodySchema.parse(req.body).scope));
      app.post(`${base}/disconnect`, async (req): Promise<ConnectResult> => wizard.disconnect(projectOf(req.params), ConfirmedScopeBodySchema.parse(req.body).scope));
      app.post(`${base}/verify`, async (req): Promise<Verification> => wizard.verify(projectOf(req.params)));
    }
  };
