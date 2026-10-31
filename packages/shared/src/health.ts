import { z } from "zod";

export const HealthSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
  uptimeSeconds: z.number().int().nonnegative(),
  database: z.enum(["ok", "error"]),
});
export type Health = z.infer<typeof HealthSchema>;
