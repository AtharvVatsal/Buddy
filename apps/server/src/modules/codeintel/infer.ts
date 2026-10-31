import { posix } from "node:path";
import { grammarFor } from "./parser";

/**
 * Inferred (never detected) links from test files to the source files their names point at. These are guesses
 * from naming conventions, shown as such: `foo.test.ts` ↔ `foo.ts`, `test_foo.py` ↔ `foo.py`,
 * `__tests__/foo.ts` ↔ `../foo.ts`. A link is made only when exactly one source file is the best match, so an
 * ambiguous name (three `index.ts` files) produces nothing rather than a wrong answer.
 */
export interface InferredLink {
  from: string;
  to: string;
  reason: string;
}

const TEST_DIRS = new Set(["__tests__", "tests", "test", "spec", "specs", "__test__"]);

/** `foo.test` → `foo`, `test_foo` → `foo`. Returns the stem unchanged when it has no test marker. */
export function sourceStem(testFileName: string): string {
  const stem = testFileName.replace(/\.[^.]+$/, "");
  return stem
    .replace(/[._-](?:test|tests|spec|specs)$/i, "")
    .replace(/^(?:test|tests)[_-]/i, "")
    .replace(/\.(?:test|spec)$/i, "");
}

const family = (path: string) => (grammarFor(path) === "python" ? "python" : "ecmascript");

export function inferTestLinks(allFiles: ReadonlySet<string>, testFiles: ReadonlySet<string>): InferredLink[] {
  const byStem = new Map<string, string[]>();
  for (const path of allFiles) {
    if (testFiles.has(path) || !grammarFor(path)) continue;
    const base = posix.basename(path).replace(/\.[^.]+$/, "");
    const list = byStem.get(base) ?? [];
    list.push(path);
    byStem.set(base, list);
  }

  const links: InferredLink[] = [];
  for (const test of testFiles) {
    if (!grammarFor(test)) continue;
    const name = posix.basename(test);
    const stem = sourceStem(name);
    if (!stem) continue;
    const candidates = (byStem.get(stem) ?? []).filter((c) => family(c) === family(test));
    if (candidates.length === 0) continue;

    const testDir = posix.dirname(test);
    const inTestDir = TEST_DIRS.has(posix.basename(testDir));
    const sameDir = candidates.filter((c) => posix.dirname(c) === testDir);
    const parentDir = inTestDir ? candidates.filter((c) => posix.dirname(c) === posix.dirname(testDir)) : [];

    let pick: string | null = null;
    let reason = "";
    if (sameDir.length === 1) {
      pick = sameDir[0]!;
      reason = `same folder and matching name (${name} ↔ ${posix.basename(pick)})`;
    } else if (sameDir.length === 0 && parentDir.length === 1) {
      pick = parentDir[0]!;
      reason = `the test folder sits beside it and the name matches (${name} ↔ ${posix.basename(pick)})`;
    } else if (sameDir.length === 0 && parentDir.length === 0 && candidates.length === 1) {
      pick = candidates[0]!;
      reason = `the only source file named ${posix.basename(pick)}`;
    }
    if (pick) links.push({ from: test, to: pick, reason });
  }
  return links.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
}
