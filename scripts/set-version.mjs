// Sets one version in every workspace package.json (they are released together), keeping key order and formatting.
// Usage: node scripts/set-version.mjs 0.2.0
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version ?? "")) {
  console.error("Usage: node scripts/set-version.mjs <major.minor.patch>");
  process.exit(1);
}

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const files = ["package.json", "apps/server/package.json", "apps/web/package.json", "packages/cli/package.json", "packages/database/package.json", "packages/hook/package.json", "packages/mcp/package.json", "packages/shared/package.json", "e2e/package.json"];

for (const rel of files) {
  const file = join(root, rel);
  const raw = readFileSync(file, "utf8");
  // a targeted replace, not a JSON rewrite, so hand formatting (one-line objects) survives
  const next = raw.replace(/("version":\s*")[^"]*(")/, `$1${version}$2`);
  if (next === raw && !raw.includes(`"version": "${version}"`)) throw new Error(`no version field in ${rel}`);
  writeFileSync(file, next);
  console.log(`${rel} → ${version}`);
}
console.log("\nNext: move the [Unreleased] notes in CHANGELOG.md under the new version, commit, and tag v" + version);
