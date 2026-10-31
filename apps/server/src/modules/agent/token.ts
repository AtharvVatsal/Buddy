import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyRequest } from "fastify";
import { AppError } from "../../lib/errors";

export const TOKEN_FILE_NAME = "agent-token";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/**
 * The shared secret that lets local agent tools (the MCP server, later hook scripts) call `/api/agent/*`.
 *
 * It lives in a file in Buddy's data directory, which is per-user. On POSIX the file is created with mode
 * 0600. On Windows the mode is ignored and protection comes from the profile folder's ACL (%APPDATA% is
 * private to the user by default). The token is never sent to the browser UI and never logged.
 */
export function loadOrCreateAgentToken(dataDir: string): string {
  const file = join(dataDir, TOKEN_FILE_NAME);
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (TOKEN_PATTERN.test(existing)) return existing;
  } catch {
    /* missing or unreadable: create a new one below */
  }
  mkdirSync(dataDir, { recursive: true });
  const token = randomBytes(32).toString("hex");
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* not supported on this platform */
  }
  return token;
}

/** Constant-time comparison (hashing first makes the buffers equal length). */
export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Extracts the token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m?.[1];
}

/** True for any URL under `/api/agent`, whether or not a route exists for it. */
export function isAgentPath(url: string): boolean {
  const path = (url.split("?")[0] ?? "").toLowerCase();
  return path === "/api/agent" || path.startsWith("/api/agent/");
}

/**
 * The gate for the whole agent surface. It runs as an app-wide hook (not inside the agent plugin) because
 * Fastify skips plugin hooks for URLs that match no route — and an unknown agent URL must not be answered
 * differently for callers without a token.
 */
export function authorizeAgentRequest(req: FastifyRequest, token: string): void {
  // Browsers must never use this surface, even with a (hypothetically leaked) token.
  if (req.headers.origin !== undefined) throw AppError.forbidden("Agent endpoints are not available to browsers");
  if (!tokenMatches(bearerToken(req.headers.authorization), token)) throw AppError.unauthorized("Missing or invalid Buddy token");
}
