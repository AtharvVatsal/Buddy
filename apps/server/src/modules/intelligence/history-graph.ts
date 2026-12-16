import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { kbCommitParents, kbCommits, type BuddyDb } from "@buddy/database";

export interface LineCommit {
  sha: string;
  /** For a merge: the commits it brought into the line (newest first, as found), itself excluded. */
  brought: string[];
  /** For a merge: the line commits where what it brought branched off (usually one, the merge base). */
  divergedAt: string[];
}

/**
 * The collected commit graph of one project, held in memory (a few bytes per commit, so a history of tens of
 * thousands of commits is fine). Built from `kb_commit_parents`: no Git command runs, so it costs nothing per merge.
 */
export class HistoryGraph {
  constructor(private readonly parents: ReadonlyMap<string, readonly string[]>) {}

  has(sha: string): boolean {
    return this.parents.has(sha);
  }

  parentsOf(sha: string): readonly string[] {
    return this.parents.get(sha) ?? [];
  }

  /**
   * The first-parent line ending at `tip`, oldest first, with what each merge brought in. Stops where the collected
   * history stops (a shallow clone's boundary); empty for a commit Buddy doesn't have.
   */
  defaultLine(tip: string): LineCommit[] {
    const chain: string[] = [];
    for (let at: string | undefined = tip; at && this.parents.has(at); at = this.parents.get(at)![0]) chain.push(at);
    chain.reverse();

    const onLine = new Set<string>(); // everything the line contains so far, brought-in commits included
    const out: LineCommit[] = [];
    for (const sha of chain) {
      const brought: string[] = [];
      const divergedAt: string[] = [];
      const seen = new Set<string>();
      const stack = [...this.parentsOf(sha).slice(1)].reverse();
      while (stack.length > 0) {
        const c = stack.pop()!;
        if (seen.has(c)) continue;
        seen.add(c);
        if (onLine.has(c)) {
          divergedAt.push(c);
          continue;
        }
        if (!this.parents.has(c)) continue; // beyond the collected history
        brought.push(c);
        stack.push(...[...this.parentsOf(c)].reverse());
      }
      for (const c of brought) onLine.add(c);
      onLine.add(sha);
      out.push({ sha, brought, divergedAt });
    }
    return out;
  }
}

/** The graph of every collected commit; walking from a branch tip only ever meets reachable ones. */
export function loadGraph(db: BuddyDb, projectId: string): HistoryGraph {
  const parents = new Map<string, string[]>();
  for (const c of db.select({ sha: kbCommits.sha }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all()) parents.set(c.sha, []);
  const rows = db
    .select({ child: kbCommitParents.childSha, parent: kbCommitParents.parentSha })
    .from(kbCommitParents)
    .where(eq(kbCommitParents.projectId, projectId))
    .orderBy(asc(kbCommitParents.childSha), asc(kbCommitParents.position))
    .all();
  for (const r of rows) parents.get(r.child)?.push(r.parent);
  return new HistoryGraph(parents);
}

/**
 * A node id that depends only on what the node is (project, kind, natural key): rebuilding derived nodes gives an
 * unchanged node the same id, so anything that refers to it keeps working.
 */
export function stableNodeId(projectId: string, kind: string, key: string): string {
  return createHash("sha256").update(`${projectId}\0${kind}\0${key}`).digest("hex").slice(0, 32);
}
