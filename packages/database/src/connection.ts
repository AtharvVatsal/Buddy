import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type BuddyDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  db: BuddyDb;
  /** True when a trivial query succeeds; used by the health endpoint. */
  ping(): boolean;
  /** A consistent copy of the live database (SQLite's online backup, safe while Buddy is running). */
  backupTo(destination: string): Promise<void>;
  close(): void;
}

/** How many migrations this build of Buddy knows about. A database with more was written by a newer Buddy. */
export function knownMigrationCount(): number {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
  return journal.entries.length;
}

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../migrations", import.meta.url));

/**
 * Opens (creating if needed) the SQLite database, applies pending migrations
 * and returns a handle. Pass ":memory:" for tests.
 */
export function openDatabase(filename: string): DatabaseHandle {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });

  const sqlite = new Database(filename);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  return {
    db,
    ping() {
      try {
        return sqlite.prepare("select 1 as ok").get() !== undefined;
      } catch {
        return false;
      }
    },
    async backupTo(destination) {
      mkdirSync(dirname(destination), { recursive: true });
      await sqlite.backup(destination);
    },
    close() {
      sqlite.close();
    },
  };
}
