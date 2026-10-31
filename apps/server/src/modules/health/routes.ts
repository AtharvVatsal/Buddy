import type { FastifyPluginAsync } from "fastify";
import type { Health } from "@buddy/shared";
import type { DatabaseHandle } from "@buddy/database";

export const healthRoutes =
  (database: DatabaseHandle, version: string): FastifyPluginAsync =>
  async (app) => {
    app.get("/health", async (): Promise<Health> => ({
      status: "ok",
      version,
      uptimeSeconds: Math.floor(process.uptime()),
      database: database.ping() ? "ok" : "error",
    }));
  };
