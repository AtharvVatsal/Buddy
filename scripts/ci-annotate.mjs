#!/usr/bin/env node
// CI only: turns the useful part of a failed test log into GitHub annotations. Annotations are shown on the run's
// summary page and can be read through GitHub's public API without signing in; raw job logs can't.
// Usage: node scripts/ci-annotate.mjs <log file> [title]
import { readFileSync } from "node:fs";

const [file, title = "Test output"] = process.argv.slice(2);
if (!file) {
  console.error("usage: ci-annotate.mjs <log file> [title]");
  process.exit(2);
}

let text;
try {
  text = readFileSync(file, "utf8");
} catch {
  console.log(`::error title=${escapeProperty(title)}::No log was written (${escapeData(file)}).`);
  process.exit(0);
}

// eslint-disable-next-line no-control-regex -- ANSI colour codes
const lines = text.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/);
const LINES_PER_ANNOTATION = 45;
const MAX_ANNOTATIONS = 8; // GitHub keeps 10 error annotations per step

// The lines that name what failed, each with a little context after it…
const interesting = /(\bFAIL\b|×|✘|AssertionError|Error:|Unhandled|ERR_|exited with code|Timed out|timeout)/;
const picked = [];
for (let i = 0; i < lines.length && picked.length < 4; i++) {
  if (!interesting.test(lines[i])) continue;
  picked.push(lines.slice(Math.max(0, i - 2), i + LINES_PER_ANNOTATION - 2));
  i += LINES_PER_ANNOTATION - 3;
}
// …and the end of the log, where test runners print their summary.
const tail = lines.filter((l) => l.trim() !== "").slice(-LINES_PER_ANNOTATION * 2);
for (let i = 0; i < tail.length; i += LINES_PER_ANNOTATION) picked.push(tail.slice(i, i + LINES_PER_ANNOTATION));

// Vitest prints its own annotations (with the test's file and line), but `pnpm -r` puts "apps/server test: " in front
// of every line, so GitHub ignores them. Pass the first few on without the prefix.
const ownAnnotations = lines.map((l) => /^[^:\s][^:]*?: (::error .*)$/.exec(l)?.[1]).filter(Boolean).slice(0, 4);
for (const a of ownAnnotations) console.log(a);

picked.slice(0, MAX_ANNOTATIONS - ownAnnotations.length).forEach((chunk, n) => {
  console.log(`::error title=${escapeProperty(`${title} (${n + 1})`)}::${escapeData(chunk.join("\n"))}`);
});

// https://github.com/actions/toolkit/blob/main/packages/core/src/command.ts
function escapeData(s) {
  return s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s) {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}
