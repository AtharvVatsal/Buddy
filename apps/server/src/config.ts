import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_PORT = 47321;
/** The API only ever listens on loopback. Not configurable on purpose. */
export const HOST = "127.0.0.1";

export interface Config {
  host: typeof HOST;
  port: number;
  /** Ports (besides `port`) whose loopback origin may call the API, e.g. the Vite dev server. */
  trustedPorts: number[];
  dataDir: string;
  dbFile: string;
  /** Built web app to serve, or null when it has not been built. */
  webDistDir: string | null;
}

/** OS-conventional per-user data directory for Buddy. */
export function defaultDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Buddy");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Buddy");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "buddy");
}

function parsePort(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`${name} must be a valid port, got "${value}"`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = parsePort(env.BUDDY_PORT, DEFAULT_PORT, "BUDDY_PORT");
  const trustedPorts = (env.BUDDY_TRUSTED_PORTS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => parsePort(s, 0, "BUDDY_TRUSTED_PORTS"));

  const dataDir = resolve(env.BUDDY_DATA_DIR ?? defaultDataDir());
  const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));

  return {
    host: HOST,
    port,
    trustedPorts,
    dataDir,
    dbFile: join(dataDir, "buddy.db"),
    webDistDir: existsSync(join(webDist, "index.html")) ? webDist : null,
  };
}
