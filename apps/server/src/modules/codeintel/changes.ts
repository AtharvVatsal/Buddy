import { stat } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { analysisRuns, files, fileAnalysis, memories, memoryFiles, type BuddyDb } from "@buddy/database";
import { DECISION_CATEGORIES, normalizeRelatedFile, type AffectedFile, type ChangeAnalysis, type ChangedFile, type DecisionCheck, type RelatedFile } from "@buddy/shared";
import { clip } from "../../lib/text";
import { runGit } from "../git/run-git";
import { isSecretPath } from "../indexing/exclusions";
import type { CodeQueries } from "./graph";
import { grammarFor } from "./parser";
import { assessRisk } from "./risk";

const MAX_CHANGED = 300;
const MAX_AFFECTED = 200;
const IMPACT_DEPTH = 3;
const MAX_MEMORIES = 12;
const IN_CHUNK = 300;
const MAX_DECISION_CHECKS = 12;
const EXCERPT_CHARS = 280;

export type RootResolver = (projectId: string) => string;

interface RawChange {
  path: string;
  status: ChangedFile["status"];
  added: number | null;
  removed: number | null;
}

/** `git status --porcelain=v1 -z` → changes. Records are `XY path\0`; renames and copies are followed by the old path. */
export function parseStatus(output: string): RawChange[] {
  const tokens = output.split("\0");
  const out: RawChange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    if (t.length < 4) continue;
    const xy = t.slice(0, 2);
    const path = t.slice(3);
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") i++; // skip the original path
    const status: ChangedFile["status"] = xy === "??" ? "untracked" : xy.includes("D") ? "deleted" : xy.includes("R") ? "renamed" : xy.includes("A") ? "added" : "modified";
    out.push({ path, status, added: null, removed: null });
  }
  return out;
}

/** `git diff --numstat -z` → added/removed lines per path (binary files are reported as `-` and skipped). */
export function parseNumstat(output: string): Map<string, { added: number; removed: number }> {
  const tokens = output.split("\0");
  const map = new Map<string, { added: number; removed: number }>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(t);
    if (!m) continue;
    let path = m[3]!;
    if (path === "") {
      path = tokens[i + 2] ?? ""; // rename: "added\tremoved\t\0old\0new"
      i += 2;
    }
    if (m[1] !== "-" && m[2] !== "-" && path) map.set(path, { added: Number(m[1]), removed: Number(m[2]) });
  }
  return map;
}

/**
 * What a change could affect and how much attention it deserves. Everything here is read-only: git is asked for
 * `status` and `diff --numstat`, files are only stat'ed, and the project's code graph is read from the database.
 */
export class ChangeService {
  constructor(
    private readonly db: BuddyDb,
    private readonly resolveRoot: RootResolver,
    private readonly queries: CodeQueries,
    private readonly clock: () => number = Date.now,
  ) {}

