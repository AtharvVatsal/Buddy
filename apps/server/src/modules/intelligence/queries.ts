import { and, eq, inArray, sql } from "drizzle-orm";
import { kbCommitFiles, kbCommitParents, kbCommits, kbDocs, kbEdges, kbNodes, memories, memoryFiles, type BuddyDb } from "@buddy/database";
import type { BranchLine, CommitDetail, CommitRef, FileHistory, HistoryActivity, KnowledgeDoc, MemoryCommits, MilestoneCandidate, ModuleHistory, ModuleSummary, PersonCount } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { activityOf } from "./activity";
import { moduleOf } from "../codeintel/graph";
import type { BranchLineAttrs } from "./branches";
import type { MilestoneAttrs } from "./milestones";
import { personByIdentity, type IdentityPerson } from "./people";

const TOP_PEOPLE = 10;
const TOP_CHANGES_WITH = 10;
const TOP_FILES = 20;
const MAX_NOTE_COMMITS = 10;

interface FileRow {
  /**
   * Breaks ties between commits with the same time (Git keeps seconds). A run stores commits in `rev-list` order,
   * newest first, so of two same-second commits stored by the same run the lower id is the newer. Across runs that
   * can be wrong; such ties are rare.
   */
  commitId: number;
  sha: string;
  path: string;
  added: number | null;
  removed: number | null;
  subject: string;
  authoredAt: number;
  committedAt: number;
  authorIdentityId: string | null;
}

const iso = (ms: number) => new Date(ms).toISOString();
// SQLite LIKE treats % and _ as wildcards: escape them so a module named "my_mod" matches only itself
const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;

/**
 * Answers about a project's history from the knowledge base: per file, per module, per note. Only commits that a
 * branch or tag reaches count. Independent of any UI, so other clients (the agent tools later) can use it too.
 */
export class KnowledgeQueries {
  constructor(private readonly db: BuddyDb) {}

  fileHistory(projectId: string, path: string): FileHistory {
    const rows = this.fileRows(projectId, eq(kbCommitFiles.path, path));
    const renamedFrom = this.db
      .selectDistinct({ oldPath: kbCommitFiles.oldPath })
      .from(kbCommitFiles)
      .where(and(eq(kbCommitFiles.projectId, projectId), eq(kbCommitFiles.path, path), eq(kbCommitFiles.changeKind, "R")))
      .all()
      .map((r) => r.oldPath)
      .filter((p): p is string => p !== null)
      .sort();
    return { path, ...this.summarise(projectId, rows), renamedFrom, changesWith: this.changesWith(projectId, new Set([path])) };
  }

  modules(projectId: string): ModuleSummary[] {
    const people = this.people(projectId);
    const byModule = new Map<string, { files: Set<string>; commits: Set<string>; added: number; removed: number; last: number; persons: Set<string> }>();
    for (const r of this.fileRows(projectId)) {
      const name = moduleOf(r.path);
      let m = byModule.get(name);
      if (!m) byModule.set(name, (m = { files: new Set(), commits: new Set(), added: 0, removed: 0, last: 0, persons: new Set() }));
      m.files.add(r.path);
      m.commits.add(r.sha);
      m.added += r.added ?? 0;
      m.removed += r.removed ?? 0;
      m.last = Math.max(m.last, r.authoredAt);
      const person = r.authorIdentityId ? people.get(r.authorIdentityId) : undefined;
      if (person) m.persons.add(person.personId);
    }
    return [...byModule]
      .map(([module, m]) => ({ module, files: m.files.size, commits: m.commits.size, linesAdded: m.added, linesRemoved: m.removed, lastChangedAt: m.last ? iso(m.last) : null, people: m.persons.size }))
      .sort((a, b) => b.commits - a.commits || (a.module < b.module ? -1 : 1));
  }

