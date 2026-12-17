import { and, eq, isNull, ne, sql, type SQLWrapper } from "drizzle-orm";
import { fileImports, files, fileSymbols, kbCommitFiles, kbCommits, kbSnapshots, memories, memoryFiles, type BuddyDb } from "@buddy/database";
import { PROFILE_LIMITS, type ComponentProfile } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isArchitectureFile } from "./outline";
import { isStandardLibrary } from "./stdlib";

const DAY_MS = 86_400_000;
const RECENT_DAYS = 30;
/** Names too common to tie a test to one file by. */
const GENERIC_STEMS = new Set(["index", "__init__", "main", "mod", "lib", "init"]);

/** A path as the index writes it; an agent's trailing slash or backslashes are fine. */
export const indexPath = (raw: string) => raw.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");

/** SQL: whether a path column is the given path or under it, compared exactly (no LIKE, so `%` and `_` are plain). */
const atOrUnder = (column: SQLWrapper, path: string) => sql`(${column} = ${path} or substr(${column}, 1, ${path.length + 1}) = ${`${path}/`})`;

/** What a file is called without its folders and extensions, lowercased. */
const stemOf = (path: string) => (path.slice(path.lastIndexOf("/") + 1).split(".")[0] ?? "").toLowerCase();

/** The file a test file is named after: `orders.test.ts`, `test_orders.py`, `orders_test.go`, `OrdersTest.java`. */
function testedStem(path: string): string | null {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const parts = base.split(".");
  if (parts.length > 2 && parts.slice(1, -1).some((p) => /^(test|spec)s?$/i.test(p))) return parts[0]!.toLowerCase();
  const name = parts[0]!;
  const m = /^test_(.+)$/i.exec(name) ?? /^(.+)_(?:test|spec)s?$/i.exec(name) ?? /^(.+?)(?:Test|Tests|Spec)$/.exec(name);
  return m ? m[1]!.toLowerCase() : null;
}

const capped = <T>(list: T[], limit: number): [T[], number] => [list.slice(0, limit), Math.max(0, list.length - limit)];

/**
 * What Buddy knows about one folder or file: its size, the files the rest of the project relies on, likely entry
 * points, what it exports and imports from outside, its tests, its recent History and the Memory notes about it.
 * Computed from what is stored; nothing is sent anywhere, and nothing is guessed that isn't labelled as inferred.
 */
