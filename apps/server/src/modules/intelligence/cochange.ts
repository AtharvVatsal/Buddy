import { sql } from "drizzle-orm";
import type { BuddyDb } from "@buddy/database";

/** A commit touching more files than this is a bulk change (reformat, rename sweep, vendoring), not a sign of coupling. */
export const MAX_COCHANGE_FILES = 50;
/** One shared commit is a coincidence; a pair is kept from two on. */
export const MIN_COCHANGE_COMMITS = 2;

/**
 * Rebuilds the project's observed `co_change` edges: for every pair of paths changed in the same reachable, non-merge
 * commit of at most MAX_COCHANGE_FILES files, how many such commits there were (pairs below MIN_COCHANGE_COMMITS are
 * dropped). Paths are as recorded per commit; renames aren't followed. A count, never a probability.
 */
export function rebuildCoChange(db: BuddyDb, projectId: string): { pairs: number; skippedCommits: number } {
  return db.transaction(() => {
    db.run(sql`DELETE FROM kb_edges WHERE project_id = ${projectId} AND kind = 'co_change' AND origin = 'observed'`);
    const inserted = db.run(sql`
      WITH counted AS (
        SELECT f.sha FROM kb_commit_files f
        JOIN kb_commits c ON c.project_id = f.project_id AND c.sha = f.sha
        WHERE f.project_id = ${projectId} AND c.reachable = 1 AND c.is_merge = 0
        GROUP BY f.sha HAVING count(*) BETWEEN 2 AND ${MAX_COCHANGE_FILES}
      )
      INSERT INTO kb_edges (project_id, kind, from_type, from_id, to_type, to_id, weight, origin)
      SELECT ${projectId}, 'co_change', 'file', a.path, 'file', b.path, count(*), 'observed'
      FROM counted
      JOIN kb_commit_files a ON a.project_id = ${projectId} AND a.sha = counted.sha
      JOIN kb_commit_files b ON b.project_id = ${projectId} AND b.sha = counted.sha AND a.path < b.path
      GROUP BY a.path, b.path
      HAVING count(*) >= ${MIN_COCHANGE_COMMITS}
    `);
    const skipped = db.get<{ n: number }>(sql`
      SELECT count(*) AS n FROM (
        SELECT f.sha FROM kb_commit_files f
        JOIN kb_commits c ON c.project_id = f.project_id AND c.sha = f.sha
        WHERE f.project_id = ${projectId} AND c.reachable = 1 AND c.is_merge = 0
        GROUP BY f.sha HAVING count(*) > ${MAX_COCHANGE_FILES}
      )
    `);
    return { pairs: inserted.changes, skippedCommits: skipped?.n ?? 0 };
  });
}

/** Whether the project has commits but no co-change edges yet (collected before counting existed, or never counted). */
export function coChangeMissing(db: BuddyDb, projectId: string): boolean {
  const row = db.get<{ commits: number; edges: number }>(sql`
    SELECT (SELECT count(*) FROM kb_commits WHERE project_id = ${projectId}) AS commits,
           (SELECT count(*) FROM kb_edges WHERE project_id = ${projectId} AND kind = 'co_change') AS edges
  `);
  return !!row && row.commits > 1 && row.edges === 0;
}
