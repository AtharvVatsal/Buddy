import type { FastifyPluginAsync } from "fastify";
import { UpdateSettingsSchema, type BackupFile, type Settings, type StorageSummary } from "@buddy/shared";
import type { DeliveryService } from "../context/deliveries";
import type { SessionService } from "../sessions/service";
import type { StorageService } from "../storage/service";
import type { SettingsService } from "./service";

/** Preferences, storage figures and backups. Browser-only: nothing here is reachable by agents. */
export const settingsRoutes =
  ({
    settings,
    storage,
    sessions,
    deliveries,
    onSettingsChanged,
  }: {
    settings: SettingsService;
    storage: StorageService;
    sessions: Pick<SessionService, "purgeOlderThan">;
    deliveries: Pick<DeliveryService, "purgeOlderThan">;
    /** Called after every successful update (the file watcher follows the indexing setting). */
    onSettingsChanged?: () => void;
  }): FastifyPluginAsync =>
  async (app) => {
    app.get("/settings", async (): Promise<Settings> => settings.get());

    app.put("/settings", async (req): Promise<Settings> => {
      const input = UpdateSettingsSchema.parse(req.body);
      const updated = settings.update(input);
      // Choosing a retention period applies it now, not at the next scheduled sweep.
      if (input.privacy && updated.privacy.sessionRetentionDays !== null) {
        sessions.purgeOlderThan(updated.privacy.sessionRetentionDays);
        deliveries.purgeOlderThan(updated.privacy.sessionRetentionDays);
      }
      onSettingsChanged?.();
      return updated;
    });

    app.get("/storage", async (): Promise<StorageSummary> => storage.summary());

    app.post("/storage/backups", async (_req, reply): Promise<BackupFile> => reply.code(201).send(await storage.create()));
  };
