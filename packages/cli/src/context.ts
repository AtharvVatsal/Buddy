import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const DEFAULT_PORT = 47321;

/** Where Buddy keeps its data. MUST match `defaultDataDir` in `apps/server/src/config.ts` (a server test compares them). */
export function defaultDataDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Buddy");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Buddy");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "buddy");
}

export interface Flags {
  port?: number;
  dataDir?: string;
  yes: boolean;
  noOpen: boolean;
  help: boolean;
  version: boolean;
}

export interface Parsed {
  command: string | null;
  args: string[];
  flags: Flags;
  /** Problems with the arguments, in words. */
  errors: string[];
}

/** `buddy <command> [args] [--port N] [--data-dir D] [--yes] [--no-open]`. Flags may appear anywhere. */
export function parseArgs(argv: string[]): Parsed {
  const flags: Flags = { yes: false, noOpen: false, help: false, version: false };
  const rest: string[] = [];
  const errors: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--yes" || a === "-y") flags.yes = true;
    else if (a === "--no-open") flags.noOpen = true;
    else if (a === "--help" || a === "-h") flags.help = true;
    else if (a === "--version" || a === "-v") flags.version = true;
    else if (a === "--port" || a === "--data-dir") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) errors.push(`${a} needs a value.`);
      else if (a === "--port") {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 65535) errors.push(`"${v}" is not a valid port.`);
        else flags.port = n;
      } else flags.dataDir = v;
    } else if (a.startsWith("--")) errors.push(`Unknown option ${a}.`);
    else rest.push(a);
  }
  return { command: rest[0] ?? null, args: rest.slice(1), flags, errors };
}

/** What a command needs from the outside world. Replaced in tests. */
export interface Context {
  env: NodeJS.ProcessEnv;
  out(line: string): void;
  err(line: string): void;
  /** Resolves true if the person agrees. Never called when `--yes` was given. */
  confirm(question: string): Promise<boolean>;
  /** `fetch` for Buddy's local API. */
  fetch: typeof fetch;
  now(): Date;
}

export interface Resolved {
  port: number;
  dataDir: string;
  dbFile: string;
  baseUrl: string;
}

/** Flags beat environment variables, which beat defaults — the same order the server uses. */
export function resolveSettings(flags: Flags, env: NodeJS.ProcessEnv): Resolved {
  const envPort = env.BUDDY_PORT ? Number(env.BUDDY_PORT) : undefined;
  const port = flags.port ?? (envPort && Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : DEFAULT_PORT);
  const dataDir = resolve(flags.dataDir ?? env.BUDDY_DATA_DIR ?? defaultDataDir(process.platform, env));
  return { port, dataDir, dbFile: join(dataDir, "buddy.db"), baseUrl: `http://127.0.0.1:${port}` };
}

export interface Health {
  version: string;
  uptimeSeconds: number;
  database: string;
}

/** Is a Buddy answering on this port? Null if nothing (or something that isn't Buddy) does. */
export async function readHealth(ctx: Pick<Context, "fetch">, baseUrl: string, timeoutMs = 1500): Promise<Health | null> {
  try {
    const res = await ctx.fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<Health>;
    return typeof body.version === "string" && typeof body.uptimeSeconds === "number" ? (body as Health) : null;
  } catch {
    return null;
  }
}

export const formatBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
