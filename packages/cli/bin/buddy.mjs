#!/usr/bin/env node
// Runs the TypeScript command line through tsx, so the CLI needs no build step (like the rest of the workspace).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const child = spawn(process.execPath, [require.resolve("tsx/cli"), main, ...process.argv.slice(2)], { stdio: "inherit" });

// Pass stop signals on and wait for the command to finish. Without this, `kill` or a service manager stopping
// `buddy start` ends only this wrapper and leaves the server running on its own. (Ctrl+C in a terminal reaches
// every process anyway; a second signal is harmless, the server shuts down once.)
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal);
  });
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
child.on("error", (err) => {
  console.error(`buddy: could not start: ${err.message}`);
  process.exit(1);
});