export function componentProfile(db: BuddyDb, projectId: string, raw: string, now: number): ComponentProfile {
  const path = indexPath(raw);
  const rows = path
    ? db
        .select({ path: files.path, kind: files.kind, language: files.language, lines: files.lines, isTest: files.isTest })
        .from(files)
        .where(and(eq(files.projectId, projectId), atOrUnder(files.path, path)))
        .all()
    : [];
  if (rows.length === 0) throw AppError.notFound(`"${raw}" isn't in this project's index.`);
  const kind = rows.some((r) => r.path === path) ? "file" : "folder";
  const isInside = (p: string) => p === path || p.startsWith(`${path}/`);

  const code = rows.filter((r) => isArchitectureFile({ path: r.path, language: r.kind === "code" ? r.language : null, isTest: r.isTest })).sort((a, b) => a.path.localeCompare(b.path));
  const codePaths = new Set(code.map((r) => r.path));
  const languages = new Map<string, number>();
  for (const r of code) languages.set(r.language!, (languages.get(r.language!) ?? 0) + 1);

  // who imports its files: tests don't count, so a file only its tests use is still a likely entry point
  const tests = new Set(db.select({ path: files.path }).from(files).where(and(eq(files.projectId, projectId), eq(files.isTest, true))).all().map((r) => r.path));
  const importers = new Map<string, Set<string>>();
  for (const i of db
    .select({ from: fileImports.fromPath, to: fileImports.toPath })
    .from(fileImports)
    .where(and(eq(fileImports.projectId, projectId), atOrUnder(fileImports.toPath, path)))
    .all()) {
    if (i.to === null || !codePaths.has(i.to) || i.from === i.to || tests.has(i.from)) continue;
    (importers.get(i.to) ?? importers.set(i.to, new Set()).get(i.to)!).add(i.from);
  }
  const outsideImporters = (f: string) => [...(importers.get(f) ?? [])].filter((x) => !isInside(x)).length;
  const keyFiles = code
    .map((r) => ({ path: r.path, importedBy: outsideImporters(r.path) }))
    .filter((k) => k.importedBy > 0)
    .sort((a, b) => b.importedBy - a.importedBy || a.path.localeCompare(b.path));
  const entryPoints = code.filter((r) => (importers.get(r.path)?.size ?? 0) === 0).map((r) => ({ path: r.path, reason: "nothing in the project imports it" }));

  const namesOf = new Map<string, string[]>();
  for (const s of db
    .select({ path: fileSymbols.path, name: fileSymbols.name })
    .from(fileSymbols)
    .where(and(eq(fileSymbols.projectId, projectId), eq(fileSymbols.exported, true), isNull(fileSymbols.container), atOrUnder(fileSymbols.path, path)))
    .all()) {
    (namesOf.get(s.path) ?? namesOf.set(s.path, []).get(s.path)!).push(s.name);
  }
  const exportsList: string[] = [];
  for (const k of keyFiles) for (const n of [...(namesOf.get(k.path) ?? [])].sort()) if (!exportsList.includes(n)) exportsList.push(n);

  const packageFiles = new Map<string, Set<string>>();
  for (const p of db
    .select({ from: fileImports.fromPath, name: fileImports.packageName })
    .from(fileImports)
    .where(and(eq(fileImports.projectId, projectId), isNull(fileImports.toPath), atOrUnder(fileImports.fromPath, path)))
    .all()) {
    if (p.name === null || p.name.startsWith("node:") || !codePaths.has(p.from) || isStandardLibrary(p.from, p.name)) continue;
    (packageFiles.get(p.name) ?? packageFiles.set(p.name, new Set()).get(p.name)!).add(p.from);
  }
  const packages = [...packageFiles].map(([name, fs]) => ({ name, files: fs.size })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));

  // tests inside it, then tests elsewhere named after one of its code files
  const stems = new Set([...codePaths].map(stemOf).filter((s) => s && !GENERIC_STEMS.has(s)));
  const testsInside = rows.filter((r) => r.isTest).map((r) => r.path).sort();
  const testsLinked = [...tests].filter((t) => !isInside(t) && stems.has(testedStem(t) ?? "")).sort();

  const collected = db.select({ id: kbSnapshots.id }).from(kbSnapshots).where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed"))).limit(1).get() !== undefined;
  const commits = (since: number | null) =>
    db
      .select({ n: sql<number>`count(distinct ${kbCommits.sha})`, last: sql<number | null>`max(${kbCommits.committedAt})` })
      .from(kbCommitFiles)
      .innerJoin(kbCommits, and(eq(kbCommits.projectId, kbCommitFiles.projectId), eq(kbCommits.sha, kbCommitFiles.sha)))
      .where(and(eq(kbCommitFiles.projectId, projectId), eq(kbCommits.reachable, true), atOrUnder(kbCommitFiles.path, path), since === null ? undefined : sql`${kbCommits.committedAt} >= ${since}`))
      .get();
  const lastAt = collected ? (commits(null)?.last ?? null) : null;
  const recent = { collected, commits30d: collected ? (commits(now - RECENT_DAYS * DAY_MS)?.n ?? 0) : 0, lastAt: lastAt === null ? null : new Date(lastAt).toISOString() };

  const noteRows = db
    .selectDistinct({ id: memories.id, title: memories.title, category: memories.category, status: memories.status, verified: memories.verified, updatedAt: memories.updatedAt })
    .from(memories)
    .innerJoin(memoryFiles, eq(memoryFiles.memoryId, memories.id))
    .where(and(eq(memories.projectId, projectId), ne(memories.status, "archived"), atOrUnder(memoryFiles.path, path)))
    .all()
    .sort((a, b) => (a.status === b.status ? b.updatedAt - a.updatedAt : a.status === "active" ? -1 : 1));
  const notes = noteRows.map((n) => ({ id: n.id, title: n.title, category: n.category, status: n.status as "active" | "outdated", reviewed: n.verified }));

  const [keyShown, keyMore] = capped(keyFiles, PROFILE_LIMITS.keyFiles);
  const [entryShown, entryMore] = capped(entryPoints, PROFILE_LIMITS.entryPoints);
  const [exportsShown, exportsMore] = capped(exportsList, PROFILE_LIMITS.exports);
  const [packagesShown, packagesMore] = capped(packages, PROFILE_LIMITS.packages);
  const [testPaths, testsMore] = capped([...testsInside, ...testsLinked], PROFILE_LIMITS.tests);
  const [notesShown, notesMore] = capped(notes, PROFILE_LIMITS.notes);
  return {
    path,
    kind,
    codeFiles: code.length,
    lines: code.reduce((n, r) => n + (r.lines ?? 0), 0),
    languages: [...languages].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l),
    keyFiles: keyShown,
    entryPoints: entryShown,
    exports: exportsShown,
    packages: packagesShown,
    tests: { inside: testsInside.length, linked: testsLinked.length, paths: testPaths },
    recent,
    notes: notesShown,
    more: { keyFiles: keyMore, entryPoints: entryMore, exports: exportsMore, packages: packagesMore, tests: testsMore, notes: notesMore },
  };
}
