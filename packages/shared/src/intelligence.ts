import { z } from "zod";

/**
 * Knowledge collection for one project. `enabled` turns knowledge collection on for the project; `collectionPaused`
 * stops collecting without forgetting anything. Neither switch ever deletes knowledge. AI reasoning is a separate,
 * app-wide switch that belongs with the model provider's settings.
 */
export const IntelligenceStateSchema = z.object({
  enabled: z.boolean(),
  collectionPaused: z.boolean(),
  /** The first time it was enabled for the project, kept when it's turned off and on again. */
  enabledAt: z.string().datetime().nullable(),
});
export type IntelligenceState = z.infer<typeof IntelligenceStateSchema>;

export const UpdateIntelligenceStateSchema = z
  .object({ enabled: z.boolean().optional(), collectionPaused: z.boolean().optional() })
  .strict()
  .refine((v) => v.enabled !== undefined || v.collectionPaused !== undefined, { message: "Nothing to change: give enabled or collectionPaused" });
export type UpdateIntelligenceState = z.infer<typeof UpdateIntelligenceStateSchema>;
