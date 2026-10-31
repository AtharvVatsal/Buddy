// Bundles the pieces an AI agent starts on its own into single plain-JavaScript files.
//
// The MCP server is launched by Claude Code / Codex, not by Buddy. Run from the repository it needs `tsx`, the
// repository's path and a few seconds of start-up; as one bundle it needs only `node`, so Buddy can keep a copy in
// its own data folder (see apps/server/src/runtime.ts) and agent configuration no longer points into the checkout.
import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "packages/mcp/dist/buddy-mcp.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [resolve(root, "packages/mcp/src/main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Some bundled CommonJS dependencies call require(); give them one.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  legalComments: "none",
  logLevel: "warning",
});

console.log(`built ${outfile} (${(statSync(outfile).size / 1024).toFixed(0)} KB)`);
