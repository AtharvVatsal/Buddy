import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { knownMigrationCount, openDatabase } from "../src/connection";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));

/**
 * The numbers of migrations a real Buddy database can have had: each is the state at a commit that added migrations
 * (0002 and 0003 arrived together, so "3" never existed). A database at any of these must open with the current code,
 * keep its data, and end up at the current schema.
 */
const SHIPPED_LEVELS = [1, 2, 4, 5, 6, 7, 8, 9];

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "buddy-upgrade-"));
  dirs.push(d);
  return d;
};

/** A database file as an older Buddy left it: only the first `level` migrations applied, with data of that era. */
function databaseAt(level: number): string {
  const dir = tempDir();
  const migrations = join(dir, "migrations");
  cpSync(MIGRATIONS, migrations, { recursive: true });
  const journalFile = join(migrations, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: unknown[] };
  writeFileSync(journalFile, JSON.stringify({ ...journal, entries: journal.entries.slice(0, level) }));

  const file = join(dir, "buddy.db");
  const sqlite = new Database(file);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite), { migrationsFolder: migrations });

  // rows written with the columns each table had at the time
  sqlite.exec(`insert into projects (id, name, root_path, created_at, updated_at) values ('p1', 'shop', '/work/shop', 1, 1)`);
  if (level >= 2) sqlite.exec(`insert into files (project_id, path, size, mtime_ms, language, kind, lines, is_test, indexed_at) values ('p1', 'src/a.ts', 10, 1, 'TypeScript', 'code', 1, 0, 1)`);
  if (level >= 4) {
    sqlite.exec(`insert into memories (id, project_id, category, title, content, reason, status, pinned, verified, created_at, updated_at)
      values ('m1', 'p1', 'decision', 'Use PostgreSQL for orders', 'Orders need transactions.', null, 'active', 1, 1, 1, 1)`);
    sqlite.exec(`insert into memory_files (memory_id, path) values ('m1', 'src/a.ts')`);
  }
  if (level >= 5) {
    sqlite.exec(`insert into sessions (id, project_id, agent, external_id, started_at, ended_at, last_event_at, end_reason) values ('s1', 'p1', 'claude-code', 'ext-1', 1, null, 2, null)`);
    sqlite.exec(`insert into session_events (uid, session_id, at, kind, interrupted, sensitive) values ('u1', 's1', 1, 'session_start', 0, 0)`);
  }
  if (level >= 7) sqlite.exec(`insert into app_settings (key, value, updated_at) values ('privacy', '{"recordSessions":false,"sessionRetentionDays":30}', 1)`);
  if (level >= 8) sqlite.exec(`update projects set description = 'A furniture shop.' where id = 'p1'`);
  sqlite.close();
  return file;
}

describe("upgrading a database left by an older Buddy", () => {
  it("knows every migration that exists", () => {
    expect(knownMigrationCount()).toBeGreaterThan(Math.max(...SHIPPED_LEVELS));
  });

  it.each(SHIPPED_LEVELS)("from %i migrations: opens, keeps every row, and reaches the current schema", (level) => {
    const file = databaseAt(level);
    const handle = openDatabase(file);
    const raw = new Database(file, { readonly: true });
    try {
      const one = <T>(q: string) => raw.prepare(q).get() as T;
      expect(one<{ n: number }>("select count(*) as n from __drizzle_migrations").n).toBe(knownMigrationCount());

      const project = one<{ name: string; description: string | null }>("select name, description from projects where id = 'p1'");
      expect(project).toEqual({ name: "shop", description: level >= 8 ? "A furniture shop." : null });
      if (level >= 2) expect(one<{ n: number }>("select count(*) as n from files").n).toBe(1);
      if (level >= 4) {
        // the full-text index finds a note written before any later migration ran
        expect(one<{ rowid: number } | undefined>("select rowid from memories_fts where memories_fts match 'postgresql'")).toBeDefined();
        expect(one<{ path: string }>("select path from memory_files where memory_id = 'm1'").path).toBe("src/a.ts");
      }
      if (level >= 5) expect(one<{ n: number }>("select count(*) as n from session_events where session_id = 's1'").n).toBe(1);
      if (level >= 7) expect(JSON.parse(one<{ value: string }>("select value from app_settings where key = 'privacy'").value)).toEqual({ recordSessions: false, sessionRetentionDays: 30 });

      // tables added after this level exist and are usable
      expect(one<{ n: number }>("select count(*) as n from context_deliveries").n).toBe(0);
      expect(one<{ n: number }>("select count(*) as n from file_symbols").n).toBe(0);
    } finally {
      raw.close();
      handle.close();
    }
    // opening again is a no-op
    openDatabase(file).close();
  });

  it("keeps an architecture diagram made before views existed", () => {
    // 20 migrations: the state at which each project had at most one diagram, in architecture_diagrams
    const file = databaseAt(20);
    const before = new Database(file);
    before
      .prepare(
        `insert into architecture_diagrams (project_id, id, created_at, model, prompt_version, instructions, explanation, graph, adjustments, coverage, context, basis)
         values ('p1', 'd1', 5, 'mistral:latest', 'architecture-4', 'show the store', 'A tea shop.', ?, '["a change"]', '{"codeFiles":8,"inComponents":6}', '{"local":true}', '{"undrawn":[]}')`,
      )
      .run(JSON.stringify({ groups: [], nodes: [{ id: "api" }], edges: [] }));
    before.close();

    openDatabase(file).close();
    const raw = new Database(file, { readonly: true });
    try {
      const rows = raw.prepare("select * from architecture_views").all();
      expect(rows).toEqual([
        {
          id: "d1",
          project_id: "p1",
          scope: "",
          made_by: "model",
          created_at: 5,
          model: "mistral:latest",
          prompt_version: "architecture-4",
          instructions: "show the store",
          explanation: "A tea shop.",
          graph: JSON.stringify({ groups: [], nodes: [{ id: "api" }], edges: [] }),
          adjustments: '["a change"]',
          coverage: '{"codeFiles":8,"inComponents":6}',
          context: '{"local":true}',
          basis: '{"undrawn":[]}',
        },
      ]);
      expect(raw.prepare("select name from sqlite_master where name = 'architecture_diagrams'").get()).toBeUndefined();
    } finally {
      raw.close();
    }
  });

  it("deleting an upgraded project still cascades to everything that belongs to it", () => {
    const file = databaseAt(5);
    const handle = openDatabase(file);
    handle.close();
    const raw = new Database(file);
    raw.pragma("foreign_keys = ON");
    raw.exec("delete from projects where id = 'p1'");
    for (const table of ["files", "memories", "memory_files", "sessions", "session_events"]) {
      expect((raw.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n, table).toBe(0);
    }
    expect(raw.prepare("select count(*) as n from memories_fts where memories_fts match 'postgresql'").get()).toEqual({ n: 0 });
    raw.close();
  });
});
