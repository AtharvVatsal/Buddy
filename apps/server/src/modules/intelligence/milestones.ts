import { and, eq, sql } from "drizzle-orm";
import { kbCommitFiles, kbCommits, kbEdges, kbNodes, kbRefs, type BuddyDb } from "@buddy/database";
import { moduleOf } from "../codeintel/graph";
import type { GitRead } from "./git-history";
import { loadGraph, stableNodeId } from "./history-graph";
import { personByIdentity } from "./people";
import { versionSignals as readVersionSignals } from "./versions";

/** A pause this long between two commits on the default line ends a candidate. */
export const PAUSE_DAYS = 30;
const DAY_MS = 86_400_000;
const MAX_EVENTS = 20;
const TOP = 5;

/** Why a candidate ends, with how that is known: from Git's structure (observed) or stated in a file (documented). */
export type MilestoneEnd =
  | { kind: "tag"; name: string; label: "observed" }
  | { kind: "version"; version: string; path: string; label: "documented" }
  | { kind: "changelog"; version: string; path: string; label: "documented" }
  | { kind: "pause"; days: number; label: "observed" };

export interface MilestoneAttrs {
  candidate: true;
  index: number;
  from: string;
  to: string;
  startedAt: string;
  endedAt: string;
  /** Every commit in the candidate, including the ones merges brought in. */
  commits: number;
  /** Commits on the default line itself. */
  lineCommits: number;
  /** True for the last candidate when nothing ends it yet: work in progress. */
  ongoing: boolean;
  ends: MilestoneEnd[];
  modules: { module: string; commits: number }[];
  people: { name: string; commits: number }[];
  events: {
    merges: { sha: string; branch: string | null; commits: number }[];
    mergeCount: number;
    newModules: { sha: string; module: string }[];
    newModuleCount: number;
  };
}

/** The branch a merge message names (Git's and GitHub's wording), or null. */
export function mergedBranchName(subject: string): string | null {
  return (
    /^Merge branch '([^']+)'/.exec(subject)?.[1] ??
    /^Merge remote-tracking branch '([^']+)'/.exec(subject)?.[1] ??
    /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject)?.[1] ??
    null
  );
}

export interface RebuildMilestonesOptions {
  clock?: () => number;
  versionSignals?: typeof readVersionSignals;
}

/**
 * Rebuilds the project's milestone candidates along the default branch's first-parent line. A candidate ends at a
 * tag, a version change in a root manifest (not the first version: that's where the project started), a new
 * changelog version, or a pause of PAUSE_DAYS days or more; merges and the first appearance of a module are events
 * inside a candidate, never ends, so a history where every change is a merge doesn't shatter. Tags and versions on
 * commits a merge brought in count at that merge. Each candidate is a `milestone` node (stable id from its commit
 * range) with `part_of` edges from all its commits. `tip` null (no default branch) leaves no candidates.
 */
/** Writes per transaction, with a yield after each. */
const WRITES_PER_STEP = 5000;

