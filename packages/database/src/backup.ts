import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import Database from "better-sqlite3";
import { knownMigrationCount } from "./connection";

/**
 * Looking at, and restoring from, a Buddy database file. Kept in this package because it is the only one that
 * talks to SQLite. Nothing here opens a file for writing except `restoreDatabaseFile`, which only ever writes
 * the live database path and keeps what it replaces.
 */
export interface BackupInspection {
  ok: boolean;
  /** Why the file can't be used, in a sentence for a person. */
  problem: string | null;
  /** Buddy needs to be upgraded before it can read this file. */
  newerThanThisBuddy: boolean;
  counts: { projects: number; memories: number; sessions: number } | null;
  sizeBytes: number;
}

export function inspectDatabaseFile(file: string): BackupInspection {
  const none = (problem: string, extra: Partial<BackupInspection> = {}): BackupInspection => ({ ok: false, problem, newerThanThisBuddy: false, counts: null, sizeBytes: 0, ...extra });
  if (!existsSync(file)) return none("That file does not exist.");
  const sizeBytes = statSync(file).size;
  let db: Database.Database;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
  } catch {
    return none("That file is not a database Buddy can open.", { sizeBytes });
  }
  try {
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") return none("The database file is damaged (SQLite's integrity check failed).", { sizeBytes });
    const tables = new Set((db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map((t) => t.name));
    if (!tables.has("projects") || !tables.has("__drizzle_migrations")) return none("That file is not a Buddy database.", { sizeBytes });

    const migrations = (db.prepare("select count(*) as n from __drizzle_migrations").get() as { n: number }).n;
    if (migrations > knownMigrationCount()) {
      return none("This backup was made by a newer version of Buddy. Update Buddy before restoring it.", { sizeBytes, newerThanThisBuddy: true });
    }
    const count = (table: string) => (tables.has(table) ? (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n : 0);
    return { ok: true, problem: null, newerThanThisBuddy: false, counts: { projects: count("projects"), memories: count("memories"), sessions: count("sessions") }, sizeBytes };
  } catch {
    return none("That file could not be read as a Buddy database.", { sizeBytes });
  } finally {
    db.close();
  }
}

export interface RestoreResult {
  /** Where the database that was replaced was kept. Null if there was none. */
  previous: string | null;
}

/**
 * Replaces the live database with a backup. The caller must have made sure Buddy is not running. The current
 * database is kept next to it (`buddy.db.before-restore-<time>`) so a restore can itself be undone.
 */
export function restoreDatabaseFile(dbFile: string, backupFile: string, now = new Date()): RestoreResult {
  const check = inspectDatabaseFile(backupFile);
  if (!check.ok) throw new Error(check.problem ?? "That backup can't be used.");

  mkdirSync(dirname(dbFile), { recursive: true });
  let previous: string | null = null;
  if (existsSync(dbFile)) {
    previous = join(dirname(dbFile), `${basename(dbFile)}.before-restore-${now.toISOString().replace(/[:.]/g, "-")}`);
    copyFileSync(dbFile, previous);
  }
  // The write-ahead log belongs to the database being replaced; leaving it would graft old changes onto the backup.
  for (const suffix of ["-wal", "-shm"]) rmSync(dbFile + suffix, { force: true });
  copyFileSync(backupFile, dbFile);
  return { previous };
}
