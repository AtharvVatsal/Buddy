import { and, eq, like, sql } from "drizzle-orm";
import { fileAnalysis, fileImports, fileLinks, files, fileSymbols, type BuddyDb } from "@buddy/database";
import { FOLDER_LISTING_LIMIT, type FolderListing } from "@buddy/shared";
import type { CodeModule, FileDetail, ModuleMap, RelatedFile, SymbolHit, SymbolSearchResult } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { grammarFor } from "./parser";

/** Folders that group modules rather than being modules themselves: `packages/shared` is a module, `packages` is not. */
const CONTAINER_FOLDERS = new Set(["apps", "packages", "libs", "lib", "services", "modules", "plugins", "projects", "crates", "cmd", "internal", "src", "app", "server", "client"]);
const MAX_MODULES = 60;
const MAX_LINKS_PER_MODULE = 12;

/**
 * The module a path belongs to. A deliberately simple, explainable rule: the first folder, or the first two when
 * the first is a container such as `apps/` or `packages/` (so `apps/web/src/x.ts` is in `apps/web`). Files at the
 * root belong to `(root)`.
 */
export function moduleOf(path: string): string {
  const parts = path.split("/");
  if (parts.length === 1) return "(root)";
  if (parts.length >= 3 && CONTAINER_FOLDERS.has(parts[0]!)) return `${parts[0]}/${parts[1]}`;
  return parts[0]!;
}

export interface Edge {
  from: string;
  to: string;
}

/** Everything the dependency graph is built from, read once per request. */
export class CodeGraph {
  /** file → files it imports (detected, internal). */
  readonly imports = new Map<string, Set<string>>();
  /** file → files that import it (detected, internal). */
  readonly importedBy = new Map<string, Set<string>>();
  /** source file → test files linked by name (inferred). */
  readonly inferredTests = new Map<string, { test: string; reason: string }[]>();
  /** test file → its inferred source files. */
  readonly inferredSources = new Map<string, { source: string; reason: string }[]>();
  readonly isTest = new Set<string>();
  readonly language = new Map<string, string | null>();

  constructor(private readonly db: BuddyDb, readonly projectId: string) {
    for (const f of db.select({ path: files.path, isTest: files.isTest, language: files.language }).from(files).where(eq(files.projectId, projectId)).all()) {
      if (f.isTest) this.isTest.add(f.path);
      this.language.set(f.path, f.language);
    }
    for (const e of db
      .select({ from: fileImports.fromPath, to: fileImports.toPath })
      .from(fileImports)
      .where(and(eq(fileImports.projectId, projectId), sql`${fileImports.toPath} is not null`))
      .all()) {
      if (e.to === null || e.from === e.to) continue;
      add(this.imports, e.from, e.to);
      add(this.importedBy, e.to, e.from);
    }
    for (const l of db.select().from(fileLinks).where(eq(fileLinks.projectId, projectId)).all()) {
      (this.inferredTests.get(l.toPath) ?? this.inferredTests.set(l.toPath, []).get(l.toPath)!).push({ test: l.fromPath, reason: l.reason });
      (this.inferredSources.get(l.fromPath) ?? this.inferredSources.set(l.fromPath, []).get(l.fromPath)!).push({ source: l.toPath, reason: l.reason });
    }
  }

  has(path: string): boolean {
    return this.language.has(path);
  }

  /**
   * Files that depend on `starts` through imports (detected), nearest first, up to `maxDepth` steps and `limit`
   * files. Each carries the distance and the starting file it was reached from.
   */
  dependents(starts: string[], maxDepth: number, limit: number): { path: string; distance: number; via: string }[] {
    const seen = new Map<string, { distance: number; via: string }>();
    for (const s of starts) seen.set(s, { distance: 0, via: s });
    let frontier = [...starts];
    const out: { path: string; distance: number; via: string }[] = [];
    for (let depth = 1; depth <= maxDepth && frontier.length > 0 && out.length < limit; depth++) {
      const next: string[] = [];
      for (const f of frontier) {
        for (const parent of [...(this.importedBy.get(f) ?? [])].sort()) {
          if (seen.has(parent)) continue;
          const via = seen.get(f)!.via;
          seen.set(parent, { distance: depth, via });
          out.push({ path: parent, distance: depth, via });
          next.push(parent);
          if (out.length >= limit) return out;
        }
      }
      frontier = next;
    }
    return out;
  }

  usedBy(path: string): RelatedFile[] {
    return [...(this.importedBy.get(path) ?? [])].sort().map((p) => ({ path: p, origin: "detected" as const, reason: "imports this file", isTest: this.isTest.has(p) }));
  }