  moduleHistory(projectId: string, module: string): ModuleHistory {
    const filter = module === "(root)" ? sql`${kbCommitFiles.path} NOT LIKE '%/%'` : sql`${kbCommitFiles.path} LIKE ${likePrefix(module)} ESCAPE '\\'`;
    const rows = this.fileRows(projectId, filter).filter((r) => moduleOf(r.path) === module);
    const perFile = new Map<string, Set<string>>();
    for (const r of rows) perFile.set(r.path, (perFile.get(r.path) ?? new Set()).add(r.sha));
    const files = [...perFile]
      .map(([path, shas]) => ({ path, commits: shas.size }))
      .sort((a, b) => b.commits - a.commits || (a.path < b.path ? -1 : 1))
      .slice(0, TOP_FILES);
    const inside = new Set(perFile.keys());
    return { module, ...this.summarise(projectId, rows), files, changesWith: this.changesWith(projectId, inside) };
  }

  /** The registered docs, each with the last reachable commit that touched it. */
  docs(projectId: string): KnowledgeDoc[] {
    const docs = this.db.select().from(kbDocs).where(eq(kbDocs.projectId, projectId)).all();
    if (docs.length === 0) return [];
    const people = this.people(projectId);
    const last = new Map<string, FileRow>();
    const paths = docs.map((d) => d.path);
    for (let i = 0; i < paths.length; i += 400) {
      for (const r of this.fileRows(projectId, inArray(kbCommitFiles.path, paths.slice(i, i + 400)))) {
        const seen = last.get(r.path);
        if (!seen || r.committedAt > seen.committedAt || (r.committedAt === seen.committedAt && r.commitId < seen.commitId)) last.set(r.path, r);
      }
    }
    return docs
      .map((d) => {
        const c = last.get(d.path);
        return { path: d.path, blobSha: d.blobSha, kind: d.kind, title: d.title, adrStatus: d.adrStatus, lastCommit: c ? this.ref(c, people) : null };
      })
      .sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  memoryCommits(projectId: string, memoryId: string): MemoryCommits {
    const note = this.db
      .select({ createdAt: memories.createdAt })
      .from(memories)
      .where(and(eq(memories.id, memoryId), eq(memories.projectId, projectId)))
      .get();
    if (!note) throw AppError.notFound("Note not found in this project.");
    const files = this.db
      .select({ path: memoryFiles.path })
      .from(memoryFiles)
      .where(eq(memoryFiles.memoryId, memoryId))
      .all()
      .map((r) => r.path)
      .sort();
    if (files.length === 0) return { files, before: [], after: [], afterCount: 0 };
    const people = this.people(projectId);
    const commits = new Map<string, FileRow>();
    for (const r of this.fileRows(projectId, inArray(kbCommitFiles.path, files))) commits.set(r.sha, r);
    const newestFirst = [...commits.values()].sort((a, b) => b.committedAt - a.committedAt || a.commitId - b.commitId);
    // "after" = landed after the note was written, so it may have changed what the note describes
    const after = newestFirst.filter((c) => c.committedAt > note.createdAt);
    const before = newestFirst.filter((c) => c.committedAt <= note.createdAt);
    return {
      files,
      before: before.slice(0, MAX_NOTE_COMMITS).map((c) => this.ref(c, people)),
      after: after.slice(0, MAX_NOTE_COMMITS).map((c) => this.ref(c, people)),
      afterCount: after.length,
    };
  }

  /** File changes of reachable commits, with each commit's message and author. */
  private fileRows(projectId: string, filter?: ReturnType<typeof eq>): FileRow[] {
    return this.db
      .select({
        commitId: kbCommits.id,
        sha: kbCommitFiles.sha,
        path: kbCommitFiles.path,
        added: kbCommitFiles.added,
        removed: kbCommitFiles.removed,
        subject: kbCommits.subject,
        authoredAt: kbCommits.authoredAt,
        committedAt: kbCommits.committedAt,
        authorIdentityId: kbCommits.authorIdentityId,
      })
      .from(kbCommitFiles)
      .innerJoin(kbCommits, and(eq(kbCommits.projectId, kbCommitFiles.projectId), eq(kbCommits.sha, kbCommitFiles.sha)))
      .where(and(eq(kbCommitFiles.projectId, projectId), eq(kbCommits.reachable, true), filter))
      .all();
  }

  /** The project's milestone candidates, oldest first. */
  milestones(projectId: string): MilestoneCandidate[] {
    const nodes = this.nodes(projectId, "milestone").map((n) => ({ id: n.id, attrs: JSON.parse(n.attrs) as MilestoneAttrs }));
    const refs = this.commitRefs(projectId, nodes.flatMap((n) => [n.attrs.from, n.attrs.to]));
    return nodes
      .sort((a, b) => a.attrs.index - b.attrs.index)
      .map(({ id, attrs: { candidate: _candidate, from, to, ...rest } }) => ({ id, ...rest, from: refs.get(from)!, to: refs.get(to)! }))
      .filter((m) => m.from && m.to);
  }

  /** Branch lines: open ones first (by name), then merged ones, latest merge first. */
  branchLines(projectId: string): BranchLine[] {
    const nodes = this.nodes(projectId, "branch_line").map((n) => ({ id: n.id, key: n.key, attrs: JSON.parse(n.attrs) as BranchLineAttrs }));
    const refs = this.commitRefs(projectId, nodes.flatMap((n) => [n.attrs.tip, ...(n.attrs.mergeSha ? [n.attrs.mergeSha] : [])]));
    const when = (sha: string | null) => (sha ? (refs.get(sha)?.authoredAt ?? "") : "");
    return nodes
      .sort((a, b) =>
        a.attrs.state !== b.attrs.state
          ? a.attrs.state === "open"
            ? -1
            : 1
          : a.attrs.state === "open"
            ? (a.key < b.key ? -1 : 1)
            : when(b.attrs.mergeSha).localeCompare(when(a.attrs.mergeSha)) || (a.key < b.key ? -1 : 1),
      )
      .filter((n) => refs.has(n.attrs.tip))
      .map(({ id, attrs }) => ({
        id,
        state: attrs.state,
        branch: attrs.branch,
        nameFrom: attrs.nameFrom,
        ref: attrs.ref,
        merge: attrs.mergeSha ? (refs.get(attrs.mergeSha) ?? null) : null,
        tip: refs.get(attrs.tip)!,
        commits: attrs.commits,
        divergedAt: attrs.divergedAt,
        partial: attrs.partial,
      }));
  }

  /** Commits per day, week or month over the project's life, up to `until` (ms). */
  activity(projectId: string, until: number): HistoryActivity {
    const rows = this.db
      .select({ authoredAt: kbCommits.authoredAt })
      .from(kbCommits)
      .where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.reachable, true)))
      .all();
    return activityOf(
      rows.map((r) => r.authoredAt),
      until,
    );
  }

  /** The collected commits among full ids, in the order asked; ids it doesn't know are left out. */
  commitList(projectId: string, shas: readonly string[]): CommitRef[] {
    const refs = this.commitRefs(projectId, shas);
    return [...new Set(shas)].flatMap((sha) => refs.get(sha) ?? []);
  }

  /** One commit, by its full or abbreviated id, with its files and what links to it. */
  commit(projectId: string, id: string): CommitDetail {
    const matches = this.db
      .select()
      .from(kbCommits)
      .where(and(eq(kbCommits.projectId, projectId), sql`${kbCommits.sha} LIKE ${`${id}%`}`))
      .limit(2)
      .all();
    if (matches.length === 0) throw AppError.notFound(`No collected commit matches ${id}.`);
    if (matches.length > 1) throw AppError.validation(`${id} matches more than one commit: give more of its id.`);
    const c = matches[0]!;
    const parents = this.db
      .select({ sha: kbCommitParents.parentSha })
      .from(kbCommitParents)
      .where(and(eq(kbCommitParents.projectId, projectId), eq(kbCommitParents.childSha, c.sha)))
      .orderBy(kbCommitParents.position)
      .all()
      .map((p) => p.sha);
    const files = this.db
      .select({ path: kbCommitFiles.path, changeKind: kbCommitFiles.changeKind, oldPath: kbCommitFiles.oldPath, added: kbCommitFiles.added, removed: kbCommitFiles.removed })
      .from(kbCommitFiles)
      .where(and(eq(kbCommitFiles.projectId, projectId), eq(kbCommitFiles.sha, c.sha)))
      .orderBy(kbCommitFiles.path)
      .all();
    const fixNode = this.db
      .select({ attrs: kbNodes.attrs })
      .from(kbNodes)
      .where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, "fix"), eq(kbNodes.key, c.sha)))
      .get();
    const fixAttrs = fixNode ? (JSON.parse(fixNode.attrs) as { rules: string[]; issues: string[]; unresolved: string[] }) : null;
    const links = this.db
      .select({ kind: kbEdges.kind, fromId: kbEdges.fromId, toId: kbEdges.toId })
      .from(kbEdges)
      .where(
        and(
          eq(kbEdges.projectId, projectId),
          inArray(kbEdges.kind, ["fixes", "reverts"]),
          eq(kbEdges.fromType, "commit"),
          eq(kbEdges.toType, "commit"),
          sql`(${kbEdges.fromId} = ${c.sha} OR ${kbEdges.toId} = ${c.sha})`,
        ),
      )
      .all();
    const refs = this.commitRefs(projectId, [c.sha, ...links.flatMap((l) => [l.fromId, l.toId])]);
    const linked = (kind: "fixes" | "reverts", outgoing: boolean) =>
      links
        .filter((l) => l.kind === kind && (outgoing ? l.fromId === c.sha : l.toId === c.sha))
        .map((l) => refs.get(outgoing ? l.toId : l.fromId))
        .filter((r): r is CommitRef => r !== undefined)
        .sort((a, b) => a.authoredAt.localeCompare(b.authoredAt));
    const containers = this.db
      .select({ id: kbNodes.id, kind: kbNodes.kind, attrs: kbNodes.attrs })
      .from(kbEdges)
      .innerJoin(kbNodes, eq(kbNodes.id, kbEdges.toId))
      .where(and(eq(kbEdges.projectId, projectId), eq(kbEdges.kind, "part_of"), eq(kbEdges.fromType, "commit"), eq(kbEdges.fromId, c.sha), eq(kbEdges.toType, "node")))
      .all();
    const milestone = containers.find((n) => n.kind === "milestone");
    return {
      commit: { ...refs.get(c.sha)!, body: c.body, committedAt: iso(c.committedAt), parents, isMerge: c.isMerge, reachable: c.reachable },
      files,
      fix: fixAttrs ? { rules: fixAttrs.rules, issues: fixAttrs.issues, unresolved: fixAttrs.unresolved } : null,
      fixes: linked("fixes", true),
      fixedBy: linked("fixes", false),
      reverts: linked("reverts", true),
      revertedBy: linked("reverts", false),
      milestone: milestone ? { id: milestone.id, index: (JSON.parse(milestone.attrs) as MilestoneAttrs).index } : null,
      branchLines: containers
        .filter((n) => n.kind === "branch_line")
        .map((n) => {
          const a = JSON.parse(n.attrs) as BranchLineAttrs;
          return { id: n.id, state: a.state, branch: a.branch };
        }),
    };
  }

  private nodes(projectId: string, kind: "milestone" | "branch_line") {
    return this.db.select({ id: kbNodes.id, key: kbNodes.key, attrs: kbNodes.attrs }).from(kbNodes).where(and(eq(kbNodes.projectId, projectId), eq(kbNodes.kind, kind))).all();
  }

  /** CommitRefs for the given commits, by sha (unknown ones are left out). */
  private commitRefs(projectId: string, shas: readonly string[]): Map<string, CommitRef> {
    const people = this.people(projectId);
    const out = new Map<string, CommitRef>();
    const unique = [...new Set(shas)];
    for (let i = 0; i < unique.length; i += 500) {
      const rows = this.db
        .select({ sha: kbCommits.sha, subject: kbCommits.subject, authoredAt: kbCommits.authoredAt, authorIdentityId: kbCommits.authorIdentityId })
        .from(kbCommits)
        .where(and(eq(kbCommits.projectId, projectId), inArray(kbCommits.sha, unique.slice(i, i + 500))))
        .all();
      for (const r of rows) out.set(r.sha, { sha: r.sha, subject: r.subject, authoredAt: iso(r.authoredAt), person: (r.authorIdentityId && people.get(r.authorIdentityId)?.name) || null });
    }
    return out;
  }

  private people(projectId: string): Map<string, IdentityPerson> {
    return personByIdentity(this.db, projectId);
  }

  private ref(c: FileRow, people: Map<string, { name: string }>): CommitRef {
    return { sha: c.sha, subject: c.subject, authoredAt: iso(c.authoredAt), person: (c.authorIdentityId && people.get(c.authorIdentityId)?.name) || null };
  }

  /** Commits, first and last, churn and people over a set of file changes (a commit touching several files counts once). */
  private summarise(projectId: string, rows: FileRow[]): Omit<FileHistory, "path" | "renamedFrom" | "changesWith"> {
    const people = this.people(projectId);
    const commits = new Map<string, FileRow>();
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      commits.set(r.sha, r);
      added += r.added ?? 0;
      removed += r.removed ?? 0;
    }
    const ordered = [...commits.values()].sort((a, b) => a.authoredAt - b.authoredAt || a.committedAt - b.committedAt || b.commitId - a.commitId);
    const counts = new Map<string, PersonCount>();
    for (const c of ordered) {
      const p = c.authorIdentityId ? people.get(c.authorIdentityId) : undefined;
      if (!p) continue;
      const entry = counts.get(p.personId) ?? { personId: p.personId, name: p.name, bot: p.bot, commits: 0 };
      entry.commits++;
      counts.set(p.personId, entry);
    }
    return {
      commits: commits.size,
      firstCommit: ordered[0] ? this.ref(ordered[0], people) : null,
      lastCommit: ordered.at(-1) ? this.ref(ordered.at(-1)!, people) : null,
      linesAdded: added,
      linesRemoved: removed,
      people: [...counts.values()].sort((a, b) => b.commits - a.commits || (a.name < b.name ? -1 : 1)).slice(0, TOP_PEOPLE),
    };
  }

  /** Files outside `paths` that change with files in it, by the summed co-change count. */
  private changesWith(projectId: string, paths: Set<string>): { path: string; commits: number }[] {
    if (paths.size === 0) return [];
    const list = [...paths];
    const totals = new Map<string, number>();
    for (let i = 0; i < list.length; i += 400) {
      const chunk = list.slice(i, i + 400);
      const edges = this.db
        .select({ fromId: kbEdges.fromId, toId: kbEdges.toId, weight: kbEdges.weight })
        .from(kbEdges)
        .where(and(eq(kbEdges.projectId, projectId), eq(kbEdges.kind, "co_change"), sql`(${inArray(kbEdges.fromId, chunk)} OR ${inArray(kbEdges.toId, chunk)})`))
        .all();
      for (const e of edges) {
        for (const [mine, other] of [
          [e.fromId, e.toId],
          [e.toId, e.fromId],
        ] as const) {
          if (chunk.includes(mine) && !paths.has(other)) totals.set(other, (totals.get(other) ?? 0) + (e.weight ?? 0));
        }
      }
    }
    return [...totals]
      .map(([path, commits]) => ({ path, commits }))
      .sort((a, b) => b.commits - a.commits || (a.path < b.path ? -1 : 1))
      .slice(0, TOP_CHANGES_WITH);
  }
}
