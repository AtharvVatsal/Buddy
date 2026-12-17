import { z } from "zod";

/**
 * Where AI reasoning sends its requests: one endpoint speaking the OpenAI-compatible chat-completions protocol (a
 * local server such as Ollama, or a cloud service). App-wide; off until the developer switches it on. The API key is
 * kept in a file in Buddy's data folder and is only ever reported as set or not.
 */
export const ModelSettingsSchema = z.object({
  enabled: z.boolean(),
  endpoint: z.string().nullable(),
  model: z.string().nullable(),
  timeoutSeconds: z.number().int(),
  keySet: z.boolean(),
  /** How replies are made machine-readable, as the last capability check found; null until a check succeeds. */
  outputMode: z.enum(["json_schema", "json_object"]).nullable(),
  checkedAt: z.string().datetime().nullable(),
});
export type ModelSettings = z.infer<typeof ModelSettingsSchema>;

const EndpointSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) => {
      // scheme, then the host part (where a user name or password would sit before an "@"), then the rest
      const m = /^https?:\/\/([^/\s?#]+)([/?#]\S*)?$/i.exec(v);
      return m !== null && !m[1]!.includes("@");
    },
    { message: "Give an http:// or https:// address without a user name or password in it" },
  );

export const UpdateModelSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    endpoint: EndpointSchema.nullable().optional(),
    model: z.string().trim().min(1).max(200).nullable().optional(),
    timeoutSeconds: z.number().int().min(5).max(600).optional(),
    /** A new key, or null to remove the stored one. Never sent back. */
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(4096)
      .refine((v) => !/[\r\n]/.test(v), { message: "An API key is one line" })
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateModelSettings = z.infer<typeof UpdateModelSettingsSchema>;

/** What a capability check found on the configured endpoint. */
export const ModelCheckSchema = z.object({
  reachable: z.boolean(),
  /** Every address the endpoint resolves to is on this machine. */
  local: z.boolean(),
  models: z.array(z.string()).nullable(),
  modelAvailable: z.boolean().nullable(),
  outputMode: z.enum(["json_schema", "json_object"]).nullable(),
  /** What's missing or worth knowing, in words. Empty when everything works. */
  problems: z.array(z.string()),
});
export type ModelCheck = z.infer<typeof ModelCheckSchema>;