  /** Tests for a source file (those that import it, then those whose name matches), or the source files for a test. */
  relatedTests(path: string): RelatedFile[] {
    const out: RelatedFile[] = [];
    const seen = new Set<string>();
    for (const p of [...(this.importedBy.get(path) ?? [])].sort()) {
      if (this.isTest.has(p)) {
        out.push({ path: p, origin: "detected", reason: "this test imports the file", isTest: true });
        seen.add(p);
      }
    }
    for (const t of this.inferredTests.get(path) ?? []) {
      if (!seen.has(t.test)) out.push({ path: t.test, origin: "inferred", reason: t.reason, isTest: true });
    }
    if (this.isTest.has(path)) {
      for (const s of this.inferredSources.get(path) ?? []) out.push({ path: s.source, origin: "inferred", reason: s.reason, isTest: false });
    }
    return out;
  }
}

function add(map: Map<string, Set<string>>, key: string, value: string): void {
  (map.get(key) ?? map.set(key, new Set()).get(key)!).add(value);
}

/** Read-side queries over the stored analysis. */
export class CodeQueries {
  /** One graph per project, rebuilt only when an analysis or an index has finished since it was built. */
  private readonly cache = new Map<string, { key: string; graph: CodeGraph }>();

  constructor(private readonly db: BuddyDb) {}

  /** The indexed files under one folder, in path order (an agent's trailing slash or backslashes are fine). */
  folder(projectId: string, raw: string): FolderListing {
    const path = raw.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
    const prefix = `${path}/`;
    const under = and(eq(files.projectId, projectId), sql`substr(${files.path}, 1, ${prefix.length}) = ${prefix}`);
    const total = path ? (this.db.select({ n: sql<number>`count(*)` }).from(files).where(under).get()?.n ?? 0) : 0;
    if (total === 0) throw AppError.notFound(`"${raw}" isn't a folder in this project's index.`);
    const rows = this.db
      .select({ path: files.path, language: files.language, lines: files.lines, size: files.size, isTest: files.isTest })
      .from(files)
      .where(under)
      .orderBy(files.path)
      .limit(FOLDER_LISTING_LIMIT)
      .all();
    return { path, files: rows, total, truncated: total > rows.length };
  }

  graph(projectId: string): CodeGraph {
    const key = this.db.get<{ k: string }>(sql`
      select coalesce((select finished_at from analysis_runs where project_id = ${projectId} and status = 'completed'), 0) || ':' ||
             coalesce((select max(finished_at) from index_runs where project_id = ${projectId} and status = 'completed'), 0) as k`)?.k;
    const hit = this.cache.get(projectId);
    if (key && hit?.key === key) return hit.graph;
    const graph = new CodeGraph(this.db, projectId);
    // a project that was never analysed has key "0:0"; it is cheap to rebuild and must not stick once analysed
    if (key && key !== "0:0") this.cache.set(projectId, { key, graph });
    return graph;
  }

  /** Forgets a project's graph (called when the project is removed). */
  forget(projectId: string): void {
    this.cache.delete(projectId);
  }

  fileDetail(projectId: string, path: string): FileDetail {
    const file = this.db.select().from(files).where(and(eq(files.projectId, projectId), eq(files.path, path))).get();
    if (!file) throw AppError.notFound("That file is not in the project's index");
    const analysis = this.db.select().from(fileAnalysis).where(and(eq(fileAnalysis.projectId, projectId), eq(fileAnalysis.path, path))).get();
    const supported = file.kind === "code" && grammarFor(path) !== null;
    const graph = this.graph(projectId);

    const symbols = this.db
      .select()
      .from(fileSymbols)
      .where(and(eq(fileSymbols.projectId, projectId), eq(fileSymbols.path, path)))
      .orderBy(fileSymbols.line)
      .all()
      .map((s) => ({ name: s.name, kind: s.kind, line: s.line, endLine: s.endLine, exported: s.exported, container: s.container }));
    const imports = this.db
      .select()
      .from(fileImports)
      .where(and(eq(fileImports.projectId, projectId), eq(fileImports.fromPath, path), sql`(${fileImports.toPath} is not null or ${fileImports.optional} = 0)`))
      .orderBy(fileImports.line, fileImports.id)
      .all()
      .map((i) => ({ specifier: i.specifier, kind: i.kind, line: i.line, to: i.toPath, package: i.packageName }));

    return {
      path,
      language: file.language,
      lines: file.lines,
      isTest: file.isTest,
      state: !supported ? "unsupported" : (analysis?.state ?? "not_analyzed"),
      symbols,
      imports,
      usedBy: graph.usedBy(path),
      relatedTests: graph.relatedTests(path),
    };
  }

