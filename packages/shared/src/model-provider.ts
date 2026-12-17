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
