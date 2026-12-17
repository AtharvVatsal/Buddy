import type { FastifyPluginAsync } from "fastify";
import { FilePathQuerySchema, ProjectIdParamsSchema, SymbolSearchQuerySchema, type ChangeAnalysis, type CodeSummary, type FileDetail, type FolderListing, type ModuleMap, type SymbolSearchResult } from "@buddy/shared";
import type { ProjectService } from "../projects/service";
import type { ChangeService } from "./changes";
import type { CodeQueries } from "./graph";
import type { CodeIntelService } from "./service";

export interface CodeIntelRoutesDeps {
  projects: Pick<ProjectService, "getRootPath">;
  codeIntel: CodeIntelService;
  queries: CodeQueries;
  changes: ChangeService;
}

/** Browser-facing code intelligence: the analysis run, the module map, file details and symbol search. */
export const codeIntelRoutes =
  ({ projects, codeIntel, queries, changes }: CodeIntelRoutesDeps): FastifyPluginAsync =>
  async (app) => {
    const projectOf = (params: unknown): string => {
      const { id } = ProjectIdParamsSchema.parse(params);
      projects.getRootPath(id); // 404 for unknown projects
      return id;
    };

    app.get("/projects/:id/codebase", async (req): Promise<CodeSummary> => codeIntel.summary(projectOf(req.params)));

    /** Starts an analysis (or returns the one running). Poll GET above to follow it. */
    app.post("/projects/:id/codebase/analyze", async (req, reply) => reply.code(202).send(codeIntel.start(projectOf(req.params))));

    app.get("/projects/:id/codebase/modules", async (req): Promise<ModuleMap> => queries.moduleMap(projectOf(req.params)));

    app.get("/projects/:id/codebase/file", async (req): Promise<FileDetail> => {
      const id = projectOf(req.params);
      return queries.fileDetail(id, FilePathQuerySchema.parse(req.query).path);
    });

    /** The indexed files under one folder. */
    app.get("/projects/:id/codebase/folder", async (req): Promise<FolderListing> => {
      const id = projectOf(req.params);
      return queries.folder(id, FilePathQuerySchema.parse(req.query).path);
    });

    app.get("/projects/:id/codebase/symbols", async (req): Promise<SymbolSearchResult> => {
      const id = projectOf(req.params);
      const { q, limit } = SymbolSearchQuerySchema.parse(req.query);
      return queries.findSymbols(id, q, limit);
    });
  
    /** What the working tree's uncommitted changes could affect, with the reasons behind the attention score. */
    app.get("/projects/:id/changes", async (req): Promise<ChangeAnalysis> => changes.analyze(projectOf(req.params)));
  };
