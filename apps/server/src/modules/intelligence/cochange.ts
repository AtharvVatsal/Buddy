import { and, eq, sql } from "drizzle-orm";
import { kbEdges, type BuddyDb } from "@buddy/database";

/** A commit touching more files than this is a bulk change (reformat, rename sweep, vendoring), not a sign of coupling. */
export const MAX_COCHANGE_FILES = 50;
/** One shared commit is a coincidence; a pair is kept from two on. */
export const MIN_COCHANGE_COMMITS = 2;

/** Commits counted between two yields to the event loop (Django's 26,000 countable commits take ~1 s in all). */
const COMMITS_PER_STEP = 2000;
/** Edge writes per transaction, with a yield after each. */
const WRITES_PER_STEP = 5000;

/**
 * Rebuilds the project's observed `co_change` edges: for every pair of paths changed in the same reachable, non-merge
 * commit of at most MAX_COCHANGE_FILES files, how many such commits there were (pairs below MIN_COCHANGE_COMMITS are
 * dropped). Paths are as recorded per commit; renames aren't followed. A count, never a probability.
 *
 * Counted in memory from one ordered read, yielding between steps: done in SQL, SQLite paired every file of every
 * commit (bulk commits included) before filtering, which held the event loop for 20+ s on Django.
 */
export async function rebuildCoChange(db: BuddyDb, projectId: string, opts: { commitsPerStep?: number } = {}): Promise<{ pairs: number; skippedCommits: number }> {
  const step = opts.commitsPerStep ?? COMMITS_PER_STEP;
  // ordered by sha, then by path as SQLite compares text (bytewise), so the first path of a pair is the smaller one
  const rows = db.all<{ sha: string; path: string }>(sql`
    SELECT f.sha AS sha, f.path AS path FROM kb_commit_files f
    JOIN kb_commits c ON c.project_id = f.project_id AND c.sha = f.sha
    WHERE f.project_id = ${projectId} AND c.reachable = 1 AND c.is_merge = 0
    ORDER BY f.sha, f.path
  `);
  const counts = new Map<string, number>();
  let skippedCommits = 0;
  let commits = 0;
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j]!.sha === rows[i]!.sha) j++;
    const files = j - i;
    if (files > MAX_COCHANGE_FILES) skippedCommits++;
    else
      for (let a = i; a < j; a++)
        for (let b = a + 1; b < j; b++) {
          const pair = `${rows[a]!.path}\0${rows[b]!.path}`;
          counts.set(pair, (counts.get(pair) ?? 0) + 1);
        }
    i = j;
    if (++commits % step === 0) await new Promise((r) => setImmediate(r));
  }

  // write only what changed, a step at a time: a full delete-and-insert of Django's 111,000 pairs held the event loop
  // for seconds, while a run after one new commit changes a handful of counts
  const mine = and(eq(kbEdges.projectId, projectId), eq(kbEdges.kind, "co_change"), eq(kbEdges.origin, "observed"));
  const stored = new Map(db.select({ id: kbEdges.id, fromId: kbEdges.fromId, toId: kbEdges.toId, weight: kbEdges.weight }).from(kbEdges).where(mine).all().map((e) => [`${e.fromId}\0${e.toId}`, e]));
  const inserts: [string, number][] = [];
  const updates: [number, number][] = [];
  let kept = 0;
  for (const [pair, n] of counts) {
    if (n < MIN_COCHANGE_COMMITS) continue;
    kept++;
    const e = stored.get(pair);
    if (!e) inserts.push([pair, n]);
    else {
      if (e.weight !== n) updates.push([e.id, n]);
      stored.delete(pair);
    }
  }
  const deletes = [...stored.values()].map((e) => e.id);

  const insert = db
    .insert(kbEdges)
    .values({ projectId, kind: "co_change", fromType: "file", fromId: sql.placeholder("from"), toType: "file", toId: sql.placeholder("to"), weight: sql.placeholder("n"), origin: "observed" })
    .prepare();
  const update = db.update(kbEdges).set({ weight: sql`${sql.placeholder("n")}` }).where(eq(kbEdges.id, sql.placeholder("id"))).prepare();
  const remove = db.delete(kbEdges).where(eq(kbEdges.id, sql.placeholder("id"))).prepare();
  const writes = deletes.length + updates.length + inserts.length;
  for (let done = 0; done < writes; done += WRITES_PER_STEP) {
    db.transaction(() => {
      for (let k = done; k < Math.min(done + WRITES_PER_STEP, writes); k++) {
        if (k < deletes.length) remove.run({ id: deletes[k]! });
        else if (k < deletes.length + updates.length) {
          const [id, n] = updates[k - deletes.length]!;
          update.run({ id, n });
        } else {
          const [pair, n] = inserts[k - deletes.length - updates.length]!;
          const cut = pair.indexOf("\0");
          insert.run({ from: pair.slice(0, cut), to: pair.slice(cut + 1), n });
        }
      }
    });
    await new Promise((r) => setImmediate(r));
  }
  return { pairs: kept, skippedCommits };
}
