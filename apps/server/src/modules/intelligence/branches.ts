import { and, eq, inArray, sql } from "drizzle-orm";
import { kbCommits, kbEdges, kbNodes, kbRefs, type BuddyDb } from "@buddy/database";
import { loadGraph, stableNodeId, type HistoryGraph } from "./history-graph";
import { mergedBranchName } from "./milestones";

export interface BranchLineAttrs {
  /** merged: integrated into the default line by a merge; open: a current branch whose work isn't in it yet. */
  state: "merged" | "open";
  /** The branch's name: from the merge message (documented) or the ref itself; null when neither says. */
  branch: string | null;
  nameFrom: "message" | "ref" | null;
  ref: string | null;
  mergeSha: string | null;
  tip: string;
  /** Commits on the line that the default line doesn't otherwise contain. */
  commits: number;
  /** Default-line commits the work branched off from (usually one). */
  divergedAt: string[];
  /** True when the walk reached the edge of the collected history (a shallow clone): the line may be longer. */
  partial: boolean;
}

interface Line {
  key: string;
  attrs: BranchLineAttrs;
  members: string[];
}

/**
 * Rebuilds the project's branch lines from the default branch's line (`tip`): one per merge that brought commits
 * in (`integrates` edge from the merge, `diverged_from` edges to where it branched off, `part_of` edges from its
 * commits), and one per current branch whose tip the default line doesn't contain. A remote branch pointing where
 * a local one already does is the same work and is listed once. `tip` null (no default branch) leaves none.
 */
export function rebuildBranchLines(db: BuddyDb, projectId: string, tip: string | null, clock: () => number = Date.now): { lines: number } {
  const graph = loadGraph(db, projectId);
  const line = tip ? graph.defaultLine(tip) : [];
  const subjects = new Map(
    db
      .select({ sha: kbCommits.sha, subject: kbCommits.subject })
      .from(kbCommits)
      .where(eq(kbCommits.projectId, projectId))
      .all()
      .map((c) => [c.sha, c.subject]),
  );
  const contained = new Set<string>();
  const lines: Line[] = [];
  for (const c of line) {
    contained.add(c.sha);
    for (const b of c.brought) contained.add(b);
    if (c.brought.length === 0) continue;
    const branch = mergedBranchName(subjects.get(c.sha) ?? "");
    const parents = graph.parentsOf(c.sha);
    lines.push({
      key: `merge:${c.sha}`,
      members: c.brought,
      attrs: {
        state: "merged",
        branch,
        nameFrom: branch ? "message" : null,
        ref: null,
        mergeSha: c.sha,
        tip: parents[1]!,
        commits: c.brought.length,
        divergedAt: c.divergedAt,
        partial: reachesEdge(graph, [...parents.slice(1), ...c.brought]),
      },
    });
  }

  if (line.length > 0) {
    const refs = db
      .select({ name: kbRefs.name, kind: kbRefs.kind, tip: kbRefs.tipSha })
      .from(kbRefs)
      .where(and(eq(kbRefs.projectId, projectId), inArray(kbRefs.kind, ["branch", "remote_branch"]), eq(kbRefs.deleted, false)))
      .all()
      // local branches first, so a remote twin at the same commit is the one left out
      .sort((a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind === "branch" ? -1 : 1));
    const listedTips = new Set<string>();
    for (const ref of refs) {
      if (ref.name.endsWith("/HEAD") || contained.has(ref.tip) || listedTips.has(ref.tip) || !graph.has(ref.tip)) continue;
      listedTips.add(ref.tip);
      const { members, divergedAt, partial } = walkUntil(graph, ref.tip, contained);
      lines.push({
        key: `ref:${ref.name}`,
        members,
        attrs: {
          state: "open",
          branch: ref.name.replace(/^refs\/(heads|remotes)\//, ""),
          nameFrom: "ref",
          ref: ref.name,
          mergeSha: null,
          tip: ref.tip,
          commits: members.length,
          divergedAt,
          partial,
        },
      });
    }
  }

  const now = clock();
  db.transaction(() => {
    db.delete(kbEdges)
      .where(
        and(
          eq(kbEdges.projectId, projectId),
          eq(kbEdges.origin, "observed"),
          sql`(${kbEdges.kind} IN ('integrates', 'part_of') AND ${kbEdges.toId} IN (SELECT id FROM kb_nodes WHERE project_id = ${projectId} AND kind = 'branch_line')
            OR ${kbEdges.kind} = 'diverged_from' AND ${kbEdges.fromType} = 'node')`,
        ),
      )
      .run();
    db.delete(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, "branch_line"), eq(kbNodes.origin, "observed"))).run();
    for (const l of lines) {
      const id = stableNodeId(projectId, "branch_line", l.key);
      db.insert(kbNodes).values({ id, projectId, kind: "branch_line", key: l.key, attrs: JSON.stringify(l.attrs), origin: "observed", createdAt: now, updatedAt: now }).run();
      const edge = (kind: "integrates" | "diverged_from" | "part_of", fromType: "commit" | "node", fromId: string, toType: "commit" | "node", toId: string) =>
        db.insert(kbEdges).values({ projectId, kind, fromType, fromId, toType, toId, origin: "observed" }).onConflictDoNothing().run();
      if (l.attrs.mergeSha) edge("integrates", "commit", l.attrs.mergeSha, "node", id);
      for (const base of l.attrs.divergedAt) edge("diverged_from", "node", id, "commit", base);
      for (const sha of l.members) edge("part_of", "commit", sha, "node", id);
    }
  });
  return { lines: lines.length };
}

/** Commits reachable from `tip` before reaching `stop`; the `stop` commits met are where the work diverged. */
function walkUntil(graph: HistoryGraph, tip: string, stop: ReadonlySet<string>): { members: string[]; divergedAt: string[]; partial: boolean } {
  const members: string[] = [];
  const divergedAt: string[] = [];
  const seen = new Set<string>();
  let partial = false;
  const stack = [tip];
  while (stack.length > 0) {
    const c = stack.pop()!;
    if (seen.has(c)) continue;
    seen.add(c);
    if (stop.has(c)) {
      divergedAt.push(c);
      continue;
    }
    if (!graph.has(c)) {
      partial = true;
      continue;
    }
    members.push(c);
    stack.push(...[...graph.parentsOf(c)].reverse());
  }
  return { members, divergedAt, partial };
}

/** Whether any of these commits has a parent beyond the collected history. */
function reachesEdge(graph: HistoryGraph, shas: readonly string[]): boolean {
  return shas.some((sha) => !graph.has(sha) || graph.parentsOf(sha).some((p) => !graph.has(p)));
}