  /**
   * @param explicitPaths analyse these files instead of the working tree (used by agents that name what they changed)
   * @param forAgent only memories an agent may see (reviewed ones)
   */
  async analyze(projectId: string, opts: { explicitPaths?: string[]; forAgent?: boolean } = {}): Promise<ChangeAnalysis> {
    const root = this.resolveRoot(projectId);
    let raw: RawChange[];
    let isGitRepo = true;
    if (opts.explicitPaths) {
      raw = [...new Set(opts.explicitPaths.map((p) => normalizeRelatedFile(p)).filter((p): p is string => p !== null && !isSecretPath(p)))].map((path) => ({ path, status: "modified" as const, added: null, removed: null }));
    } else {
      const status = await runGit(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], 20_000, 64 * 1024 * 1024);
      if (!status.ok) {
        isGitRepo = false;
        raw = [];
      } else {
        raw = parseStatus(status.stdout).filter((c) => !isSecretPath(c.path));
        const diff = await runGit(root, ["diff", "HEAD", "--numstat", "-z"], 20_000, 64 * 1024 * 1024);
        if (diff.ok) {
          const counts = parseNumstat(diff.stdout);
          for (const c of raw) {
            const n = counts.get(c.path);
            if (n) Object.assign(c, n);
          }
        }
      }
    }
    const truncated = raw.length > MAX_CHANGED;
    raw = raw.sort((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_CHANGED);

    const meta = new Map<string, { language: string | null; isTest: boolean; lines: number | null; kind: string }>();
    for (const part of chunks(raw.map((c) => c.path), IN_CHUNK)) {
      for (const f of this.db.select().from(files).where(and(eq(files.projectId, projectId), inArray(files.path, part))).all()) meta.set(f.path, { language: f.language, isTest: f.isTest, lines: f.lines, kind: f.kind });
    }
    const analysedStates = new Map<string, string>();
    for (const part of chunks(raw.map((c) => c.path), IN_CHUNK)) {
      for (const a of this.db.select().from(fileAnalysis).where(and(eq(fileAnalysis.projectId, projectId), inArray(fileAnalysis.path, part))).all()) analysedStates.set(a.path, a.state);
    }

    const graph = this.queries.graph(projectId);
    const run0 = this.db.select().from(analysisRuns).where(eq(analysisRuns.projectId, projectId)).get();
    const analysisCompletedAt = run0?.status === "completed" && run0.finishedAt ? run0.finishedAt : null;
    const changed: ChangedFile[] = raw.map((c) => {
      const m = meta.get(c.path);
      const state = analysedStates.get(c.path);
      const added = c.added ?? (c.status === "untracked" || c.status === "added" ? (m?.lines ?? null) : null);
      return {
        path: c.path,
        status: c.status,
        added,
        removed: c.removed ?? (added !== null && c.status === "untracked" ? 0 : null),
        language: m?.language ?? null,
        isTest: m?.isTest ?? graph.isTest.has(c.path),
        // a deleted file has no source left to read, but who imported it is known from the last analysis
        analyzed: c.status === "deleted" ? analysisCompletedAt !== null : state === "parsed" || state === "syntax_errors",
        directDependents: graph.importedBy.get(c.path)?.size ?? 0,
      };
    });

    // ---- who is affected --------------------------------------------------------------------------------
    const changedSet = new Set(changed.map((c) => c.path));
    const reached = graph.dependents([...changedSet], IMPACT_DEPTH, MAX_AFFECTED + changed.length).filter((d) => !changedSet.has(d.path));
    const affectedTruncated = reached.length > MAX_AFFECTED;
    const affected: AffectedFile[] = reached.slice(0, MAX_AFFECTED).map((d) => ({ ...d, isTest: graph.isTest.has(d.path) }));
    const directCount = affected.filter((a) => a.distance === 1).length;

    // ---- tests ---------------------------------------------------------------------------------------------
    const relatedTests: (RelatedFile & { forFile: string })[] = [];
    const seenTest = new Set<string>();
    const sourceChanged = changed.filter((c) => !c.isTest && c.status !== "deleted" && grammarFor(c.path) !== null);
    const withoutTests: string[] = [];
    let withTests = 0;
    for (const c of changed) {
      if (c.isTest) continue;
      const own = graph.relatedTests(c.path).filter((r) => r.isTest);
      for (const r of own) {
        const key = `${r.path}\0${c.path}`;
        if (!seenTest.has(key)) {
          seenTest.add(key);
          relatedTests.push({ ...r, forFile: c.path });
        }
      }
    }
    for (const c of sourceChanged) {
      const covered = relatedTests.some((r) => r.forFile === c.path) || affected.some((a) => a.isTest && a.via === c.path);
      if (covered) withTests++;
      else withoutTests.push(c.path);
    }
    for (const a of affected) {
      if (!a.isTest || a.distance === 1) continue; // direct importers are already listed with their reason
      const key = `${a.path}\0${a.via}`;
      if (!seenTest.has(key) && !relatedTests.some((r) => r.path === a.path)) {
        seenTest.add(key);
        relatedTests.push({ path: a.path, origin: "detected", reason: `reaches ${a.via} through ${a.distance} steps of imports`, isTest: true, forFile: a.via });
      }
    }

    // ---- memories linked to the changed files --------------------------------------------------------------
    const paths = changed.map((c) => c.path);
    const memoryRows: ChangeAnalysis["memories"] = [];
    const lessons: { title: string; path: string }[] = [];
    const deleted = new Set(changed.filter((c) => c.status === "deleted").map((c) => c.path));
    const decisionById = new Map<string, DecisionCheck & { updatedAt: number }>();
    if (paths.length > 0) {
      for (const part of chunks(paths, IN_CHUNK)) {
        const rows = this.db
          .select({ id: memories.id, title: memories.title, category: memories.category, verified: memories.verified, status: memories.status, content: memories.content, path: memoryFiles.path, updatedAt: memories.updatedAt })
          .from(memoryFiles)
          .innerJoin(memories, eq(memories.id, memoryFiles.memoryId))
          .where(and(eq(memories.projectId, projectId), ne(memories.status, "archived"), inArray(memoryFiles.path, part), opts.forAgent ? eq(memories.verified, true) : sql`1 = 1`))
          .all();
        for (const r of rows) {
          memoryRows.push({ id: r.id, title: r.title, category: r.category, verified: r.verified, path: r.path });
          if (r.category === "debugging_lesson" || r.category === "known_issue") lessons.push({ title: r.title, path: r.path });
          if (isDecisionCategory(r.category) && r.status !== "archived") {
            const check = decisionById.get(r.id) ?? { id: r.id, title: r.title, category: r.category, status: r.status, verified: r.verified, excerpt: clip(r.content.trim(), EXCERPT_CHARS).text, paths: [], deletedPaths: [], updatedAt: r.updatedAt };
            check.paths.push(r.path);
            if (deleted.has(r.path)) check.deletedPaths.push(r.path);
            decisionById.set(r.id, check);
          }
        }
      }
    }
    const decisionChecks: DecisionCheck[] = [...decisionById.values()]
      // restrictions first (the rules most easily broken by accident), reviewed before unreviewed, then newest
      .sort((a, b) => DECISION_CATEGORIES.indexOf(a.category) - DECISION_CATEGORIES.indexOf(b.category) || Number(b.verified) - Number(a.verified) || b.updatedAt - a.updatedAt)
      .slice(0, MAX_DECISION_CHECKS)
      .map(({ updatedAt: _u, ...c }) => ({ ...c, paths: c.paths.sort(), deletedPaths: c.deletedPaths.sort() }));

    // ---- test evidence and history from recorded sessions ----------------------------------------------------
    const changedAt = await this.newestChange(root, changed.filter((c) => c.status !== "deleted").map((c) => c.path));
    const run = changedAt === null ? null : this.db.get<{ at: number; ok: number | null }>(sql`
      select e.at as at, e.ok as ok from session_events e join sessions s on s.id = e.session_id
      where s.project_id = ${projectId} and e.command_category = 'test' and e.at > ${changedAt}
      order by e.at desc, e.seq desc limit 1`);
    const testEvidence = {
      changedAt: changedAt === null ? null : new Date(changedAt).toISOString(),
      testRunObserved: run !== null && run !== undefined,
      lastResult: run ? (run.ok === null ? ("not_reported" as const) : run.ok ? ("passed" as const) : ("failed" as const)) : null,
      lastAt: run ? new Date(run.at).toISOString() : null,
    };

    const sessionsRecorded = (this.db.get<{ n: number }>(sql`select count(*) as n from sessions where project_id = ${projectId}`)?.n ?? 0) > 0;

    let history = { failedToolCalls: 0, sessions: 0, files: [] as string[] };
    for (const part of chunks(paths, IN_CHUNK)) {
      const rows = this.db.all<{ path: string; n: number; sessions: number }>(sql`
        select e.path as path, count(*) as n, count(distinct e.session_id) as sessions
        from session_events e join sessions s on s.id = e.session_id
        where s.project_id = ${projectId} and e.kind = 'tool' and e.ok = 0 and e.path in (${sql.join(part.map((p) => sql`${p}`), sql`, `)})
        group by e.path`);
      history = {
        failedToolCalls: history.failedToolCalls + rows.reduce((s, r) => s + r.n, 0),
        sessions: Math.max(history.sessions, ...rows.map((r) => r.sessions), 0),
        files: [...history.files, ...rows.map((r) => r.path)],
      };
    }

    // ---- the analysis this rests on --------------------------------------------------------------------------
    const risk =
      changed.length === 0
        ? null
        : assessRisk({
            changed: changed.map((c) => ({ path: c.path, status: c.status, added: c.added, removed: c.removed, isTest: c.isTest, analyzed: c.analyzed, supported: grammarFor(c.path) !== null })),
            dependents: { count: affected.length, direct: directCount, examples: affected.filter((a) => !a.isTest).slice(0, 4).map((a) => a.path) },
            sourceFilesWithoutTests: withoutTests,
            sourceFilesWithTests: withTests,
            testsChanged: changed.some((c) => c.isTest),
            testRun: { observed: testEvidence.testRunObserved, lastResult: testEvidence.lastResult },
            sessionsRecorded,
            history,
            linkedLessons: lessons,
            analysisStale: analysisCompletedAt !== null && changedAt !== null && changedAt > analysisCompletedAt,
            analysisMissing: analysisCompletedAt === null,
          });

    return {
      isGitRepo,
      analysisCompletedAt: analysisCompletedAt === null ? null : new Date(analysisCompletedAt).toISOString(),
      changed,
      changedTruncated: truncated,
      affected,
      affectedTruncated,
      relatedTests,
      memories: memoryRows.sort((a, b) => Number(b.verified) - Number(a.verified) || a.title.localeCompare(b.title)).slice(0, MAX_MEMORIES),
      decisionChecks,
      testEvidence,
      history,
      risk,
    };
  }

  /** The newest modification time among existing changed files (stat only; nothing is read), or null. */
  private async newestChange(root: string, paths: string[]): Promise<number | null> {
    let newest: number | null = null;
    for (const rel of paths.slice(0, 100)) {
      const parts = rel.split("/");
      if (parts.some((p) => p === ".." || p === "" || p === ".")) continue;
      try {
        const st = await stat(join(root, ...parts));
        if (st.isFile() && (newest === null || st.mtimeMs > newest)) newest = Math.floor(st.mtimeMs);
      } catch {
        /* deleted or unreadable */
      }
    }
    return newest;
  }
}

function isDecisionCategory(c: string): c is DecisionCheck["category"] {
  return (DECISION_CATEGORIES as readonly string[]).includes(c);
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}
