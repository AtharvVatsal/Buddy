import { and, eq, inArray, sql } from "drizzle-orm";
import { kbCommitFiles, kbCommits, kbDocs, kbEdges, kbIdentityLinks, kbPeople, memories, memoryFiles, type BuddyDb } from "@buddy/database";
import type { CommitRef, FileHistory, KnowledgeDoc, MemoryCommits, ModuleHistory, ModuleSummary, PersonCount } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { moduleOf } from "../codeintel/graph";

const TOP_PEOPLE = 10;
const TOP_CHANGES_WITH = 10;
const TOP_FILES = 20;
const MAX_NOTE_COMMITS = 10;
// which link names a person: the developer's confirmation first, then .mailmap, then the identity itself
const LINK_RANK: Record<string, number> = { confirmed: 0, mailmap: 1, own: 2 };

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

  /** Identity id → the person it belongs to (never through a mere suggestion). */
  private people(projectId: string): Map<string, { personId: string; name: string; bot: boolean }> {
    const rows = this.db
      .select({ identityId: kbIdentityLinks.identityId, source: kbIdentityLinks.source, personId: kbPeople.id, name: kbPeople.displayName, bot: kbPeople.isBot })
      .from(kbIdentityLinks)
      .innerJoin(kbPeople, eq(kbPeople.id, kbIdentityLinks.personId))
      .where(and(eq(kbPeople.projectId, projectId), inArray(kbIdentityLinks.source, ["own", "mailmap", "confirmed"])))
      .all()
      .sort((a, b) => LINK_RANK[a.source]! - LINK_RANK[b.source]!);
    const out = new Map<string, { personId: string; name: string; bot: boolean }>();
    for (const r of rows) if (!out.has(r.identityId)) out.set(r.identityId, { personId: r.personId, name: r.name, bot: r.bot });
    return out;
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
