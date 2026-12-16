import { and, eq, inArray } from "drizzle-orm";
import { kbCommits, kbEdges, kbNodes, type BuddyDb } from "@buddy/database";
import { stableNodeId } from "./history-graph";

export type FixRule = "conventional" | "keyword" | "trailer" | "revert";

export interface MessageRelations {
  /** How the message marks the commit as a fix, in a fixed order; empty when it doesn't. */
  rules: FixRule[];
  /** Issue references after fixes / closes / resolves ("#12", "owner/repo#7"). */
  issues: string[];
  /** Commit ids named in `Fixes:` trailers, as written (possibly abbreviated). */
  fixes: string[];
  /** The commit id a revert names ("This reverts commit …"). */
  reverts: string | null;
}

const CONVENTIONAL_FIX = /^fix(\([^)]*\))?!?:\s/i;
const ISSUE_KEYWORD = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\s+((?:[\w.-]+\/[\w.-]+)?#\d+)\b/gi;
const FIXES_TRAILER = /^fixes:\s*([0-9a-f]{7,40})\b/gim;
const REVERTS = /\bThis reverts commit ([0-9a-f]{7,40})\b/i;

/**
 * What a commit message itself states it fixes or reverts, by widespread conventions only: a `fix:` subject
 * (Conventional Commits), "fixes / closes / resolves #n", a `Fixes: <sha>` trailer, and Git's own revert message.
 * Anything subtler is for later, inferred and labelled as such.
 */
export function classifyMessage(subject: string, body: string): MessageRelations {
  const text = `${subject}\n${body}`;
  const rules: FixRule[] = [];
  if (CONVENTIONAL_FIX.test(subject)) rules.push("conventional");
  const issues = [...new Set([...text.matchAll(ISSUE_KEYWORD)].map((m) => m[1]!))];
  if (issues.length > 0) rules.push("keyword");
  const fixes = [...new Set([...body.matchAll(FIXES_TRAILER)].map((m) => m[1]!.toLowerCase()))];
  if (fixes.length > 0) rules.push("trailer");
  const reverts = REVERTS.exec(body)?.[1]?.toLowerCase() ?? null;
  if (reverts) rules.push("revert");
  return { rules, issues, fixes, reverts };
}

/** Finds the one collected commit an abbreviated id names; null when none or several match. */
function resolver(shas: string[]): (id: string) => string | null {
  const sorted = [...shas].sort();
  return (id) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < id) lo = mid + 1;
      else hi = mid;
    }
    const match = sorted[lo];
    if (!match?.startsWith(id)) return null;
    return sorted[lo + 1]?.startsWith(id) ? null : match; // ambiguous: don't guess
  };
}

/**
 * Rebuilds the project's `fix` nodes (one per reachable commit whose message marks it as a fix or revert) and the
 * `fixes` / `reverts` edges to the commits those messages name. A named commit Buddy doesn't have, or an abbreviation
 * matching several, is kept on the node as unresolved, never guessed. What a message states counts as Documented.
 */
export function rebuildRelations(db: BuddyDb, projectId: string, clock: () => number = Date.now): { fixes: number; links: number } {
  const all = db.select({ sha: kbCommits.sha, subject: kbCommits.subject, body: kbCommits.body, reachable: kbCommits.reachable }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all();
  const resolve = resolver(all.map((c) => c.sha));
  const now = clock();
  return db.transaction(() => {
    db.delete(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, "fix"), eq(kbNodes.origin, "observed"))).run();
    db.delete(kbEdges).where(and(eq(kbEdges.projectId, projectId), inArray(kbEdges.kind, ["fixes", "reverts"]), eq(kbEdges.origin, "observed"))).run();
    let fixes = 0;
    let links = 0;
    const link = (kind: "fixes" | "reverts", from: string, to: string) => {
      links += db.insert(kbEdges).values({ projectId, kind, fromType: "commit", fromId: from, toType: "commit", toId: to, origin: "observed" }).onConflictDoNothing().run().changes;
    };
    for (const c of all) {
      if (!c.reachable) continue;
      const r = classifyMessage(c.subject, c.body);
      if (r.rules.length === 0) continue;
      const unresolved: string[] = [];
      for (const id of r.fixes) {
        const target = resolve(id);
        if (target && target !== c.sha) link("fixes", c.sha, target);
        else unresolved.push(id);
      }
      if (r.reverts) {
        const target = resolve(r.reverts);
        if (target && target !== c.sha) link("reverts", c.sha, target);
        else unresolved.push(r.reverts);
      }
      const attrs = { sha: c.sha, rules: r.rules, issues: r.issues, unresolved, label: "documented" };
      db.insert(kbNodes)
        .values({ id: stableNodeId(projectId, "fix", c.sha), projectId, kind: "fix", key: c.sha, attrs: JSON.stringify(attrs), origin: "observed", createdAt: now, updatedAt: now })
        .run();
      fixes++;
    }
    return { fixes, links };
  });
}
