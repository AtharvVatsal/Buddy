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
  /** How many tokens the model reads at once (its context window, as the endpoint runs it). */
  contextTokens: z.number().int(),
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
    contextTokens: z.number().int().min(2_048).max(2_000_000).optional(),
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

/** Kinds of project text that may be sent to a model, each switched on or off per project and per kind of endpoint. */
export const DATA_CATEGORIES = ["commitMessages", "filePaths", "docText", "noteText", "codeExcerpts"] as const;
export type DataCategory = (typeof DATA_CATEGORIES)[number];

const CategorySwitchesSchema = z.object({
  commitMessages: z.boolean(),
  filePaths: z.boolean(),
  docText: z.boolean(),
  noteText: z.boolean(),
  codeExcerpts: z.boolean(),
});

/**
 * What a project lets AI reasoning send. Local endpoints (on this machine) start with everything on; cloud endpoints
 * need the project's explicit permission and start with everything off. Secret-looking files are never sent.
 */
export const DataControlsSchema = z.object({
  cloudAllowed: z.boolean(),
  local: CategorySwitchesSchema,
  cloud: CategorySwitchesSchema,
  /** Project-relative folders (ending in /), names or globs never sent anywhere. */
  excludedPaths: z.array(z.string()),
});
export type DataControls = z.infer<typeof DataControlsSchema>;

const ExclusionSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((p) => !p.startsWith("/") && !p.includes("\\") && !/^[A-Za-z]:/.test(p) && !p.split("/").includes(".."), {
    message: "Give a path pattern relative to the project, with forward slashes and no '..'",
  });

export const UpdateDataControlsSchema = z
  .object({
    cloudAllowed: z.boolean().optional(),
    local: CategorySwitchesSchema.partial().strict().optional(),
    cloud: CategorySwitchesSchema.partial().strict().optional(),
    excludedPaths: z.array(ExclusionSchema).max(200).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateDataControls = z.infer<typeof UpdateDataControlsSchema>;

/** What a cited piece of evidence points at. */
export const EvidenceRefSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("commit"), sha: z.string() }),
  z.object({ type: z.literal("file"), path: z.string(), sha: z.string().optional() }),
  z.object({ type: z.literal("doc"), path: z.string(), blobSha: z.string() }),
  z.object({ type: z.literal("note"), memoryId: z.string() }),
  z.object({ type: z.literal("milestone"), nodeId: z.string() }),
  z.object({ type: z.literal("branch_line"), nodeId: z.string() }),
  /** Counts Buddy worked out from the whole history (HistoryFacts): "history" for commits, merges, branches and tags, "contributors" for people by commits. */
  z.object({ type: z.literal("fact"), name: z.enum(["history", "contributors"]) }),
]);
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;