  /** Symbols whose name contains `q` (case-insensitive), exact and prefix matches first. */
  findSymbols(projectId: string, q: string, limit = 25): SymbolSearchResult {
    const needle = q.trim().replace(/[%_\\]/g, (c) => `\\${c}`);
    if (!needle) return { symbols: [], truncated: false };
    const rows = this.db
      .select()
      .from(fileSymbols)
      .where(and(eq(fileSymbols.projectId, projectId), like(fileSymbols.name, `%${needle}%`)))
      .limit(500)
      .all();
    const lower = q.trim().toLowerCase();
    const rank = (name: string) => (name.toLowerCase() === lower ? 0 : name.toLowerCase().startsWith(lower) ? 1 : 2);
    const hits: SymbolHit[] = rows
      .map((s) => ({ path: s.path, name: s.name, kind: s.kind, line: s.line, endLine: s.endLine, exported: s.exported, container: s.container }))
      .sort((a, b) => rank(a.name) - rank(b.name) || Number(b.exported) - Number(a.exported) || a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
    return { symbols: hits.slice(0, limit), truncated: hits.length > limit };
  }

  moduleMap(projectId: string): ModuleMap {
    const graph = this.graph(projectId);
    const stats = new Map<string, { files: number; codeFiles: number; lines: number; tests: number }>();
    for (const f of this.db.select({ path: files.path, kind: files.kind, lines: files.lines, isTest: files.isTest }).from(files).where(eq(files.projectId, projectId)).all()) {
      const m = moduleOf(f.path);
      const s = stats.get(m) ?? { files: 0, codeFiles: 0, lines: 0, tests: 0 };
      s.files++;
      if (f.kind === "code") s.codeFiles++;
      s.lines += f.lines ?? 0;
      if (f.isTest) s.tests++;
      stats.set(m, s);
    }

    const symbolCounts = new Map<string, number>();
    for (const r of this.db.all<{ path: string; n: number }>(sql`select path, count(*) as n from file_symbols where project_id = ${projectId} group by path`)) {
      symbolCounts.set(moduleOf(r.path), (symbolCounts.get(moduleOf(r.path)) ?? 0) + r.n);
    }

    const out = new Map<string, Map<string, number>>();
    const into = new Map<string, Map<string, number>>();
    for (const [from, targets] of graph.imports) {
      const a = moduleOf(from);
      for (const to of targets) {
        const b = moduleOf(to);
        if (a === b) continue;
        bump(out, a, b);
        bump(into, b, a);
      }
    }

    const packages = new Map<string, Map<string, Set<string>>>();
    for (const r of this.db.all<{ path: string; pkg: string }>(sql`
      select distinct from_path as path, package_name as pkg from file_imports
      where project_id = ${projectId} and package_name is not null and to_path is null and package_name not like 'node:%'`)) {
      const m = moduleOf(r.path);
      const byPkg = packages.get(m) ?? packages.set(m, new Map()).get(m)!;
      (byPkg.get(r.pkg) ?? byPkg.set(r.pkg, new Set()).get(r.pkg)!).add(r.path);
    }

    const top = (m: Map<string, number> | undefined) =>
      [...(m ?? [])]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, MAX_LINKS_PER_MODULE)
        .map(([module, imports]) => ({ module, imports }));

    const modules: CodeModule[] = [...stats]
      .map(([name, s]) => ({
        name,
        files: s.files,
        codeFiles: s.codeFiles,
        lines: s.lines,
        symbols: symbolCounts.get(name) ?? 0,
        testFiles: s.tests,
        dependsOn: top(out.get(name)),
        usedBy: top(into.get(name)),
        packages: [...(packages.get(name) ?? [])]
          .map(([pkg, from]) => ({ name: pkg, files: from.size }))
          .sort((x, y) => y.files - x.files || x.name.localeCompare(y.name))
          .slice(0, 6),
      }))
      .sort((x, y) => y.codeFiles - x.codeFiles || x.name.localeCompare(y.name));

    return { modules: modules.slice(0, MAX_MODULES), truncated: modules.length > MAX_MODULES };
  }
}

function bump(map: Map<string, Map<string, number>>, a: string, b: string): void {
  const inner = map.get(a) ?? map.set(a, new Map()).get(a)!;
  inner.set(b, (inner.get(b) ?? 0) + 1);
}
