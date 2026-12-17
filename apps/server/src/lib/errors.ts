import type { ErrorCode } from "@buddy/shared";

/** An error whose message is safe to show to the API client. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AppError";
  }

  static validation(message: string) {
    return new AppError("validation_error", message, 400);
  }
  static invalidPath(message: string) {
    return new AppError("invalid_path", message, 400);
  }
  static notFound(message: string) {
    return new AppError("not_found", message, 404);
  }
  static conflict(message: string) {
    return new AppError("conflict", message, 409);
  }
  static forbidden(message: string) {
    return new AppError("forbidden", message, 403);
  }
  static internal(message: string) {
    return new AppError("internal_error", message, 500);
  }
  /** The model endpoint failed; 504 when it was too slow, 502 otherwise. */
  static model(message: string, timedOut = false) {
    return new AppError("model_error", message, timedOut ? 504 : 502);
  }
  static unauthorized(message: string) {
    return new AppError("unauthorized", message, 401);
  }
}
