import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { analysisRuns, fileAnalysis, fileImports, fileLinks, files, fileSymbols, type AnalysisRunRow, type BuddyDb } from "@buddy/database";
import type { AnalysisStatus, CodeSummary } from "@buddy/shared";
import { extract, type Extraction } from "./extract";
import { inferTestLinks } from "./infer";
import { grammarFor, parseSource, type GrammarName } from "./parser";
import { ProjectResolver } from "./resolve";

/** Larger files are not parsed (they are almost always generated or vendored). Matches the indexer's line-count limit. */
export const MAX_PARSE_BYTES = 1024 * 1024;
const MAX_CONFIG_BYTES = 256 * 1024;
const BATCH = 24;
const INSERT_CHUNK = 300;
const READ_CONCURRENCY = 12;

export type RootResolver = (projectId: string) => string;

export interface CodeIntelOptions {
  clock?: () => number;
  onError?: (err: unknown, projectId: string) => void;
}

function toStatus(row: AnalysisRunRow): AnalysisStatus {
  return {
    status: row.status,
    phase: row.status === "running" ? row.phase : null,
    startedAt: new Date(row.startedAt).toISOString(),
    finishedAt: row.finishedAt === null ? null : new Date(row.finishedAt).toISOString(),
    filesTotal: row.filesTotal,
    filesParsed: row.filesParsed,
    filesUnchanged: row.filesUnchanged,
    filesFailed: row.filesFailed,
    error: row.error,
  };
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

/** Lets other requests run between batches of CPU-bound parsing. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

interface Candidate {
  path: string;
  size: number;
  mtimeMs: number;
  grammar: GrammarName;
}

interface ResolvedImport {
  specifier: string;
  kind: "import" | "reexport" | "require" | "dynamic";
  line: number;
  optional: boolean;
  toPath: string | null;
  packageName: string | null;
}

type ParseOutcome =
  | { path: string; size: number; mtimeMs: number; state: "parsed" | "syntax_errors"; extraction: Extraction; grammar: GrammarName }
  | { path: string; size: number; mtimeMs: number; state: "too_large" | "unreadable" };

/**
 * Reads the project's source with tree-sitter and keeps what it finds: symbols, imports (resolved to project
 * files where possible) and inferred test links. Runs in the background after indexing, one run per project,
 * and only re-reads files that changed. Source text is never stored; neither are comments or string literals
 * other than the import specifiers.
 */
export class CodeIntelService {
  private readonly active = new Map<string, { promise: Promise<void>; abort: AbortController }>();
  private readonly clock: () => number;

  constructor(
    private readonly db: BuddyDb,
    private readonly resolveRoot: RootResolver,
    private readonly options: CodeIntelOptions = {},
  ) {
    this.clock = options.clock ?? Date.now;
  }

  /** A run that was `running` when the process stopped can never finish: mark it failed. */
  recoverInterrupted(): void {
    this.db
      .update(analysisRuns)
      .set({ status: "failed", phase: null, finishedAt: this.clock(), error: "Analysis was interrupted because Buddy stopped." })
      .where(eq(analysisRuns.status, "running"))
      .run();
  }

  /** Starts a run, or returns the one in progress. Never waits for it. */
  start(projectId: string): AnalysisStatus {
    const root = this.resolveRoot(projectId); // throws not_found for unknown projects
    if (this.active.has(projectId)) return this.status(projectId)!;

    this.db
      .insert(analysisRuns)
      .values({ projectId, status: "running", phase: "parsing", startedAt: this.clock() })
      .onConflictDoUpdate({
        target: analysisRuns.projectId,
        set: { status: "running", phase: "parsing", startedAt: this.clock(), finishedAt: null, filesTotal: 0, filesParsed: 0, filesUnchanged: 0, filesFailed: 0, error: null },
      })
      .run();

    const abort = new AbortController();
    const promise = this.execute(projectId, root, abort.signal)
      .catch((err) => this.options.onError?.(err, projectId))
      .finally(() => this.active.delete(projectId));
    this.active.set(projectId, { promise, abort });
    return this.status(projectId)!;
  }

  status(projectId: string): AnalysisStatus | null {
    const row = this.db.select().from(analysisRuns).where(eq(analysisRuns.projectId, projectId)).get();
    return row ? toStatus(row) : null;
  }

  cancel(projectId: string): void {
    this.active.get(projectId)?.abort.abort();
  }

  async shutdown(): Promise<void> {
    for (const { abort } of this.active.values()) abort.abort();
    await Promise.all([...this.active.values()].map((a) => a.promise));
  }

  /** Resolves when no run is active. For tests and shutdown. */
  async idle(): Promise<void> {
    while (this.active.size > 0) await Promise.all([...this.active.values()].map((a) => a.promise));
  }

  summary(projectId: string): CodeSummary {
    const symbols = this.db.get<{ n: number }>(sql`select count(*) as n from file_symbols where project_id = ${projectId}`)?.n ?? 0;
    const imports =
      this.db.get<{ total: number; internal: number; external: number; unresolved: number }>(sql`
        select count(*) as total,
          coalesce(sum(to_path is not null), 0) as internal,
          coalesce(sum(to_path is null and package_name is not null), 0) as external,
          coalesce(sum(to_path is null and package_name is null and optional = 0), 0) as unresolved
        from file_imports where project_id = ${projectId} and (to_path is not null or optional = 0)`) ?? { total: 0, internal: 0, external: 0, unresolved: 0 };
    const links = this.db.get<{ n: number }>(sql`select count(*) as n from file_links where project_id = ${projectId}`)?.n ?? 0;

    const languages = this.db.all<{ language: string; files: number }>(sql`
      select f.language as language, count(*) as files
      from file_analysis a join files f on f.project_id = a.project_id and f.path = a.path
      where a.project_id = ${projectId} and a.state in ('parsed', 'syntax_errors') and f.language is not null
      group by f.language order by files desc, language asc`);

    const externalPackages = this.db.all<{ name: string; files: number }>(sql`
      select package_name as name, count(distinct from_path) as files
      from file_imports where project_id = ${projectId} and package_name is not null and to_path is null
      group by package_name order by files desc, name asc limit 15`);

    const states = this.db.all<{ state: string; n: number }>(sql`select state, count(*) as n from file_analysis where project_id = ${projectId} group by state`);
    const count = (s: string) => states.find((x) => x.state === s)?.n ?? 0;

    const unsupported = this.db
      .all<{ path: string }>(sql`select path from files where project_id = ${projectId} and kind = 'code'`)
      .filter((f) => grammarFor(f.path) === null).length;

    return {
      analysis: this.status(projectId),
      languages,
      symbols,
      imports,
      inferredLinks: links,
      externalPackages,
      skipped: { tooLarge: count("too_large"), unreadable: count("unreadable"), syntaxErrors: count("syntax_errors") },
      unsupportedCodeFiles: unsupported,
    };
  }

  /**
   * External packages imported by the project's own (non-test) source files, most widely used first. Test-only tooling
   * (vitest, testing libraries) would otherwise top the list for any well-tested project; Node built-ins are left out.
   */
  productionPackages(projectId: string, limit = 8): { name: string; files: number }[] {
    return this.db.all<{ name: string; files: number }>(sql`
      select i.package_name as name, count(distinct i.from_path) as files
      from file_imports i join files f on f.project_id = i.project_id and f.path = i.from_path
      where i.project_id = ${projectId} and i.package_name is not null and i.to_path is null
        and f.is_test = 0 and i.package_name not like 'node:%'
      group by i.package_name order by files desc, name asc limit ${limit}`);
  }

  // ---- the job -------------------------------------------------------------------------------------

  private patch(projectId: string, patch: Partial<typeof analysisRuns.$inferInsert>): void {
    this.db.update(analysisRuns).set(patch).where(eq(analysisRuns.projectId, projectId)).run();
  }

  private async execute(projectId: string, root: string, signal: AbortSignal): Promise<void> {
    try {
      const indexed = this.db
        .select({ path: files.path, size: files.size, mtimeMs: files.mtimeMs, isTest: files.isTest, kind: files.kind })
        .from(files)
        .where(eq(files.projectId, projectId))
        .all();
      const candidates: Candidate[] = [];
      for (const f of indexed) {
        const grammar = f.kind === "code" ? grammarFor(f.path) : null;
        if (grammar) candidates.push({ path: f.path, size: f.size, mtimeMs: f.mtimeMs, grammar });
      }

      // forget everything about files that are gone
      const known = new Set(candidates.map((c) => c.path));
      const analysed = this.db.select().from(fileAnalysis).where(eq(fileAnalysis.projectId, projectId)).all();
      const stale = analysed.filter((a) => !known.has(a.path)).map((a) => a.path);
      this.db.transaction((tx) => {
        for (const part of chunks(stale, 400)) this.forget(tx, projectId, part);
      });

      const done = new Map(analysed.map((a) => [a.path, a]));
      const todo = candidates.filter((c) => {
        const a = done.get(c.path);
        return !a || a.size !== c.size || a.mtimeMs !== c.mtimeMs;
      });
      this.patch(projectId, { filesTotal: candidates.length, filesUnchanged: candidates.length - todo.length });

      // The set of project files is known before anything is parsed, so each file's imports can be resolved as it is
      // read; the linking pass then only has to look again at files that were NOT re-read this time.
      const allPaths = new Set(indexed.map((f) => f.path));
      const resolver = await this.makeResolver(root, allPaths);
      const parsedPaths = new Set<string>();

      let parsed = 0;
      let failed = 0;
      for (const batch of chunks(todo, BATCH)) {
        if (signal.aborted) return;
        const outcomes = await this.parseBatch(root, batch, signal);
        if (signal.aborted) return;
        const imports = await this.resolveOutcomes(resolver, outcomes);
        this.db.transaction((tx) => {
          this.forget(tx, projectId, outcomes.map((o) => o.path), false);
          this.storeBatch(tx, projectId, outcomes, imports);
        });
        for (const o of outcomes) parsedPaths.add(o.path);
        parsed += outcomes.length;
        failed += outcomes.filter((o) => o.state === "too_large" || o.state === "unreadable").length;
        this.patch(projectId, { filesParsed: parsed, filesFailed: failed });
        await breathe();
      }
      if (signal.aborted) return;

      this.patch(projectId, { phase: "linking" });
      await this.link(projectId, resolver, allPaths, new Set(indexed.filter((f) => f.isTest).map((f) => f.path)), parsedPaths, signal);
      if (signal.aborted) return;

      this.patch(projectId, { status: "completed", phase: null, finishedAt: this.clock() });
    } catch (err) {
      if (signal.aborted) return;
      this.options.onError?.(err, projectId);
      this.patch(projectId, { status: "failed", phase: null, finishedAt: this.clock(), error: "Code analysis stopped because of an unexpected error. Details are in the Buddy service log." });
    }
  }

  /** Removes a file's derived rows (and, when `andRecord`, the record that says it was analysed). */
  private forget(tx: Pick<BuddyDb, "delete">, projectId: string, paths: string[], andRecord = true): void {
    if (paths.length === 0) return;
    tx.delete(fileSymbols).where(and(eq(fileSymbols.projectId, projectId), inArray(fileSymbols.path, paths))).run();
    tx.delete(fileImports).where(and(eq(fileImports.projectId, projectId), inArray(fileImports.fromPath, paths))).run();
    if (andRecord) tx.delete(fileAnalysis).where(and(eq(fileAnalysis.projectId, projectId), inArray(fileAnalysis.path, paths))).run();
  }

  /** Stores a whole batch with a handful of statements instead of a few per file. */
  private storeBatch(tx: Pick<BuddyDb, "insert">, projectId: string, outcomes: ParseOutcome[], imports: Map<string, ResolvedImport[]>): void {
    const analysedAt = this.clock();
    const records = outcomes.map((o) => ({ projectId, path: o.path, size: o.size, mtimeMs: o.mtimeMs, state: o.state, analyzedAt: analysedAt }));
    for (const part of chunks(records, INSERT_CHUNK)) {
      tx.insert(fileAnalysis)
        .values(part)
        .onConflictDoUpdate({ target: [fileAnalysis.projectId, fileAnalysis.path], set: { size: sql`excluded.size`, mtimeMs: sql`excluded.mtime_ms`, state: sql`excluded.state`, analyzedAt: sql`excluded.analyzed_at` } })
        .run();
    }

    const symbols = outcomes.flatMap((o) =>
      "extraction" in o ? o.extraction.symbols.map((x) => ({ projectId, path: o.path, name: x.name, kind: x.kind, line: x.line, endLine: x.endLine, exported: x.exported, container: x.container })) : [],
    );
    for (const part of chunks(symbols, INSERT_CHUNK)) tx.insert(fileSymbols).values(part).run();

    const rows = outcomes.flatMap((o) =>
      (imports.get(o.path) ?? [])
        // a guess (Python submodule) that matched no file was only ever a guess: never stored
        .filter((i) => !(i.optional && i.toPath === null))
        .map((i) => ({ projectId, fromPath: o.path, specifier: i.specifier, kind: i.kind, line: i.line, optional: i.optional, toPath: i.toPath, packageName: i.packageName })),
    );
    for (const part of chunks(rows, INSERT_CHUNK)) tx.insert(fileImports).values(part).run();
  }

  private async resolveOutcomes(resolver: ProjectResolver, outcomes: ParseOutcome[]): Promise<Map<string, ResolvedImport[]>> {
    const out = new Map<string, ResolvedImport[]>();
    for (const o of outcomes) {
      if (!("extraction" in o)) continue;
      const list: ResolvedImport[] = [];
      for (const i of o.extraction.imports) {
        const r = await resolver.resolve(o.path, i.specifier, o.grammar);
        list.push({ specifier: i.specifier, kind: i.kind, line: i.line, optional: i.optional, toPath: r.toPath, packageName: r.packageName });
      }
      out.set(o.path, list);
    }
    return out;
  }

  private async parseBatch(root: string, batch: Candidate[], signal: AbortSignal): Promise<ParseOutcome[]> {
    const out: ParseOutcome[] = [];
    for (const group of chunks(batch, READ_CONCURRENCY)) {
      if (signal.aborted) break;
      const read = await Promise.all(group.map((c) => this.read(root, c)));
      for (let i = 0; i < group.length; i++) {
        const c = group[i]!;
        const text = read[i]!;
        const base = { path: c.path, size: c.size, mtimeMs: c.mtimeMs };
        if (text === "too_large" || text === "unreadable") {
          out.push({ ...base, state: text });
          continue;
        }
        const tree = await parseSource(c.grammar, text);
        if (!tree) {
          out.push({ ...base, state: "unreadable" });
          continue;
        }
        try {
          const extraction = extract(c.grammar, tree.rootNode);
          out.push({ ...base, state: extraction.hasErrors ? "syntax_errors" : "parsed", extraction, grammar: c.grammar });
        } finally {
          tree.delete();
        }
      }
    }
    return out;
  }

  /** The file's text, or why it can't be used. Never follows a link out of the project. */
  private async read(root: string, c: Candidate): Promise<string | "too_large" | "unreadable"> {
    if (c.size > MAX_PARSE_BYTES) return "too_large";
    const parts = c.path.split("/");
    if (parts.some((p) => p === ".." || p === "" || p === ".")) return "unreadable";
    const abs = join(root, ...parts);
    try {
      const st = await lstat(abs);
      if (!st.isFile()) return "unreadable";
      if (st.size > MAX_PARSE_BYTES) return "too_large";
      const handle = await open(abs, "r");
      try {
        const buf = Buffer.alloc(st.size);
        const { bytesRead } = await handle.read(buf, 0, st.size, 0);
        return buf.subarray(0, bytesRead).toString("utf8").replace(/^﻿/, "");
      } finally {
        await handle.close();
      }
    } catch {
      return "unreadable";
    }
  }

  private async makeResolver(root: string, all: Set<string>): Promise<ProjectResolver> {
    const readText = async (rel: string): Promise<string | null> => {
      const parts = rel.split("/");
      if (parts.some((p) => p === ".." || p === "" || p === ".")) return null;
      try {
        const abs = join(root, ...parts);
        const st = await lstat(abs);
        if (!st.isFile() || st.size > MAX_CONFIG_BYTES) return null;
        const handle = await open(abs, "r");
        try {
          const buf = Buffer.alloc(st.size);
          const { bytesRead } = await handle.read(buf, 0, st.size, 0);
          return buf.subarray(0, bytesRead).toString("utf8");
        } finally {
          await handle.close();
        }
      } catch {
        return null;
      }
    };
    return ProjectResolver.create(all, readText);
  }

  /**
   * Looks again at the imports of files that were not re-read this run (a file added or removed elsewhere can change
   * what they resolve to), then infers test links. Files parsed this run were resolved as they were read.
   */
  private async link(projectId: string, resolver: ProjectResolver, all: Set<string>, tests: Set<string>, parsedPaths: Set<string>, signal: AbortSignal): Promise<void> {
    const rows = this.db
      .select({ id: fileImports.id, fromPath: fileImports.fromPath, specifier: fileImports.specifier, toPath: fileImports.toPath, packageName: fileImports.packageName })
      .from(fileImports)
      .where(eq(fileImports.projectId, projectId))
      .all();

    const updates: { id: number; toPath: string | null; packageName: string | null }[] = [];
    for (const [n, row] of rows.entries()) {
      if (signal.aborted) return;
      if (parsedPaths.has(row.fromPath)) continue;
      const grammar = grammarFor(row.fromPath);
      if (!grammar) continue;
      const r = await resolver.resolve(row.fromPath, row.specifier, grammar);
      if (r.toPath !== row.toPath || r.packageName !== row.packageName) updates.push({ id: row.id, ...r });
      if (n % 2000 === 1999) await breathe();
    }
    this.db.transaction((tx) => {
      for (const u of updates) tx.update(fileImports).set({ toPath: u.toPath, packageName: u.packageName }).where(eq(fileImports.id, u.id)).run();
      // optional guesses (Python submodules) that didn't resolve to a file were only ever guesses: drop them
      tx.run(sql`delete from file_imports where project_id = ${projectId} and optional = 1 and to_path is null`);
    });

    // inferred links: tests whose names point at a source file the test does not import
    const detected = new Set(
      this.db
        .select({ f: fileImports.fromPath, t: fileImports.toPath })
        .from(fileImports)
        .where(and(eq(fileImports.projectId, projectId), sql`${fileImports.toPath} is not null`))
        .all()
        .map((e) => `${e.f}\0${e.t}`),
    );
    const links = inferTestLinks(all, tests).filter((l) => !detected.has(`${l.from}\0${l.to}`));
    this.db.transaction((tx) => {
      tx.delete(fileLinks).where(eq(fileLinks.projectId, projectId)).run();
      for (const part of chunks(links, INSERT_CHUNK)) tx.insert(fileLinks).values(part.map((l) => ({ projectId, fromPath: l.from, toPath: l.to, reason: l.reason }))).run();
    });
  }
}