export async function rebuildMilestones(db: BuddyDb, projectId: string, root: string, tip: string | null, opts: RebuildMilestonesOptions = {}): Promise<GitRead<{ milestones: number }>> {
  const line = tip ? loadGraph(db, projectId).defaultLine(tip) : [];
  const signals = line.length > 0 ? await (opts.versionSignals ?? readVersionSignals)(db, projectId, root) : { ok: true as const, value: [] };
  if (!signals.ok) return signals;

  const commits = new Map(
    db
      .select({ sha: kbCommits.sha, subject: kbCommits.subject, committedAt: kbCommits.committedAt, author: kbCommits.authorIdentityId })
      .from(kbCommits)
      .where(eq(kbCommits.projectId, projectId))
      .all()
      .map((c) => [c.sha, c]),
  );
  const files = new Map<string, string[]>();
  for (const f of db.select({ sha: kbCommitFiles.sha, path: kbCommitFiles.path }).from(kbCommitFiles).where(eq(kbCommitFiles.projectId, projectId)).all()) {
    const list = files.get(f.sha);
    if (list) list.push(f.path);
    else files.set(f.sha, [f.path]);
  }
  const people = personByIdentity(db, projectId);
  await new Promise((r) => setImmediate(r)); // reading every commit's files is the heavy part on a large history

  // which line commit each commit counts at: itself, or the merge that brought it in
  const at = new Map<string, number>();
  line.forEach((c, i) => {
    at.set(c.sha, i);
    for (const b of c.brought) at.set(b, i);
  });
  const ends = new Map<number, MilestoneEnd[]>();
  const addEnd = (i: number, e: MilestoneEnd) => ends.set(i, [...(ends.get(i) ?? []), e]);
  const tags = db
    .select({ name: kbRefs.name, tip: kbRefs.tipSha })
    .from(kbRefs)
    .where(and(eq(kbRefs.projectId, projectId), eq(kbRefs.kind, "tag"), eq(kbRefs.deleted, false)))
    .all()
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const tag of tags) {
    const i = at.get(tag.tip);
    if (i !== undefined) addEnd(i, { kind: "tag", name: tag.name.replace(/^refs\/tags\//, ""), label: "observed" });
  }
  for (const s of signals.value) {
    const i = at.get(s.sha);
    if (i === undefined) continue;
    if (s.kind === "manifest" && s.previous !== null) addEnd(i, { kind: "version", version: s.version, path: s.path, label: "documented" });
    if (s.kind === "changelog") addEnd(i, { kind: "changelog", version: s.version, path: s.path, label: "documented" });
  }
  for (let i = 0; i + 1 < line.length; i++) {
    const gap = commits.get(line[i + 1]!.sha)!.committedAt - commits.get(line[i]!.sha)!.committedAt;
    if (gap >= PAUSE_DAYS * DAY_MS) addEnd(i, { kind: "pause", days: Math.floor(gap / DAY_MS), label: "observed" });
  }

  // cut the line into candidates
  const groups: { start: number; end: number }[] = [];
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (ends.has(i) || i === line.length - 1) {
      groups.push({ start, end: i });
      start = i + 1;
    }
  }

  const seenModules = new Set<string>();
  const now = (opts.clock ?? Date.now)();
  const nodes: { id: string; key: string; attrs: MilestoneAttrs; members: string[] }[] = [];
  groups.forEach((g, gi) => {
    const lineShas = line.slice(g.start, g.end + 1);
    const members: string[] = [];
    const merges: MilestoneAttrs["events"]["merges"] = [];
    const newModules: MilestoneAttrs["events"]["newModules"] = [];
    for (const c of lineShas) {
      members.push(c.sha, ...c.brought);
      if (c.brought.length > 0) merges.push({ sha: c.sha, branch: mergedBranchName(commits.get(c.sha)!.subject), commits: c.brought.length });
      const touched = new Set([c.sha, ...c.brought].flatMap((sha) => (files.get(sha) ?? []).map(moduleOf)));
      const first = seenModules.size === 0; // what the very first commit contains is the start, not news
      for (const m of [...touched].sort()) {
        if (seenModules.has(m)) continue;
        seenModules.add(m);
        if (!first) newModules.push({ sha: c.sha, module: m });
      }
    }
    const moduleCounts = new Map<string, number>();
    const personCounts = new Map<string, number>();
    for (const sha of members) {
      for (const m of new Set((files.get(sha) ?? []).map(moduleOf))) moduleCounts.set(m, (moduleCounts.get(m) ?? 0) + 1);
      const author = commits.get(sha)?.author;
      const person = author ? people.get(author) : undefined;
      if (person) personCounts.set(person.name, (personCounts.get(person.name) ?? 0) + 1);
    }
    const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP);
    const from = lineShas[0]!.sha;
    const to = lineShas.at(-1)!.sha;
    const key = `${from}..${to}`;
    const groupEnds = ends.get(g.end) ?? [];
    nodes.push({
      id: stableNodeId(projectId, "milestone", key),
      key,
      members,
      attrs: {
        candidate: true,
        index: gi + 1,
        from,
        to,
        startedAt: new Date(commits.get(from)!.committedAt).toISOString(),
        endedAt: new Date(commits.get(to)!.committedAt).toISOString(),
        commits: members.length,
        lineCommits: lineShas.length,
        ongoing: gi === groups.length - 1 && groupEnds.length === 0,
        ends: groupEnds,
        modules: top(moduleCounts).map(([module, n]) => ({ module, commits: n })),
        people: top(personCounts).map(([name, n]) => ({ name, commits: n })),
        events: { merges: merges.slice(0, MAX_EVENTS), mergeCount: merges.length, newModules: newModules.slice(0, MAX_EVENTS), newModuleCount: newModules.length },
      },
    });
  });

  await new Promise((r) => setImmediate(r));

  // write only what differs from what is stored, in steps: deleting and re-inserting a part_of edge for every commit
  // (35,000 on Django's main line) held the event loop for seconds
  const storedNodes = new Map(db.select({ id: kbNodes.id, attrs: kbNodes.attrs }).from(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, "milestone"), eq(kbNodes.origin, "observed"))).all().map((x) => [x.id, x.attrs]));
  const storedEdges = new Map(
    db
      .select({ id: kbEdges.id, from: kbEdges.fromId, to: kbEdges.toId })
      .from(kbEdges)
      .where(
        and(
          eq(kbEdges.projectId, projectId),
          eq(kbEdges.kind, "part_of"),
          eq(kbEdges.origin, "observed"),
          sql`${kbEdges.toId} IN (SELECT id FROM kb_nodes WHERE project_id = ${projectId} AND kind = 'milestone')`,
        ),
      )
      .all()
      .map((e) => [`${e.from}\0${e.to}`, e.id]),
  );
  const insertNode = db
    .insert(kbNodes)
    .values({ id: sql.placeholder("id"), projectId, kind: "milestone", key: sql.placeholder("key"), attrs: sql.placeholder("attrs"), origin: "observed", createdAt: now, updatedAt: now })
    .prepare();
  const updateNode = db.update(kbNodes).set({ attrs: sql`${sql.placeholder("attrs")}`, updatedAt: now }).where(eq(kbNodes.id, sql.placeholder("id"))).prepare();
  const deleteNode = db.delete(kbNodes).where(eq(kbNodes.id, sql.placeholder("id"))).prepare();
  const insertEdge = db
    .insert(kbEdges)
    .values({ projectId, kind: "part_of", fromType: "commit", fromId: sql.placeholder("from"), toType: "node", toId: sql.placeholder("to"), origin: "observed" })
    .onConflictDoNothing()
    .prepare();
  const deleteEdge = db.delete(kbEdges).where(eq(kbEdges.id, sql.placeholder("id"))).prepare();

  const writes: (() => void)[] = [];
  for (const n of nodes) {
    const attrs = JSON.stringify(n.attrs);
    const was = storedNodes.get(n.id);
    if (was === undefined) writes.push(() => insertNode.run({ id: n.id, key: n.key, attrs }));
    else if (was !== attrs) writes.push(() => updateNode.run({ id: n.id, attrs }));
    storedNodes.delete(n.id);
    for (const sha of n.members) if (!storedEdges.delete(`${sha}\0${n.id}`)) writes.push(() => insertEdge.run({ from: sha, to: n.id }));
  }
  for (const id of storedEdges.values()) writes.push(() => deleteEdge.run({ id }));
  for (const id of storedNodes.keys()) writes.push(() => deleteNode.run({ id }));
  for (let done = 0; done < writes.length; done += WRITES_PER_STEP) {
    db.transaction(() => {
      for (const w of writes.slice(done, done + WRITES_PER_STEP)) w();
    });
    await new Promise((r) => setImmediate(r));
  }
  return { ok: true, value: { milestones: nodes.length } };
}
