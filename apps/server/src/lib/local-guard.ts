import type { FastifyRequest } from "fastify";
import { AppError } from "./errors";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function splitHostPort(hostHeader: string): { hostname: string; port: number | null } {
  // "[::1]:47321" | "127.0.0.1:47321" | "localhost"
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostHeader.trim().toLowerCase());
  if (!match) return { hostname: "", port: null };
  return { hostname: match[1] ?? "", port: match[2] ? Number(match[2]) : null };
}

/**
 * DNS-rebinding / drive-by defence for a localhost API.
 *  - `Host` must be a loopback name on a port Buddy owns or trusts.
 *  - If the browser sent an `Origin`, it must be a loopback origin on a trusted port.
 * Requests without `Origin` (curl, hook scripts, MCP) pass the Origin check.
 */
export function assertLocalRequest(req: FastifyRequest, trustedPorts: readonly number[]): void {
  const host = splitHostPort(req.headers.host ?? "");
  if (!LOOPBACK_HOSTS.has(host.hostname) || host.port === null || !trustedPorts.includes(host.port)) {
    throw AppError.forbidden("Request host is not allowed");
  }

  const origin = req.headers.origin;
  if (origin === undefined) return;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw AppError.forbidden("Request origin is not allowed");
  }
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  const hostname = url.hostname.startsWith("[") ? url.hostname : url.hostname === "::1" ? "[::1]" : url.hostname;
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(hostname) || !trustedPorts.includes(port)) {
    throw AppError.forbidden("Request origin is not allowed");
  }
}
