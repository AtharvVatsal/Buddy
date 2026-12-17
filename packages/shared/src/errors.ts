import { z } from "zod";

export const ErrorCodeSchema = z.enum([
  "validation_error",
  "invalid_path",
  "not_found",
  "conflict",
  "forbidden",
  "unauthorized",
  "internal_error",
  /** The model endpoint failed: unreachable, timed out, an error status or an unreadable answer. */
  "model_error",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/** Every non-2xx API response has exactly this shape. */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
