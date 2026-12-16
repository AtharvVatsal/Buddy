import { sql } from "drizzle-orm";
import type { BuddyDb } from "@buddy/database";
import { readObjects, type GitRead } from "./git-history";

/** Root manifests whose own version marks a release; nested packages' versions (monorepos) would be noise. */
const ROOT_MANIFESTS = ["package.json", "pyproject.toml", "Cargo.toml"];
const ROOT_CHANGELOGS = ["changelog.md", "changes.md", "history.md"];
/** TOML sections whose `version =` is the project's own (not a dependency's). */
const VERSION_SECTIONS: Record<string, string[]> = { "pyproject.toml": ["project", "tool.poetry"], "Cargo.toml": ["package", "workspace.package"] };

export interface VersionSignal {
  sha: string;
  kind: "manifest" | "changelog";
  path: string;
  version: string;
  /** The version before this commit; null when the file (or a version in it) is new. */
  previous: string | null;
}

/** The project's own version in a root manifest; null when it has none or can't be read. */
export function manifestVersion(path: string, text: string): string | null {
  if (path === "package.json") {
    try {
      const v = (JSON.parse(text) as { version?: unknown }).version;
      return typeof v === "string" && v.trim() ? v.trim() : null;
    } catch {
      return null;
    }
  }
  const sections = VERSION_SECTIONS[path];
  if (!sections) return null;
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      section = header[1]!.trim();
      continue;
    }
    const v = sections.includes(section) ? /^version\s*=\s*["']([^"']+)["']/.exec(line) : null;
    if (v) return v[1]!;
  }
  return null;
}

/** Version headings of a changelog (`## [1.2.0] - date`, `## v1.1.0`, `### 1.0.0`), in document order. */
export function changelogVersions(markdown: string): string[] {
  return [...markdown.matchAll(/^#{1,3}\s+\[?v?(\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.]+)?)\]?(?=\s|$)/gm)].map((m) => m[1]!);
}

/**
 * Commits that changed the project's version: a root manifest whose own version changed, or a root changelog that
 * gained a version heading (only the newest when it gained several at once, as when an existing changelog is
 * added). Compares each file with its state in the first parent; reachable, non-merge commits only, oldest first.
 */
export async function versionSignals(db: BuddyDb, projectId: string, root: string): Promise<GitRead<VersionSignal[]>> {
  const names = [...ROOT_MANIFESTS.map((m) => m.toLowerCase()), ...ROOT_CHANGELOGS];
  const rows = db.all<{ sha: string; path: string; parent: string | null }>(sql`
    SELECT f.sha AS sha, f.path AS path, p.parent_sha AS parent
    FROM kb_commit_files f
    JOIN kb_commits c ON c.project_id = f.project_id AND c.sha = f.sha
    LEFT JOIN kb_commit_parents p ON p.project_id = f.project_id AND p.child_sha = f.sha AND p.position = 0
    WHERE f.project_id = ${projectId} AND c.reachable = 1 AND c.is_merge = 0 AND f.change_kind != 'D'
      AND lower(f.path) IN (${sql.join(names.map((n) => sql`${n}`), sql`, `)})
    ORDER BY c.committed_at ASC, c.id DESC, f.path ASC
  `);
  if (rows.length === 0) return { ok: true, value: [] };
  const specs = rows.flatMap((r) => [`${r.sha}:${r.path}`, r.parent ? `${r.parent}:${r.path}` : ""]);
  const texts = await readObjects(root, specs.filter((s) => s !== ""));
  if (!texts.ok) return texts;
  // put the answers back next to their requests (rows without a parent asked one object fewer)
  let k = 0;
  const signals: VersionSignal[] = [];
  for (const r of rows) {
    const now = texts.value[k++] ?? null;
    const before = r.parent ? (texts.value[k++] ?? null) : null;
    if (now === null) continue;
    if (ROOT_MANIFESTS.includes(r.path)) {
      const version = manifestVersion(r.path, now);
      const previous = before === null ? null : manifestVersion(r.path, before);
      if (version && version !== previous) signals.push({ sha: r.sha, kind: "manifest", path: r.path, version, previous });
    } else if (ROOT_CHANGELOGS.includes(r.path.toLowerCase())) {
      const old = before === null ? [] : changelogVersions(before);
      const added = changelogVersions(now).filter((v) => !old.includes(v));
      if (added.length > 0) signals.push({ sha: r.sha, kind: "changelog", path: r.path, version: added[0]!, previous: old[0] ?? null });
    }
  }
  return { ok: true, value: signals };
}
