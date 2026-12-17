import type { FastifyPluginAsync } from "fastify";
import { UpdateModelSettingsSchema, type ModelSettings } from "@buddy/shared";
import type { ModelSettingsService } from "./model-settings";

/** The model provider's settings. Browser-only, like the other settings: agents can't reach or change them. */
export const modelProviderRoutes =
  ({ models }: { models: ModelSettingsService }): FastifyPluginAsync =>
  async (app) => {
    app.get("/model-provider", async (): Promise<ModelSettings> => models.get());
    app.put("/model-provider", async (req): Promise<ModelSettings> => models.update(UpdateModelSettingsSchema.parse(req.body ?? {})));
  };
