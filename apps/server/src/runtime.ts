import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The few files an AI agent starts by itself (the hook script and the MCP server), kept in Buddy's own data folder.
 * Agent configuration then points at `<data>/bin/…` instead of into the source checkout, so moving or updating the
 * checkout never leaves an agent pointing at nothing, and the MCP server starts with plain `node` (no `tsx`).
 */
export interface RuntimePaths {
  /** The hook script. Always installed (it is plain JavaScript). */
  hookScript: string;
  /** The bundled MCP server, or null when `pnpm build` has not produced it yet. */
  mcpBundle: string | null;
}

export interface RuntimeSources {
  hookScript: string;
  mcpBundle: string;
}

/** Where the files live in the repository. */
export function repoRuntimeSources(): RuntimeSources {
  return {
    hookScript: fileURLToPath(new URL("../../../packages/hook/buddy-hook.mjs", import.meta.url)),
    mcpBundle: fileURLToPath(new URL("../../../packages/mcp/dist/buddy-mcp.mjs", import.meta.url)),
  };
}

/** Copies `from` to `to` unless `to` is already identical (so an unchanged file keeps its timestamp). Returns whether it wrote. */
function sync(from: string, to: string): boolean {
  const bytes = readFileSync(from);
  if (existsSync(to) && readFileSync(to).equals(bytes)) return false;
  copyFileSync(from, to);
  return true;
}

/**
 * Installs the runtime files into `<dataDir>/bin`. Never throws: if the folder can't be written, Buddy still works
 * and the connect wizard falls back to paths inside the checkout.
 */
export function installRuntime(dataDir: string, sources: RuntimeSources = repoRuntimeSources()): RuntimePaths | null {
  try {
    const bin = join(dataDir, "bin");
    mkdirSync(bin, { recursive: true });
    const hookScript = join(bin, "buddy-hook.mjs");
    sync(sources.hookScript, hookScript);

    let mcpBundle: string | null = null;
    if (existsSync(sources.mcpBundle)) {
      mcpBundle = join(bin, "buddy-mcp.mjs");
      sync(sources.mcpBundle, mcpBundle);
    }
    writeFileSync(join(bin, "README.txt"), "These files are copies that Buddy keeps up to date. AI agents start them; don't edit them.\n");
    return { hookScript, mcpBundle };
  } catch {
    return null;
  }
}
