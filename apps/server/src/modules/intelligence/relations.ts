import { and, eq, inArray, sql } from "drizzle-orm";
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
/** Messages classified between two yields to the event loop. */
const COMMITS_PER_STEP = 2000;
/** Writes per transaction, with a yield after each. */
const WRITES_PER_STEP = 5000;

export async function rebuildRelations(db: BuddyDb, projectId: string, clock: () => number = Date.now, opts: { commitsPerStep?: number } = {}): Promise<{ fixes: number; links: number }> {
  const step = opts.commitsPerStep ?? COMMITS_PER_STEP;
  const all = db.select({ sha: kbCommits.sha, subject: kbCommits.subject, body: kbCommits.body, reachable: kbCommits.reachable }).from(kbCommits).where(eq(kbCommits.projectId, projectId)).all();
  const resolve = resolver(all.map((c) => c.sha));
  const now = clock();

  // what the messages say now, worked out a step at a time
  const nodes = new Map<string, { key: string; attrs: string }>(); // stable id → node
  const links = new Map<string, { kind: "fixes" | "reverts"; from: string; to: string }>();
  const link = (kind: "fixes" | "reverts", from: string, to: string) => links.set(`${kind}\0${from}\0${to}`, { kind, from, to });
  for (let n = 0; n < all.length; n++) {
    const c = all[n]!;
    if (n > 0 && n % step === 0) await new Promise((r) => setImmediate(r));
    if (!c.reachable) continue;
    const r = classifyMessage(c.subject, c.body);
    if (r.rules.length === 0) continue;
    const unresolved: string[] = [];
    for (const ref of r.fixes) {
      const target = resolve(ref);
      if (target && target !== c.sha) link("fixes", c.sha, target);
      else unresolved.push(ref);
    }
    if (r.reverts) {
      const target = resolve(r.reverts);
      if (target && target !== c.sha) link("reverts", c.sha, target);
      else unresolved.push(r.reverts);
    }
    nodes.set(stableNodeId(projectId, "fix", c.sha), { key: c.sha, attrs: JSON.stringify({ sha: c.sha, rules: r.rules, issues: r.issues, unresolved, label: "documented" }) });
  }

  // then only what differs from what is stored, in steps: rewriting Django's ~20,000 fix nodes at once held the event
  // loop for seconds, while a run after one new commit changes almost nothing
  const storedNodes = new Map(db.select({ id: kbNodes.id, attrs: kbNodes.attrs }).from(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, "fix"), eq(kbNodes.origin, "observed"))).all().map((x) => [x.id, x.attrs]));
  const storedLinks = new Map(
    db
      .select({ id: kbEdges.id, kind: kbEdges.kind, from: kbEdges.fromId, to: kbEdges.toId })
      .from(kbEdges)
      .where(and(eq(kbEdges.projectId, projectId), inArray(kbEdges.kind, ["fixes", "reverts"]), eq(kbEdges.origin, "observed")))
      .all()
      .map((e) => [`${e.kind}\0${e.from}\0${e.to}`, e.id]),
  );
  const insertNode = db
    .insert(kbNodes)
    .values({ id: sql.placeholder("id"), projectId, kind: "fix", key: sql.placeholder("key"), attrs: sql.placeholder("attrs"), origin: "observed", createdAt: now, updatedAt: now })
    .prepare();
  const updateNode = db.update(kbNodes).set({ attrs: sql`${sql.placeholder("attrs")}`, updatedAt: now }).where(eq(kbNodes.id, sql.placeholder("id"))).prepare();
  const deleteNode = db.delete(kbNodes).where(eq(kbNodes.id, sql.placeholder("id"))).prepare();
  const insertLink = db
    .insert(kbEdges)
    .values({ projectId, kind: sql.placeholder("kind"), fromType: "commit", fromId: sql.placeholder("from"), toType: "commit", toId: sql.placeholder("to"), origin: "observed" })
    .prepare();
  const deleteLink = db.delete(kbEdges).where(eq(kbEdges.id, sql.placeholder("id"))).prepare();

  const writes: (() => void)[] = [];
  for (const [id, n] of nodes) {
    const was = storedNodes.get(id);
    if (was === undefined) writes.push(() => insertNode.run({ id, key: n.key, attrs: n.attrs }));
    else if (was !== n.attrs) writes.push(() => updateNode.run({ id, attrs: n.attrs }));
    storedNodes.delete(id);
  }
  for (const id of storedNodes.keys()) writes.push(() => deleteNode.run({ id }));
  for (const [k, l] of links) {
    if (!storedLinks.delete(k)) writes.push(() => insertLink.run({ kind: l.kind, from: l.from, to: l.to }));
  }
  for (const id of storedLinks.values()) writes.push(() => deleteLink.run({ id }));
  for (let done = 0; done < writes.length; done += WRITES_PER_STEP) {
    db.transaction(() => {
      for (const w of writes.slice(done, done + WRITES_PER_STEP)) w();
    });
    await new Promise((r) => setImmediate(r));
  }
  return { fixes: nodes.size, links: links.size };
}
