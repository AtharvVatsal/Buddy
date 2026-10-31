#!/usr/bin/env node
// Runs the TypeScript command line through tsx, so the CLI needs no build step (like the rest of the workspace).
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const result = spawnSync(process.execPath, [require.resolve("tsx/cli"), main, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
